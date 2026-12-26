// Integration tests for the background job tool and /jobs panel.
// Run: node tests/mock-jobs.mjs

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PiRpcClient, uiRequests } from "./pi-rpc-client.mjs";
import { startMockServer } from "./mock-openai-server.mjs";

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
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-jobs"
    : path.join(os.tmpdir(), "pi-harness-jobs"));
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

async function waitFor(fn, timeoutMs = 30000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return undefined;
}

function envFor(agentDir, serverUrl) {
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_HARNESS_PROVIDER_BASE_URL: serverUrl, NO_COLOR: "1" };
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

function notifyMessages(frames) {
  return uiRequests(frames)
    .filter((r) => r.method === "notify")
    .map((r) => r.message);
}

// ---------------------------------------------------------------------------
// Scenario 1: start a job, get woken with the result, inspect via /jobs
// ---------------------------------------------------------------------------
async function scenarioStartAndPanel() {
  console.log("\n=== Scenario 1: job start, finish notification, and /jobs panel ===");
  let jobStarted = false;
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<background-result")) return { content: "JOB_SEEN" };
    if (!jobStarted && text.includes("Run a job")) {
      jobStarted = true;
      return {
        toolCalls: [
          { id: "call_job_start", name: "job", arguments: { action: "start", command: "echo hello", label: "hello" } },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-jobs-start");
  const projectDir = makeProjectDir("project-jobs-start");
  const selects = [];
  let selectChoice;
  const client = rpcClient(agentDir, projectDir, server.url, (frame) => {
    if (frame.method === "select") {
      selects.push({ title: frame.title, options: frame.options });
      return selectChoice === undefined ? { cancelled: true } : { value: selectChoice };
    }
    if (frame.method === "confirm") return { confirmed: false };
    return { cancelled: true };
  });
  try {
    await client.start();
    await client.promptAndSettle("Run a job.");
    const resultReq = await waitFor(
      () => server.requests.find((r) => allMessageText(r.body).includes("<background-result")),
      20000,
    );
    check(Boolean(resultReq), "job finish wakes the session with a background-result");
    const resultText = resultReq ? allMessageText(resultReq.body) : "";
    check(/<background-result kind="shell" id="job-[^"]+" state="completed" exit="0"/.test(resultText), "result has kind/id/state/exit", resultText.slice(-240));
    check(resultText.includes("hello"), "result includes the output");

    const mark = client.frames.length;
    const resp = await client.send({ id: "jobs-1", type: "prompt", message: "/jobs" });
    check(resp.success && resp.data?.disposition === "handled", "/jobs command handled", resp.data);
    const listSelect = selects.find((s) => s.title === "Jobs");
    check(Boolean(listSelect), "jobs list shown", selects.map((s) => s.title));
    const options = listSelect?.options ?? [];
    check(options.some((o) => o.includes("hello")), "list includes the job", options);
    check(options.some((o) => o.includes("✓")), "list shows completed status", options);

    selectChoice = options.find((o) => o.includes("hello"));
    const mark2 = client.frames.length;
    await client.send({ id: "jobs-2", type: "prompt", message: "/jobs" });
    const detail = notifyMessages(client.framesSince(mark2)).find((m) => m.includes("hello"));
    check(Boolean(detail), "job detail shown", detail);
    check(detail?.includes("hello"), "detail includes the output", detail);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 2: queued job is poked when it starts
// ---------------------------------------------------------------------------
async function scenarioQueued() {
  console.log("\n=== Scenario 2: queued job pokes the session when it starts ===");
  let jobCalls = 0;
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<background-result") || text.includes("<background-started")) {
      return { content: "NOTED" };
    }
    if (jobCalls === 0 && text.includes("Run two jobs")) {
      jobCalls = 1;
      return {
        toolCalls: [
          { id: "call_job_one", name: "job", arguments: { action: "start", command: "node slow.js", label: "one" } },
        ],
      };
    }
    if (jobCalls === 1 && text.includes("Run two jobs")) {
      jobCalls = 2;
      return {
        toolCalls: [
          { id: "call_job_two", name: "job", arguments: { action: "start", command: "node fast.js", label: "two" } },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-jobs-queued", {
    harness: { jobs: { maxConcurrency: 1 } },
  });
  const projectDir = makeProjectDir("project-jobs-queued");
  fs.writeFileSync(path.join(projectDir, "slow.js"), "setTimeout(() => console.log('one'), 2000);\n");
  fs.writeFileSync(path.join(projectDir, "fast.js"), "console.log('two');\n");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.promptAndSettle("Run two jobs.");
    const startedReq = await waitFor(
      () => server.requests.find((r) => allMessageText(r.body).includes("<background-started")),
      20000,
    );
    check(Boolean(startedReq), "queued job pokes the session when it starts");
    const startedText = startedReq ? allMessageText(startedReq.body) : "";
    check(/<background-started id="job-[^"]+">/.test(startedText), "poke has the job id", startedText.slice(-200));
    check(startedText.includes("node fast.js"), "poke names the queued job");
    const results = server.requests.filter((r) => allMessageText(r.body).includes("<background-result"));
    check(results.length >= 2, "both jobs report results", results.length);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 3: job tool list/output/abort actions
// ---------------------------------------------------------------------------
async function scenarioActions() {
  console.log("\n=== Scenario 3: job tool list, output, and abort actions ===");
  let step = 0;
  let jobId = "";
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<background-result")) return { content: "NOTED" };
    if (step === 0 && text.includes("Run a long job")) {
      step = 1;
      return {
        toolCalls: [
          { id: "call_job_long", name: "job", arguments: { action: "start", command: "node long.js", label: "long" } },
        ],
      };
    }
    if (step === 1 && text.includes("Started job job-")) {
      const match = /Started job (job-[^\s]+)/.exec(text);
      jobId = match?.[1] ?? "";
      step = 2;
      return {
        toolCalls: [
          { id: "call_job_list", name: "job", arguments: { action: "list" } },
          { id: "call_job_output", name: "job", arguments: { action: "output", id: jobId } },
          { id: "call_job_abort", name: "job", arguments: { action: "abort", id: jobId } },
        ],
      };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-jobs-actions");
  const projectDir = makeProjectDir("project-jobs-actions");
  fs.writeFileSync(path.join(projectDir, "long.js"), "setTimeout(() => {}, 30000);\n");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.promptAndSettle("Run a long job.");
    const abortReq = await waitFor(
      () => server.requests.find((r) => allMessageText(r.body).includes("<background-result")),
      20000,
    );
    check(Boolean(abortReq), "aborted job reports a background-result");
    const text = abortReq ? allMessageText(abortReq.body) : "";
    check(text.includes('state="aborted"'), "result state is aborted", text.slice(-200));
    check(text.includes("Aborted job"), "abort action returned a message");
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  await scenarioStartAndPanel();
  await scenarioQueued();
  await scenarioActions();
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL JOB SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
