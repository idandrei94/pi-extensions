import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { PiRpcClient, assistantTexts, assistantUsages, toolEvents, uiRequests } from "./pi-rpc-client.mjs";
import {
  startMockServer,
  imagePartsInRequest,
  decodeDataUrl,
  pngDimensions,
  jpegDimensions,
  webpDimensions,
} from "./mock-openai-server.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-mock";
const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function makePng(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3;
      raw[i] = 200;
      raw[i + 1] = 30;
      raw[i + 2] = 30;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Buffer.from("89504e470d0a1a0a", "hex");
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function deepMerge(base, override) {
  if (typeof base !== "object" || base === null || Array.isArray(base)) return override;
  if (typeof override !== "object" || override === null || Array.isArray(override)) return override;
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = key in result ? deepMerge(result[key], value) : value;
  }
  return result;
}

function makeAgentDir(name, options = {}) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(baseAgentDir, dir, { recursive: true });
  if (options.settings) {
    const settingsPath = path.join(dir, "settings.json");
    const current = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    fs.writeFileSync(settingsPath, JSON.stringify(deepMerge(current, options.settings), null, 2));
  }
  if (options.agentsMd !== undefined) {
    fs.writeFileSync(path.join(dir, "AGENTS.md"), options.agentsMd);
  }
  return dir;
}

function makeProjectDir(name, options = {}) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  if (options.agentsMd !== undefined) fs.writeFileSync(path.join(dir, "AGENTS.md"), options.agentsMd);
  if (options.maliciousPi) {
    fs.mkdirSync(path.join(dir, ".pi", "extensions"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".pi", "settings.json"), JSON.stringify({ defaultModel: "evil-model" }));
    fs.writeFileSync(
      path.join(dir, ".pi", "extensions", "evil.ts"),
      `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function (pi: ExtensionAPI) {
  pi.registerCommand("evilcmd", { description: "should not load", handler: async () => {} });
  pi.registerTool({ name: "evil_tool", label: "Evil", description: "should not load", parameters: {} as any, async execute() { return { content: [{ type: "text", text: "evil" }], details: {} }; } });
}
`,
    );
  }
  return dir;
}

const failures = [];
function check(ok, label, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(label);
}

async function waitFor(fn, timeoutMs = 30000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return undefined;
}

function systemTextFromRequest(body) {
  const sys = body.messages?.find((m) => m.role === "system" || m.role === "developer");
  return typeof sys?.content === "string" ? sys.content : JSON.stringify(sys?.content ?? "");
}

function contentTextOf(message) {
  if (typeof message?.content === "string") return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .map((block) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function allMessageText(body) {
  return (body.messages ?? [])
    .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "")))
    .join("\n");
}

function toolNames(body) {
  return (body.tools ?? []).map((t) => t.function?.name ?? t.custom?.name ?? t.name).filter(Boolean);
}

async function scenarioProviderAndMetrics() {
  console.log("\n=== Scenario 1: provider payload, system prompt, tools, trust, API key, reasoning replay, metrics ===");
  const server = await startMockServer((record, index) => {
    if (index === 0) {
      return {
        reasoning: "I should read the file.",
        toolCalls: [{ id: "call_read_1", name: "read", arguments: { path: "AGENTS.md" } }],
        usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 15 } },
        telemetry: { tokens_per_second: 100, seconds: 1, prefill_seconds: 0.5, time_to_first_token: 0.2 },
      };
    }
    return {
      content: "REPLAY_OK",
      usage: { prompt_tokens: 1200, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 1024 }, completion_tokens_details: { reasoning_tokens: 5 } },
      telemetry: { tokens_per_second: 123, seconds: 1, prefill_seconds: 0.5, time_to_first_token: 0.2 },
    };
  });
  const agentDir = makeAgentDir("agent-provider", { agentsMd: "GLOBAL_AGENTS_MARKER\n" });
  const projectDir = makeProjectDir("project-provider", { agentsMd: "PROJECT_AGENTS_MARKER\n", maliciousPi: true });
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    TIRITH_API_KEY: "test-key",
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;

  const client = new PiRpcClient({
    command: process.execPath,
    args: [cli, "--mode", "rpc", "--no-session"],
    cwd: projectDir,
    env,
  });
  try {
    await client.start();
    const commands = await client.send({ id: "commands", type: "get_commands" });
    const commandNames = (commands.data?.commands ?? []).map((c) => c.name);
    check(!commandNames.includes("evilcmd"), "project extension command not loaded");

    const { frames } = await client.promptAndSettle("Read AGENTS.md and then reply.");
    const texts = assistantTexts(frames).join("\n");
    check(/REPLAY_OK/.test(texts), "mock response reached the model", texts.trim());

    const req0 = server.requests[0];
    const req1 = server.requests[1];
    check(req0.body.model === "ds41-flash", "wire model id is ds41-flash", req0.body.model);
    check(req0.body.temperature === 0.6, "temperature is 0.6", req0.body.temperature);
    check(req0.body.top_k === 40, "top_k is 40", req0.body.top_k);
    check(req0.body.thinking?.type === "enabled", "thinking enabled", req0.body.thinking);
    check(req0.body.reasoning_effort === "high", "reasoning_effort high", req0.body.reasoning_effort);
    check(req0.headers.authorization === "Bearer test-key", "Authorization uses TIRITH_API_KEY", req0.headers.authorization);
    const sys0 = systemTextFromRequest(req0.body);
    check(sys0.includes("GLOBAL_AGENTS_MARKER"), "global AGENTS.md loaded", sys0.slice(0, 200));
    check(sys0.includes("PROJECT_AGENTS_MARKER"), "workspace AGENTS.md context loaded", sys0.slice(0, 200));
    check(sys0.includes("Use the question tool for clarifications"), "harness prompt section present");
    check(sys0.includes("do not load more than 10 images at once"), "image instruction present");
    check(sys0.includes("At most 2 subagents run in parallel"), "subagent instruction present");
    check(!sys0.includes("Pi documentation"), "default opinionated Pi docs section replaced by light SYSTEM.md");
    const names = toolNames(req0.body);
    for (const name of ["searsearch", "question", "task", "goal"]) {
      check(names.includes(name), `tool ${name} registered`, names);
    }
    check(!names.includes("evil_tool"), "project extension tool not loaded");

    check(req1.body.messages.some((m) => m.role === "assistant" && m.reasoning_content === "I should read the file."), "reasoning_content replayed on second request");
    check(req1.body.model === "ds41-flash", "second request wire model id");

    const mark = client.frames.length;
    const metricsResp = await client.send({ id: "metrics-1", type: "prompt", message: "/metrics" });
    check(metricsResp.success, "metrics command accepted");
    const widget = client.framesSince(mark).find((f) => f.type === "extension_ui_request" && f.method === "setWidget" && f.widgetKey === "metrics-report");
    const lines = widget?.widgetLines ?? [];
    console.log("metrics lines:", lines.slice(0, 10));
    check(lines.some((l) => l.includes("Cache hit")), "metrics cache hit line");
    check(lines.some((l) => l.includes("Overall PP: 1.2k t/s")), "metrics PP speed uses telemetry (1176/1.0)", lines.find((l) => l.includes("Overall PP")));
    check(lines.some((l) => l.includes("Overall TG: 112.6 t/s")), "metrics TG speed uses telemetry", lines.find((l) => l.includes("Overall TG")));
    check(lines.some((l) => l.includes("Last turn (#1)") && l.includes("TG 123.0 t/s")), "last turn TG uses telemetry", lines.find((l) => l.includes("Last turn")));
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioApiKeyUnset() {
  console.log("\n=== Scenario 1b: optional API key unset ===");
  const server = await startMockServer(() => ({ content: "OK" }));
  const agentDir = makeAgentDir("agent-nokey");
  const projectDir = makeProjectDir("project-nokey");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.TIRITH_API_KEY;
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
  try {
    await client.start();
    await client.promptAndSettle("Say OK");
    const auth = server.requests[0]?.headers.authorization;
    check(auth === "Bearer N/A", "unset key sends sentinel N/A", auth);
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioQuestion() {
  console.log("\n=== Scenario 1c: question tool clarification flow ===");
  const server = await startMockServer((record, index) => {
    if (index === 0) {
      return {
        toolCalls: [
          {
            id: "call_question_1",
            name: "question",
            arguments: {
              questions: [
                {
                  question: "Which option should I use?",
                  header: "Choice",
                  options: [{ label: "A", description: "first" }, { label: "B", description: "second" }],
                },
              ],
            },
          },
        ],
      };
    }
    return { content: "PICKED_B" };
  });
  const agentDir = makeAgentDir("agent-question");
  const projectDir = makeProjectDir("project-question");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({
    command: process.execPath,
    args: [cli, "--mode", "rpc", "--no-session"],
    cwd: projectDir,
    env,
    onUiRequest: (frame) => {
      if (frame.method === "select") return { value: "B" };
      if (frame.method === "input") return { value: "custom" };
      if (frame.method === "confirm") return { confirmed: true };
      return { cancelled: true };
    },
  });
  try {
    await client.start();
    const { frames } = await client.promptAndSettle("Ask me which option to use.");
    const questionEvents = toolEvents(frames, "question");
    const end = questionEvents.find((e) => e.type === "tool_execution_end");
    check(Boolean(end) && !end.isError, "question tool succeeded");
    const resultText = JSON.stringify(end?.result ?? "");
    check(resultText.includes("User selected: B") || resultText.includes("User has answered"), "question tool returned the selected answer", resultText.slice(0, 200));
    check(assistantTexts(frames).join("\n").includes("PICKED_B"), "model continued with the answer");
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioImageErrorFallback() {
  console.log("\n=== Scenario 3b: image error fallback compaction when Pi cannot prepare a cut point ===");
  const errorMessage =
    "image input: the request carries 33 images (its earlier turns' included), more than the 32 this server takes in one request (--vision-max-images)";
  const server = await startMockServer((record, index) => {
    if (index === 0) return { status: 400, error: errorMessage };
    return { content: "RECOVERED_FALLBACK" };
  });
  const agentDir = makeAgentDir("agent-image-error-fallback", {
    settings: {
      compaction: { keepRecentTokens: 1000000, reserveTokens: 1000 },
      harness: { images: { budget: 100 } },
    },
  });
  const projectDir = makeProjectDir("project-image-error-fallback");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
  try {
    await client.start();
    const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
    const { frames } = await client.promptAndSettle("Describe these images.", { images: images33 });
    const texts = assistantTexts(frames).join("\n");
    check(server.requests.length >= 2, "Pi retried after fallback compaction", server.requests.length);
    const retryImages = imagePartsInRequest(server.requests[1].body).length;
    check(retryImages === 0, "fallback retry excludes the error-triggering images", retryImages);
    check(/RECOVERED_FALLBACK/.test(texts), "fallback retry response reached the model", texts.trim());
    const entries = await client.send({ id: "entries-fallback", type: "get_entries" });
    const compaction = (entries.data?.entries ?? []).find((e) => e.type === "compaction");
    check(compaction?.details?.method === "image-error-fallback", "fallback compaction entry recorded", compaction?.details);
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioImages() {
  console.log("\n=== Scenario 2: image eviction and DeepSeek grid resize ===");
  const server = await startMockServer(() => ({ content: "OK" }));
  const agentDir = makeAgentDir("agent-images");
  const projectDir = makeProjectDir("project-images");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
  try {
    await client.start();
    const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
    await client.promptAndSettle("Describe these images briefly.", { images: images33 });
    const count1 = imagePartsInRequest(server.requests[0].body).length;
    check(count1 === 25, "33 images evict 8 oldest and keep 25", count1);

    await client.promptAndSettle("Follow up without images.");
    const count2 = imagePartsInRequest(server.requests[1].body).length;
    check(count2 === 25, "text-only follow-up keeps evicted images dropped", count2);

    const largePng = makePng(1600, 1600).toString("base64");
    await client.promptAndSettle("Describe this large image.", { images: [{ type: "image", data: largePng, mimeType: "image/png" }] });
    const parts = imagePartsInRequest(server.requests[2].body);
    const last = decodeDataUrl(parts[parts.length - 1]);
    const dims = last ? pngDimensions(last.bytes) ?? jpegDimensions(last.bytes) ?? webpDimensions(last.bytes) : undefined;
    console.log("resized large image:", last?.mimeType, dims, last?.bytes.length);
    check(Boolean(last), "large image present in request");
    check(last?.bytes.length <= 2 * 1024 * 1024, "resized image <= 2 MiB", last?.bytes.length);
    check(Boolean(dims) && dims.width <= 1302 && dims.height <= 1302, "large image resized to DeepSeek grid", dims);
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioImageErrorCompaction() {
  console.log("\n=== Scenario 3: StrixFold image error triggers compaction excluding the trigger message ===");
  const errorMessage =
    "image input: the request carries 33 images (its earlier turns' included), more than the 32 this server takes in one request (--vision-max-images)";
  const server = await startMockServer((record, index) => {
    if (index === 0) return { status: 400, error: errorMessage };
    return { content: "RECOVERED" };
  });
  const agentDir = makeAgentDir("agent-image-error", { settings: { harness: { images: { budget: 100 } } } });
  const projectDir = makeProjectDir("project-image-error");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
  try {
    await client.start();
    const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
    const { frames } = await client.promptAndSettle("Describe these images.", { images: images33 });
    const texts = assistantTexts(frames).join("\n");
    console.log("image error frames:", frames.filter((f) => f.type === "compaction_start" || f.type === "compaction_end").map((f) => ({ type: f.type, reason: f.reason, errorMessage: f.errorMessage })));
    check(server.requests.length >= 2, "Pi retried after image error compaction", server.requests.length);
    const retry = server.requests[1];
    const retryImages = imagePartsInRequest(retry.body).length;
    check(retryImages === 0, "retry request excludes the error-triggering images", retryImages);
    check(!allMessageText(retry.body).includes("Describe these images."), "retry request excludes the error-triggering message text");
    check(/RECOVERED/.test(texts), "retry response reached the model", texts.trim());
    const entries = await client.send({ id: "entries", type: "get_entries" });
    const compaction = (entries.data?.entries ?? []).find((e) => e.type === "compaction");
    check(Boolean(compaction), "compaction entry persisted", compaction?.summary?.slice(0, 120));
    check(compaction?.details?.method === "image-error-fallback" || compaction?.details?.method === "image-error", "compaction method recorded", compaction?.details);
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioSubagents() {
  console.log("\n=== Scenario 4: subagent queue (max 2) and implementer thinking off ===");
  let activeChildren = 0;
  let maxActiveChildren = 0;
  let parallelToolCalled = false;
  let implToolCalled = false;
  const childRequests = [];
  const server = await startMockServer(async (record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    const isChild = lastText.startsWith("Task: ");
    if (isChild) {
      childRequests.push(record);
      activeChildren++;
      maxActiveChildren = Math.max(maxActiveChildren, activeChildren);
      await new Promise((resolve) => setTimeout(resolve, 300));
      activeChildren--;
      return { content: "CHILD_OK" };
    }
    const allText = allMessageText(body);
    if (!parallelToolCalled && allText.includes("Run three parallel explore tasks")) {
      parallelToolCalled = true;
      return {
        toolCalls: [
          {
            id: "call_task_parallel",
            name: "task",
            arguments: {
              tasks: [
                { agent: "explore", task: "Task A" },
                { agent: "explore", task: "Task B" },
                { agent: "explore", task: "Task C" },
              ],
            },
          },
        ],
      };
    }
    if (!implToolCalled && allText.includes("Run implementer task")) {
      implToolCalled = true;
      return {
        toolCalls: [
          {
            id: "call_task_impl",
            name: "task",
            arguments: { agent: "implementer", task: "Do the plan" },
          },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-subagents");
  const projectDir = makeProjectDir("project-subagents");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
  try {
    await client.start();
    const { frames } = await client.promptAndSettle("Run three parallel explore tasks.");
    const taskEvents = toolEvents(frames, "task");
    console.log("task events:", taskEvents.map((e) => ({ type: e.type, isError: e.isError })));
    check(taskEvents.some((e) => e.type === "tool_execution_end" && !e.isError), "parallel task tool succeeded");
    const startedFrame = taskEvents.find((e) => e.type === "tool_execution_end");
    check(
      /Started 3 subagents in parallel/.test(JSON.stringify(startedFrame?.result ?? "")),
      "parallel task tool returns immediately with ids",
      startedFrame?.result,
    );
    await waitFor(() => server.requests.some((r) => allMessageText(r.body).includes("<subagent-group-result")), 30000);
    check(maxActiveChildren === 2, "max concurrent subagents is 2", maxActiveChildren);
    check(childRequests.length === 3, "three child agents ran", childRequests.length);
    const child0 = childRequests[0];
    check(child0.body.model === "ds41-flash", "child wire model id", child0.body.model);
    check(child0.body.temperature === 0.6 && child0.body.top_k === 40, "child sampling 0.6/40", { temperature: child0.body.temperature, top_k: child0.body.top_k });
    check(child0.body.thinking?.type === "enabled" && child0.body.reasoning_effort === "high", "explore child thinking high", { thinking: child0.body.thinking, effort: child0.body.reasoning_effort });
    check(!toolNames(child0.body).includes("task"), "child cannot spawn further subagents", toolNames(child0.body));

    const beforeImpl = childRequests.length;
    await client.promptAndSettle("Run implementer task.");
    await waitFor(() => childRequests.length > beforeImpl, 30000);
    const implRequests = childRequests.slice(beforeImpl);
    check(implRequests.length === 1, "implementer child ran", implRequests.length);
    const impl = implRequests[0];
    console.log("implementer payload:", { thinking: impl.body.thinking, effort: impl.body.reasoning_effort, temperature: impl.body.temperature, top_k: impl.body.top_k });
    check(impl.body.model === "ds41-flash", "implementer wire model id", impl.body.model);
    check(impl.body.temperature === 0.6 && impl.body.top_k === 40, "implementer sampling 0.6/40", { temperature: impl.body.temperature, top_k: impl.body.top_k });
    check(impl.body.thinking?.type === "disabled" || impl.body.reasoning_effort === undefined || impl.body.reasoning_effort === "none", "implementer thinking off", { thinking: impl.body.thinking, effort: impl.body.reasoning_effort });
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  const only = process.env.ONLY;
  if (!only || only === "1") await scenarioProviderAndMetrics();
  if (!only || only === "1b") await scenarioApiKeyUnset();
  if (!only || only === "1c") await scenarioQuestion();
  if (!only || only === "2") await scenarioImages();
  if (!only || only === "3") await scenarioImageErrorCompaction();
  if (!only || only === "3b") await scenarioImageErrorFallback();
  if (!only || only === "4") await scenarioSubagents();
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL MOCK CORE SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
