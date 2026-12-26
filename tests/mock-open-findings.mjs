// Integration tests for the remaining open review findings.
// Designed to run inside a disposable Linux Docker container with Pi 1.11.0.
// Run: node tests/mock-open-findings.mjs
// Select one scenario: ONLY=gif|persist|pause|timeout|orphan|hint

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PiRpcClient, toolEvents } from "./pi-rpc-client.mjs";
import { startMockServer, imagePartsInRequest, decodeDataUrl } from "./mock-openai-server.mjs";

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
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-open-findings"
    : path.join(os.tmpdir(), "pi-harness-open-findings"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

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
// Scenario 1: small GIF is converted away from image/gif
// ---------------------------------------------------------------------------
async function scenarioGif() {
  console.log("\n=== Scenario 1: small GIF is converted away from image/gif ===");
  const server = await startMockServer(() => ({ content: "OK" }));
  const agentDir = makeAgentDir("agent-gif");
  const projectDir = makeProjectDir("project-gif");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    const gif = "R0lGODlhAgACAPAAAAAAAP///ywAAAAAAgACAAACBAQBEAUAOw==";
    await client.promptAndSettle("Describe this gif.", {
      images: [{ type: "image", data: gif, mimeType: "image/gif" }],
    });
    const parts = imagePartsInRequest(server.requests[0].body);
    const decoded = parts.map((url) => decodeDataUrl(url));
    const mime = decoded[0]?.mimeType;
    check(mime !== "image/gif", "small GIF is converted away from image/gif", mime);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 2: goal-state entry is not written per assistant message
// ---------------------------------------------------------------------------
async function scenarioPersist() {
  console.log("\n=== Scenario 2: goal-state entry is not written per assistant message ===");
  let toolCalls = 0;
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<untrusted_objective>") && text.includes("Persist test")) {
      if (toolCalls < 3) {
        toolCalls++;
        return { toolCalls: [{ id: `call_${toolCalls}`, name: "bash", arguments: { command: "echo hi" } }] };
      }
      return { content: "DONE" };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-persist");
  const projectDir = makeProjectDir("project-persist");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "goal-persist", type: "prompt", message: "/goal Persist test" });
    await client.waitForFrame((f) => f.type === "agent_settled", 60000, 0);
    await client.send({ id: "goal-pause", type: "prompt", message: "/goal pause" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const entries = (await client.send({ id: "entries", type: "get_entries" })).data.entries ?? [];
    const goalEntries = entries.filter((e) => e.type === "custom" && e.customType === "goal-state");
    console.log("goal-state entries:", goalEntries.length, "assistant messages:", entries.filter((e) => e.type === "message" && e.message?.role === "assistant").length);
    check(goalEntries.length <= 4, "goal-state entries are not written per assistant message", goalEntries.length);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 3: goal tool pause aborts the running agent
// ---------------------------------------------------------------------------
async function scenarioGoalToolPause() {
  console.log("\n=== Scenario 3: goal tool pause aborts the running agent ===");
  let pauseCalled = false;
  let requestsAfterPause = 0;
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<untrusted_objective>") && text.includes("Pause abort test")) {
      if (!pauseCalled) {
        pauseCalled = true;
        return { toolCalls: [{ id: "call_goal_pause", name: "goal", arguments: { action: "pause" } }] };
      }
      requestsAfterPause++;
      return { content: "STILL_RUNNING" };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-goal-pause");
  const projectDir = makeProjectDir("project-goal-pause");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "goal-pause-tool", type: "prompt", message: "/goal Pause abort test" });
    await client.waitForFrame((f) => f.type === "agent_settled", 60000, 0);
    check(requestsAfterPause === 0, "goal tool pause aborts the running agent", requestsAfterPause);
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 4: subagent has a timeout for a hung child
// ---------------------------------------------------------------------------
async function scenarioSubagentTimeout() {
  console.log("\n=== Scenario 4: subagent has a hard timeout for a hung child ===");
  let childRequested = false;
  let taskCalled = false;
  const server = await startMockServer((record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    if (lastText.startsWith("Task: ")) {
      childRequested = true;
      return new Promise(() => {});
    }
    const allText = allMessageText(body);
    if (!taskCalled && allText.includes("Timeout test")) {
      taskCalled = true;
      return { toolCalls: [{ id: "call_task_timeout", name: "task", arguments: { agent: "explore", task: "Hang" } }] };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-timeout", {
    harness: { subagents: { hardTimeoutMs: 3000 } },
  });
  const projectDir = makeProjectDir("project-timeout");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "timeout", type: "prompt", message: "Timeout test." });
    await waitFor(() => childRequested, 10000);
    const timedOut = await waitFor(
      () =>
        server.requests.find((r) => {
          const text = allMessageText(r.body);
          return text.includes("<subagent-result") && text.includes('state="timed_out"');
        }),
      15000,
    );
    check(Boolean(timedOut), "hung subagent is killed by the hard timeout and reported", {
      childRequested,
      timedOut: Boolean(timedOut),
    });
    await client.send({ id: "abort", type: "abort" });
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 5: aborted subagent does not leave orphan processes
// ---------------------------------------------------------------------------
async function scenarioOrphan() {
  console.log("\n=== Scenario 5: aborted subagent does not leave orphan processes ===");
  let childRequested = false;
  let taskCalled = false;
  let abortCalled = false;
  const server = await startMockServer(async (record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    if (lastText.startsWith("Task: ")) {
      childRequested = true;
      return { toolCalls: [{ id: "call_bash_sleep", name: "bash", arguments: { command: "sleep 300" } }] };
    }
    const allText = allMessageText(body);
    if (!taskCalled && allText.includes("Orphan test")) {
      taskCalled = true;
      return { toolCalls: [{ id: "call_task_orphan", name: "task", arguments: { agent: "explore", task: "Spawn" } }] };
    }
    // The task tool returns immediately with an id; abort it through the tool.
    const idMatch = allText.match(/Started subagent (\S+)/);
    if (idMatch && !abortCalled) {
      abortCalled = true;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { toolCalls: [{ id: "call_task_abort", name: "task", arguments: { action: "abort", id: idMatch[1] } }] };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-orphan");
  const projectDir = makeProjectDir("project-orphan");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    await client.send({ id: "orphan", type: "prompt", message: "Orphan test." });
    await waitFor(() => childRequested, 10000);
    await waitFor(() => abortCalled, 10000);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    let pgrep = "";
    try {
      // The bracket avoids matching the pgrep command line itself.
      pgrep = execSync("pgrep -f '[s]leep 300'").toString().trim();
    } catch {}
    check(!pgrep, "aborted subagent does not leave orphan processes", pgrep);
    try {
      execSync("pkill -f '[s]leep 300'");
    } catch {}
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Scenario 6: image error message does not keep the fake overflow suffix
// ---------------------------------------------------------------------------
async function scenarioHint() {
  console.log("\n=== Scenario 6: image error message does not keep the fake overflow suffix ===");
  const errorMessage =
    "image input: the request carries 33 images (its earlier turns' included), more than the 32 this server takes in one request (--vision-max-images)";
  const server = await startMockServer((record, index) => {
    if (index === 0) return { status: 400, error: errorMessage };
    return { content: "RECOVERED" };
  });
  const agentDir = makeAgentDir("agent-hint");
  const projectDir = makeProjectDir("project-hint");
  const client = rpcClient(agentDir, projectDir, server.url);
  try {
    await client.start();
    const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
    await client.promptAndSettle("Describe these images.", { images: images33 });
    const entries = (await client.send({ id: "entries", type: "get_entries" })).data.entries ?? [];
    const errorEntry = entries.find(
      (e) => e.type === "message" && e.message?.role === "assistant" && e.message?.errorMessage,
    );
    const err = errorEntry?.message?.errorMessage ?? "";
    console.log("persisted error message:", err);
    check(!err.includes("exceeds the context window"), "image error message does not keep the fake overflow suffix", err);
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  const only = process.env.ONLY;
  if (!only || only === "gif") await scenarioGif();
  if (!only || only === "persist") await scenarioPersist();
  if (!only || only === "pause") await scenarioGoalToolPause();
  if (!only || only === "timeout") await scenarioSubagentTimeout();
  if (!only || only === "orphan") await scenarioOrphan();
  if (!only || only === "hint") await scenarioHint();
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL OPEN-FINDING SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
