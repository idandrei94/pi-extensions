import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient } from "./pi-rpc-client.mjs";
import { startMockServer } from "./mock-openai-server.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-goal-skills";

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

function lastMessageText(body) {
  const messages = body.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const role = messages[i]?.role;
    if (role === "system" || role === "developer") continue;
    return contentTextOf(messages[i]);
  }
  return "";
}

function countOccurrences(text, needle) {
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(needle, index)) !== -1) {
    count++;
    index += needle.length;
  }
  return count;
}

const SKILL_BLOCK = '<skill name="tdd"';
const SKILL_MARKER = "Test-Driven Development";

const failures = [];
function check(ok, label, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(label);
}

async function scenarioStartAndResume() {
  console.log("\n=== Goal skills: start, continuation, resume ===");
  const server = await startMockServer((record) => {
    const last = lastMessageText(record.body);
    if (last.includes("A goal is now active")) return { content: "ROUND1" };
    if (last.includes("Continue working toward the active goal.")) {
      return {
        toolCalls: [
          {
            id: `call_goal_complete_${record.index}`,
            name: "goal",
            arguments: { action: "complete", reason: "verified", evidence: "ok" },
          },
        ],
      };
    }
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-goal-skills-start");
  const projectDir = makeProjectDir("project-goal-skills-start");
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
  });
  try {
    await client.start();

    let mark = client.frames.length;
    const createResp = await client.send({
      id: "goal-skill-create",
      type: "prompt",
      message: "/goal Skill test using /skill:tdd",
    });
    check(createResp.success && createResp.data?.disposition === "handled", "goal create command handled", createResp.data);
    await client.waitForFrame(
      (frame) => frame.type === "message_end" && frame.message?.role === "assistant" && contentTextOf(frame.message).includes("OK"),
      120000,
      mark,
    );

    const kickoffReq = server.requests.find((r) => lastMessageText(r.body).includes("A goal is now active"));
    check(Boolean(kickoffReq), "kickoff request sent");
    const kickoffLast = lastMessageText(kickoffReq.body);
    check(kickoffLast.includes(SKILL_BLOCK), "kickoff prompt includes the skill block");
    check(kickoffLast.includes(SKILL_MARKER), "kickoff prompt includes the skill body");
    check(countOccurrences(kickoffLast, SKILL_BLOCK) === 1, "kickoff prompt includes the skill block exactly once", countOccurrences(kickoffLast, SKILL_BLOCK));

    const continuationReq = server.requests.find((r) => lastMessageText(r.body).includes("Continue working toward the active goal."));
    check(Boolean(continuationReq), "continuation request sent");
    const continuationLast = lastMessageText(continuationReq.body);
    check(continuationLast.includes("Round 1."), "continuation prompt includes the round counter");
    check(!continuationLast.includes(SKILL_BLOCK), "continuation prompt does not re-inject the skill block");

    // Resume: the continuation prompt should inject the skill block once.
    mark = client.frames.length;
    const resumeResp = await client.send({ id: "goal-skill-resume", type: "prompt", message: "/goal resume" });
    check(resumeResp.success && resumeResp.data?.disposition === "handled", "goal resume command handled", resumeResp.data);
    await client.waitForFrame(
      (frame) => frame.type === "message_end" && frame.message?.role === "assistant" && contentTextOf(frame.message).includes("OK"),
      120000,
      mark,
    );
    const resumeReq = server.requests.filter((r) => lastMessageText(r.body).includes("Continue working toward the active goal.")).pop();
    check(Boolean(resumeReq), "resume request sent");
    const resumeLast = lastMessageText(resumeReq.body);
    check(resumeLast.includes(SKILL_BLOCK), "resume prompt includes the skill block");
    check(countOccurrences(resumeLast, SKILL_BLOCK) === 1, "resume prompt includes the skill block exactly once", countOccurrences(resumeLast, SKILL_BLOCK));
  } finally {
    await client.close();
    await server.close();
  }
}

async function scenarioPostCompaction() {
  console.log("\n=== Goal skills: post-compaction injection ===");
  let summaryRequests = 0;
  const server = await startMockServer((record) => {
    const allText = allMessageText(record.body);
    const sys = record.body.messages.find((m) => m.role === "system" || m.role === "developer");
    const sysText = typeof sys?.content === "string" ? sys.content : "";
    if (sysText.includes("context summarization assistant") || allText.includes("<conversation>")) {
      summaryRequests++;
      return { content: "## Goal\nSkill test\n\n## Critical Context\n- compacted" };
    }
    if (lastMessageText(record.body).includes("Context was compacted")) return { content: "POST_COMPACT_OK" };
    return { content: "OK" };
  });
  const agentDir = makeAgentDir("agent-goal-skills-compact", {
    compaction: { keepRecentTokens: 1, reserveTokens: 1000 },
    harness: { goal: { continuationDelayMs: 60000 } },
  });
  const projectDir = makeProjectDir("project-goal-skills-compact");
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
  });
  try {
    await client.start();

    let mark = client.frames.length;
    const createResp = await client.send({
      id: "goal-skill-compact-create",
      type: "prompt",
      message: "/goal Skill test using /skill:tdd",
    });
    check(createResp.success && createResp.data?.disposition === "handled", "goal create command handled", createResp.data);
    await client.waitForFrame((frame) => frame.type === "agent_settled", 120000, mark);

    const beforeCount = server.requests.length;
    mark = client.frames.length;
    const compactResp = await client.send({ id: "compact-1", type: "compact" }, 120000);
    check(compactResp.success, "compact command succeeded", compactResp.error);
    check(summaryRequests > 0, "compaction summary request was made", summaryRequests);

    // The post-compaction message triggers a turn; wait for its request.
    await client.waitForFrame(
      (frame) => frame.type === "message_end" && frame.message?.role === "assistant" && contentTextOf(frame.message).includes("POST_COMPACT_OK"),
      120000,
      mark,
    );
    const postCompactRequests = server.requests.slice(beforeCount).filter((r) => {
      const sys = r.body.messages.find((m) => m.role === "system" || m.role === "developer");
      const sysText = typeof sys?.content === "string" ? sys.content : "";
      return !(sysText.includes("context summarization assistant") || allMessageText(r.body).includes("<conversation>"));
    });
    check(postCompactRequests.length === 1, "exactly one post-compaction turn ran", postCompactRequests.length);
    const postCompactLast = lastMessageText(postCompactRequests[0].body);
    check(postCompactLast.includes("<untrusted_objective>"), "post-compaction message includes the goal objective");
    check(postCompactLast.includes("Skill test"), "post-compaction message includes the objective text");
    check(postCompactLast.includes(SKILL_BLOCK), "post-compaction message includes the skill block");
    check(countOccurrences(postCompactLast, SKILL_BLOCK) === 1, "post-compaction message includes the skill block exactly once", countOccurrences(postCompactLast, SKILL_BLOCK));
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  await scenarioStartAndResume();
  await scenarioPostCompaction();
} catch (error) {
  console.error("ERROR:", error);
  failures.push("unexpected error");
}
if (failures.length > 0) {
  console.log(`\nFAILURES: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("\nAll goal skill scenarios passed.");
