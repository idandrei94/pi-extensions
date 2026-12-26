// Integration test for the /agents subagent panel (RPC fallback).
// Run: node tests/mock-agents.mjs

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
    ? "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agents"
    : path.join(os.tmpdir(), "pi-harness-agents"));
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

async function scenarioAgentsPanel() {
  console.log("\n=== Scenario: /agents lists subagents and shows compact activity ===");
  let childToolCalled = false;
  let taskCalled = false;
  const server = await startMockServer((record) => {
    const body = record.body;
    const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
    const lastText = contentTextOf(lastUser);
    if (lastText.startsWith("Task: ")) {
      if (!childToolCalled) {
        childToolCalled = true;
        return { toolCalls: [{ id: "call_read_1", name: "read", arguments: { path: "README.md" } }] };
      }
      return { content: "CHILD_DONE" };
    }
    const allText = allMessageText(body);
    if (!taskCalled && allText.includes("Run a task")) {
      taskCalled = true;
      return { toolCalls: [{ id: "call_task_1", name: "task", arguments: { agent: "explore", task: "Inspect" } }] };
    }
    return { content: "MAIN_DONE" };
  });
  const agentDir = makeAgentDir("agent-agents-panel");
  const projectDir = makeProjectDir("project-agents-panel");
  fs.writeFileSync(path.join(projectDir, "README.md"), "hello from the project\n");
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_HARNESS_PROVIDER_BASE_URL: server.url, NO_COLOR: "1" };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;

  const selects = [];
  let selectChoice;
  const client = new PiRpcClient({
    command: process.execPath,
    args: [cli, "--mode", "rpc", "--no-session"],
    cwd: projectDir,
    env,
    onUiRequest: (frame) => {
      if (frame.method === "select") {
        selects.push({ title: frame.title, options: frame.options });
        return selectChoice === undefined ? { cancelled: true } : { value: selectChoice };
      }
      if (frame.method === "confirm") return { confirmed: false };
      return { cancelled: true };
    },
  });
  const notifyMessages = (frames) =>
    uiRequests(frames)
      .filter((r) => r.method === "notify")
      .map((r) => r.message);
  try {
    await client.start();
    await client.promptAndSettle("Run a task.");
    // The task tool returns immediately; the subagent runs in the background
    // and the session is poked when it finishes.
    await waitFor(() => notifyMessages(client.frames).some((m) => /Explore finished · Inspect/.test(m)), 30000);
    const finishNotices = notifyMessages(client.frames);
    check(finishNotices.some((m) => /Explore finished · Inspect/.test(m)), "finish notice shown", finishNotices);

    const mark = client.frames.length;
    const resp = await client.send({ id: "agents-1", type: "prompt", message: "/agents" });
    check(resp.success && resp.data?.disposition === "handled", "/agents command handled", resp.data);
    const listSelect = selects.find((s) => s.title === "Subagents");
    check(Boolean(listSelect), "subagent list shown", selects.map((s) => s.title));
    const options = listSelect?.options ?? [];
    check(options.some((o) => o.includes("explore: Inspect")), "list includes the subagent", options);
    check(options.some((o) => o.includes("✓")), "list shows completed status", options);

    selectChoice = options.find((o) => o.includes("explore: Inspect"));
    const mark2 = client.frames.length;
    await client.send({ id: "agents-2", type: "prompt", message: "/agents" });
    const detailMessages = notifyMessages(client.framesSince(mark2));
    const detail = detailMessages.find((m) => m.includes("explore: Inspect"));
    check(Boolean(detail), "detail shown for the selected subagent", detail);
    check(detail?.includes("→ read(README.md)"), "detail shows the tool call", detail);
    check(detail?.includes("← read: hello from the project"), "detail shows the tool result", detail);
    check(detail?.includes("CHILD_DONE"), "detail shows the final text", detail);
    check(!detail?.includes("thinking"), "detail omits thinking blocks", detail);
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  await scenarioAgentsPanel();
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL AGENTS PANEL SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
