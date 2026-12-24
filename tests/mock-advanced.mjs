import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, assistantTexts, toolEvents, uiRequests } from "./pi-rpc-client.mjs";
import { startMockServer } from "./mock-openai-server.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-advanced";

function makeAgentDir(name, settingsOverride) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(baseAgentDir, dir, { recursive: true });
  if (settingsOverride) {
    const settingsPath = path.join(dir, "settings.json");
    const current = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    const merge = (a, b) => {
      if (typeof a !== "object" || a === null || Array.isArray(a)) return b;
      if (typeof b !== "object" || b === null || Array.isArray(b)) return b;
      const out = { ...a };
      for (const [k, v] of Object.entries(b)) out[k] = k in out ? merge(out[k], v) : v;
      return out;
    };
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
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(label);
}

async function scenarioGoal() {
  console.log("\n=== Scenario 5: goal continuation, completion, and stall detection ===");
  const counts = new Map();
  const server = await startMockServer((record) => {
    const text = allMessageText(record.body);
    if (text.includes("<untrusted_objective>") && text.includes("Complete test")) {
      const n = counts.get("complete") ?? 0;
      counts.set("complete", n + 1);
      if (n === 0) return { content: "ROUND1" };
      if (n === 1) {
        return {
          toolCalls: [
            {
              id: "call_goal_complete",
              name: "goal",
              arguments: { action: "complete", reason: "verified", evidence: "ROUND1" },
            },
          ],
        };
      }
      return { content: "GOAL_DONE" };
    }
    if (text.includes("<untrusted_objective>") && text.includes("Stall test")) {
      return { content: "NO_TOOL" };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-goal");
  const projectDir = makeProjectDir("project-goal");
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

    // Complete test: kickoff -> continuation -> goal tool complete
    let mark = client.frames.length;
    const createResp = await client.send({ id: "goal-complete-create", type: "prompt", message: "/goal Complete test" });
    check(createResp.success && createResp.data?.disposition === "handled", "goal create command handled", createResp.data);
    await client.waitForFrame(
      (frame) => frame.type === "message_end" && frame.message?.role === "assistant" && contentTextOf(frame.message).includes("GOAL_DONE"),
      120000,
      mark,
    );
    const completeFrames = client.framesSince(mark);
    const goalToolEvents = toolEvents(completeFrames, "goal");
    check(goalToolEvents.some((e) => e.type === "tool_execution_end" && !e.isError), "goal tool completed the goal");
    const completeRequests = server.requests.filter((r) => allMessageText(r.body).includes("Complete test"));
    check(completeRequests.length >= 3, "goal kickoff, continuation, and final turn ran", completeRequests.length);
    const continuationReq = completeRequests[1];
    const continuationText = allMessageText(continuationReq.body);
    check(continuationText.includes("Continue working toward the active goal."), "continuation prompt sent", continuationText.slice(-300));
    check(continuationText.includes("Round 1/50"), "continuation prompt includes round counter");
    check(continuationText.includes("<untrusted_objective>"), "continuation prompt includes objective");

    mark = client.frames.length;
    await client.send({ id: "goal-show-complete", type: "prompt", message: "/goal" });
    const showComplete = uiRequests(client.framesSince(mark)).filter((r) => r.method === "notify").map((r) => r.message);
    check(showComplete.some((m) => /Goal complete/.test(m)), "goal is complete", showComplete);

    // Stall test: three continuations without tool activity pause the goal
    mark = client.frames.length;
    const stallResp = await client.send({ id: "goal-stall-create", type: "prompt", message: "/goal Stall test" });
    check(stallResp.success && stallResp.data?.disposition === "handled", "stall goal create handled");
    await client.waitForFrame(
      (frame) => frame.type === "extension_ui_request" && frame.method === "notify" && /Goal paused/.test(frame.message ?? ""),
      120000,
      mark,
    );
    const stallRequests = server.requests.filter((r) => allMessageText(r.body).includes("Stall test"));
    check(stallRequests.length === 3, "stall test ran kickoff plus 2 continuations before pausing", stallRequests.length);
    mark = client.frames.length;
    await client.send({ id: "goal-show-stall", type: "prompt", message: "/goal" });
    const showStall = uiRequests(client.framesSince(mark)).filter((r) => r.method === "notify").map((r) => r.message);
    check(showStall.some((m) => /Goal paused/.test(m) && /Not making progress/.test(m)), "stall goal paused with reason", showStall);
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioCompactionForkRewind() {
  console.log("\n=== Scenario 6: compaction, fork-at, rewind, per-workspace history ===");
  let summaryRequests = 0;
  const server = await startMockServer((record) => {
    const allText = allMessageText(record.body);
    const sys = record.body.messages.find((m) => m.role === "system" || m.role === "developer");
    const sysText = typeof sys?.content === "string" ? sys.content : "";
    if (sysText.includes("context summarization assistant") || allText.includes("<conversation>")) {
      summaryRequests++;
      return {
        content: "## Goal\nTest compaction\n\n## Critical Context\n- ALPHA-42\n- BETA-99\n\n## Next Steps\n1. Continue",
      };
    }
    return { content: "Noted" };
  });
  const agentDir = makeAgentDir("agent-compaction", {
    compaction: { keepRecentTokens: 1, reserveTokens: 1000 },
  });
  const projectDir = makeProjectDir("project-compaction");
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_HARNESS_PROVIDER_BASE_URL: server.url,
    NO_COLOR: "1",
  };
  delete env.NODE_EXTRA_CA_CERTS;
  delete env.CURL_CA_BUNDLE;

  const uiQueue = [];
  const client = new PiRpcClient({
    command: process.execPath,
    args: [cli, "--mode", "rpc"],
    cwd: projectDir,
    env,
    onUiRequest: (frame) => {
      if (frame.method === "select") {
        const next = uiQueue.shift();
        return next ? { value: next } : { cancelled: true };
      }
      if (frame.method === "input") {
        const next = uiQueue.shift();
        return next !== undefined ? { value: next } : { cancelled: true };
      }
      if (frame.method === "confirm") return { confirmed: true };
      return { cancelled: true };
    },
  });
  try {
    await client.start();
    const state0 = (await client.send({ id: "state0", type: "get_state" })).data;
    const sessionFile0 = state0.sessionFile;
    console.log("session file:", sessionFile0);
    check(sessionFile0.includes(path.join(agentDir, "sessions")), "session stored under agent sessions dir");
    check(sessionFile0.includes("project-compaction"), "session dir is workspace-specific", sessionFile0);

    await client.promptAndSettle("Remember ALPHA-42");
    check(fs.existsSync(sessionFile0), "session file created after first prompt", sessionFile0);
    await client.promptAndSettle("Remember BETA-99");

    const compactResp = await client.send({ id: "compact-1", type: "compact" }, 120000);
    console.log("compact response:", JSON.stringify(compactResp).slice(0, 400));
    check(compactResp.success, "compact command succeeded", compactResp.error);
    check(String(compactResp.data?.summary ?? "").includes("ALPHA-42"), "summary contains ALPHA-42", compactResp.data?.summary);
    check(String(compactResp.data?.summary ?? "").includes("BETA-99"), "summary contains BETA-99");
    check(compactResp.data?.details?.method === "handoff", "compaction method is handoff", compactResp.data?.details);
    check(summaryRequests === 2, "history and turn-prefix summary calls were made", summaryRequests);
    const historyReq = server.requests.find((r) => allMessageText(r.body).includes("<conversation>"));
    const historyReqText = allMessageText(historyReq.body);
    check(historyReqText.includes("ALPHA-42"), "history summary prompt includes ALPHA-42");
    check(historyReqText.includes("Active goal objective") === false, "no goal objective when no goal exists");
    const prefixReq = server.requests.find((r) => allMessageText(r.body).includes("# Conversation"));
    const prefixReqText = allMessageText(prefixReq.body);
    check(prefixReqText.includes("BETA-99"), "turn prefix summary prompt includes BETA-99");

    const entries = (await client.send({ id: "entries", type: "get_entries" })).data;
    const compaction = (entries.entries ?? []).find((e) => e.type === "compaction");
    check(Boolean(compaction) && compaction.summary.includes("ALPHA-42"), "compaction entry persisted", compaction?.summary?.slice(0, 120));

    // Fork from an assistant turn using /fork-at
    let mark = client.frames.length;
    uiQueue.push("4. assistant: Noted");
    const forkResp = await client.send({ id: "fork-at-1", type: "prompt", message: "/fork-at" });
    check(forkResp.success && forkResp.data?.disposition === "handled", "fork-at command handled", forkResp.data);
    await client.waitForFrame(
      (frame) => frame.type === "extension_ui_request" && frame.method === "notify" && /Forked from assistant/.test(frame.message ?? ""),
      120000,
      mark,
    );
    const forkFrames = client.framesSince(mark);
    const forkNotify = uiRequests(forkFrames).filter((r) => r.method === "notify").map((r) => r.message);
    check(forkNotify.some((m) => /Forked from assistant/.test(m)), "fork-at notified", forkNotify);
    const stateFork = (await client.send({ id: "state-fork", type: "get_state" })).data;
    check(stateFork.sessionId !== state0.sessionId, "fork created a new session", { before: state0.sessionId, after: stateFork.sessionId });
    check(fs.existsSync(stateFork.sessionFile), "forked session file exists");
    const forkMessages = (await client.send({ id: "messages-fork", type: "get_messages" })).data.messages ?? [];
    const forkTexts = forkMessages.map((m) => contentTextOf(m)).join("\n");
    check(forkTexts.includes("Remember ALPHA-42") && forkTexts.includes("Remember BETA-99"), "fork keeps prefix through assistant turn");

    // Rewind to the second user message using /rewind
    mark = client.frames.length;
    uiQueue.push("3. user: Remember BETA-99");
    const rewindResp = await client.send({ id: "rewind-1", type: "prompt", message: "/rewind" });
    check(rewindResp.success && rewindResp.data?.disposition === "handled", "rewind command handled", rewindResp.data);
    await client.waitForFrame(
      (frame) => frame.type === "extension_ui_request" && frame.method === "notify" && /Rewound to user/.test(frame.message ?? ""),
      120000,
      mark,
    );
    const rewindFrames = client.framesSince(mark);
    const editorReq = uiRequests(rewindFrames).find((r) => r.method === "set_editor_text");
    check(editorReq?.text === "Remember BETA-99", "rewind restored the user prompt to the editor", editorReq?.text);
    const messagesAfterRewind = (await client.send({ id: "messages-rewind", type: "get_messages" })).data.messages ?? [];
    const nonSystem = messagesAfterRewind.filter((m) => m.role !== "system");
    check(nonSystem.length === 2, "rewind moved leaf to before the second user message", nonSystem.length);
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  fs.mkdirSync(tempRoot, { recursive: true });
  const only = process.env.ONLY;
  if (!only || only === "5") await scenarioGoal();
  if (!only || only === "6") await scenarioCompactionForkRewind();
  if (failures.length > 0) {
    console.error(`\nFAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nALL MOCK ADVANCED SCENARIOS PASSED");
} catch (error) {
  console.error("ERROR:", error);
  process.exit(1);
}
