// Integration tests for review findings that need the real Pi runtime.
// Pattern follows tests/mock-core.mjs / tests/mock-advanced.mjs.
// Run: node tests/mock-review-findings.mjs
// Select one scenario: ONLY=menu|settings|loop|subagent|compact|confirm|eviction

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PiRpcClient, toolEvents, uiRequests } from "./pi-rpc-client.mjs";
import { startMockServer, imagePartsInRequest } from "./mock-openai-server.mjs";

const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

const isWindows = process.platform === "win32";
const cli =
  process.env.PI_CLI ||
  (isWindows
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js"
    : "/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
const baseAgentDir =
  process.env.PI_HARNESS_TEST_AGENT_DIR ||
  (isWindows
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent"
    : path.join(os.tmpdir(), "pi-harness-agent"));
const tempRoot =
  process.env.PI_HARNESS_TEST_TEMP_ROOT ||
  (isWindows
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-review-findings"
    : path.join(os.tmpdir(), "pi-harness-review-findings"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function merge(a, b) {
  if (typeof a !== "object" || a === null || Array.isArray(a)) return b;
  if (typeof b !== "object" || b === null || Array.isArray(b)) return b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? merge(out[k], v) : v;
  return out;
}

function makeAgentDir(name, settingsOverride) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(baseAgentDir, dir, { recursive: true });
  // Use the current repo extension, not the stale copy in the base agent dir.
  fs.rmSync(path.join(dir, "extensions", "pi-harness"), { recursive: true, force: true });
  fs.cpSync(path.join(repoRoot, "extensions", "pi-harness"), path.join(dir, "extensions", "pi-harness"), {
    recursive: true,
  });
  if (settingsOverride) {
    const settingsPath = path.join(dir, "settings.json");
    const current = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    fs.writeFileSync(settingsPath, JSON.stringify(merge(current, settingsOverride), null, 2));
  }
  return dir;
}

function makeProjectDir(name) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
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
  return (body.messages ?? []).map((m) => contentTextOf(m)).join("\n");
}

const failures = [];
function check(ok, label, detail) {
  console.log(
    `${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`,
  );
  if (!ok) failures.push(label);
}

function envFor(agentDir, serverUrl) {
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
  if (serverUrl) env.PI_HARNESS_PROVIDER_BASE_URL = serverUrl;
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;
  return env;
}

function rpcClient(agentDir, projectDir, serverUrl, onUiRequest) {
  return new PiRpcClient({
    command: process.execPath,
    args: [cli, "--mode", "rpc", "--no-session"],
    cwd: projectDir,
    env: envFor(agentDir, serverUrl),
    onUiRequest,
  });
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

// ---------------------------------------------------------------------------
// Scenario A: settings menu omits thinking-loop settings
// ---------------------------------------------------------------------------
async function scenarioMenuThinkingLoop() {
  console.log("\n=== Scenario A: settings menu exposes thinking-loop settings ===");
  const agentDir = makeAgentDir("agent-menu-thinking");
  const projectDir = makeProjectDir("project-menu-thinking");
  const seen = [];
  let queue = [];
  const client = rpcClient(agentDir, projectDir, undefined, (frame) => {
    if (frame.method === "select") {
      seen.push({ title: frame.title, options: frame.options });
      const next = queue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "input") {
      const next = queue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "confirm") return { confirmed: true };
    return { cancelled: true };
  });
  try {
    await client.start();
    queue = ["Loop guard", undefined];
    await client.send({ id: "menu-1", type: "prompt", message: "/settings" });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const submenu = seen.find((s) => s.title === "Loop guard settings");
    check(Boolean(submenu), "loop guard submenu opened", seen.map((s) => s.title));
    const options = submenu?.options ?? [];
    const hasThinking = options.some((o) => /thinking/i.test(o));
    check(hasThinking, "loop guard menu exposes thinking-loop settings", options);
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario B: invalid settings.json is wiped on menu edit
// ---------------------------------------------------------------------------
async function scenarioSettingsParseError() {
  console.log("\n=== Scenario B: invalid settings.json is not wiped on menu edit ===");
  const agentDir = makeAgentDir("agent-settings-invalid");
  const settingsPath = path.join(agentDir, "settings.json");
  const invalid = '{"theme": "forest", "harness": {"subagents": {"maxConcurrency": 2}}, }';
  fs.writeFileSync(settingsPath, invalid);
  const projectDir = makeProjectDir("project-settings-invalid");
  let queue = [];
  const client = rpcClient(agentDir, projectDir, undefined, (frame) => {
    if (frame.method === "select") {
      const next = queue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "input") {
      const next = queue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "confirm") return { confirmed: true };
    return { cancelled: true };
  });
  try {
    await client.start();
    queue = ["Subagents", "Max concurrency: 2", "3", "Done"];
    await client.send({ id: "settings-invalid", type: "prompt", message: "/settings" });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const after = fs.readFileSync(settingsPath, "utf8");
    const backedUp = fs.existsSync(`${settingsPath}.bak`);
    check(after === invalid, "invalid settings.json is not overwritten", after.slice(0, 160));
    check(backedUp, "invalid settings.json is backed up before overwrite", backedUp);
  } finally {
    await client.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario C: loop-guard review uses the wire model id
// ---------------------------------------------------------------------------
async function scenarioLoopGuardPayload() {
  console.log("\n=== Scenario C: loop-guard review payload uses the wire model id ===");
  let toolCalled = false;
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("Return ONLY a JSON object")) {
      return { content: '{"status":"progressing","confidence":0.9,"topic":"","summary":"","reason":"ok"}' };
    }
    if (text.includes("<untrusted_objective>") && text.includes("Loop payload test")) {
      if (!toolCalled) {
        toolCalled = true;
        return { toolCalls: [{ id: "call_bash_loop", name: "bash", arguments: { command: "echo hi" } }] };
      }
      return { content: "ROUND1" };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-loop-payload", {
    harness: { loopGuard: { enabled: true, backstopRounds: 1, minSteps: 1, staticThreshold: 0.5 } },
  });
  const projectDir = makeProjectDir("project-loop-payload");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "goal-loop", type: "prompt", message: "/goal Loop payload test" });
    const reviewReq = await waitFor(
      () => server.requests.find((r) => allMessageText(r.body).includes("Return ONLY a JSON object")),
      30000,
    );
    check(Boolean(reviewReq), "loop-guard review request was made");
    if (reviewReq) {
      check(reviewReq.body.model === "ds41-flash", "loop-guard review uses the wire model id", reviewReq.body.model);
      check(
        reviewReq.body.temperature === 0.6 && reviewReq.body.top_k === 40,
        "loop-guard review applies sampling params",
        { temperature: reviewReq.body.temperature, top_k: reviewReq.body.top_k },
      );
    }
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario D: subagent cwd outside the project is rejected
// ---------------------------------------------------------------------------
async function scenarioSubagentCwd() {
  console.log("\n=== Scenario D: task tool rejects a cwd outside the project ===");
  const childRequests = [];
  let taskCalled = false;
  const server = await startMockServer((record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    if (lastText.startsWith("Task: ")) {
      childRequests.push(record);
      return { content: "CHILD_OK" };
    }
    const allText = allMessageText(body);
    if (!taskCalled && allText.includes("Escape cwd test")) {
      taskCalled = true;
      return {
        toolCalls: [
          {
            id: "call_task_escape",
            name: "task",
            arguments: { agent: "explore", task: "Escape", cwd: "../../.." },
          },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-cwd");
  const projectDir = makeProjectDir("project-cwd");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    const { frames } = await client.promptAndSettle("Escape cwd test.");
    const taskEvents = toolEvents(frames, "task");
    const errored = taskEvents.some((e) => e.type === "tool_execution_end" && e.isError);
    check(
      errored || childRequests.length === 0,
      "task tool rejects a cwd outside the project",
      { errored, childRequests: childRequests.length },
    );
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario G: project-agent confirmation cannot be disabled by the model
// ---------------------------------------------------------------------------
async function scenarioConfirmProjectAgents() {
  console.log("\n=== Scenario G: project-agent confirmation cannot be disabled by the model ===");
  const childRequests = [];
  let taskCalled = false;
  const server = await startMockServer((record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    if (lastText.startsWith("Task: ")) {
      childRequests.push(record);
      return { content: "CHILD_OK" };
    }
    const allText = allMessageText(body);
    if (!taskCalled && allText.includes("Project agent test")) {
      taskCalled = true;
      return {
        toolCalls: [
          {
            id: "call_task_project",
            name: "task",
            arguments: {
              agentScope: "project",
              confirmProjectAgents: false,
              agent: "proj-agent",
              task: "Do thing",
            },
          },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-project-confirm", {
    defaultProjectTrust: "always",
    harness: { subagents: { allowProjectAgents: true } },
  });
  const projectDir = makeProjectDir("project-confirm");
  fs.mkdirSync(path.join(projectDir, ".pi", "agents"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".pi", "agents", "proj-agent.md"),
    "---\nname: proj-agent\ndescription: Project agent\nmodel: tirith/deepseek-v4.1-flash-400k\nthinking: high\ntools: read, grep, find, ls\n---\nYou are a project agent.\n",
  );
  const confirms = [];
  const client = rpcClient(agentDir, projectDir, server.url, (frame) => {
    if (frame.method === "confirm") {
      confirms.push(frame);
      return { confirmed: true };
    }
    return { cancelled: true };
  });
  try {
    await client.start();
    const { frames } = await client.promptAndSettle("Project agent test.");
    const taskEvents = toolEvents(frames, "task");
    const errored = taskEvents.some((e) => e.type === "tool_execution_end" && e.isError);
    check(
      confirms.length > 0 || errored,
      "project agent run still requires confirmation",
      { confirms: confirms.length, errored, childRequests: childRequests.length },
    );
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario H: invalid evictionStepPercent does not drop every image
// ---------------------------------------------------------------------------
async function scenarioConfigEvictionStep() {
  console.log("\n=== Scenario H: invalid evictionStepPercent does not drop every image ===");
  const server = await startMockServer(() => ({ content: "OK" }));
  const agentDir = makeAgentDir("agent-eviction-step", {
    harness: { images: { evictionStepPercent: 200 } },
  });
  const projectDir = makeProjectDir("project-eviction-step");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
    await client.promptAndSettle("Describe these images briefly.", { images: images33 });
    const count = imagePartsInRequest(server.requests[0].body).length;
    check(count > 0, "evictionStepPercent 200 does not drop every image", count);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario F: split-turn compaction preserves the goal objective
// ---------------------------------------------------------------------------
async function scenarioCompactionSplitObjective() {
  console.log("\n=== Scenario F: split-turn compaction preserves the goal objective ===");
  const summaryRequests = [];
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<conversation>") || text.includes("# Conversation")) {
      summaryRequests.push(record);
      return { content: "## Goal\nTest\n\n## Critical Context\n- GAMMA-77" };
    }
    if (text.includes("Turn Context") && text.includes("split")) {
      summaryRequests.push(record);
      return { content: "## Goal\nTest\n\n## Critical Context\n- GAMMA-77" };
    }
    if (text.includes("<untrusted_objective>") && text.includes("Remember GAMMA-77")) {
      return { content: "Noted GAMMA-77" };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-split-objective", {
    compaction: { keepRecentTokens: 1, reserveTokens: 1000 },
  });
  const projectDir = makeProjectDir("project-split-objective");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "goal-split", type: "prompt", message: "/goal Remember GAMMA-77" });
    await client.waitForFrame((f) => f.type === "agent_settled", 60000, 0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await client.promptAndSettle("Remember DELTA-88");
    const compactResp = await client.send({ id: "compact-split", type: "compact" }, 120000);
    check(compactResp.success, "compact command succeeded", compactResp.error);
    const perRequest = summaryRequests.map((r) => {
      const text = allMessageText(r.body);
      return {
        kind: text.includes("## Original Request") ? "prefix" : text.includes("<conversation>") ? "history" : "other",
        hasObjectiveLabel: text.includes("Active goal objective"),
      };
    });
    console.log("summary requests:", JSON.stringify(perRequest));
    check(perRequest.length >= 2, "history and prefix summary requests were made", perRequest.length);
    check(
      perRequest.every((r) => r.hasObjectiveLabel),
      "every summary request preserves the goal objective label",
      perRequest,
    );
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  const only = process.env.ONLY;
  if (!only || only === "menu") await scenarioMenuThinkingLoop();
  if (!only || only === "settings") await scenarioSettingsParseError();
  if (!only || only === "loop") await scenarioLoopGuardPayload();
  if (!only || only === "subagent") await scenarioSubagentCwd();
  if (!only || only === "compact") await scenarioCompactionSplitObjective();
  if (!only || only === "confirm") await scenarioConfirmProjectAgents();
  if (!only || only === "eviction") await scenarioConfigEvictionStep();
  // The prompt-history nudge finding (F83) is unit-tested; prompt history is
  // not written in RPC mode, so its settings-menu path needs a TUI test.
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL REVIEW-FINDING SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
