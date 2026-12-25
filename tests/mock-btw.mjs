import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PiRpcClient, uiRequests } from "./pi-rpc-client.mjs";
import { startMockServer } from "./mock-openai-server.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir =
  process.env.PI_HARNESS_TEST_AGENT_DIR || "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-mock-btw";

const agentDir = path.join(tempRoot, "agent");
fs.rmSync(agentDir, { recursive: true, force: true });
fs.cpSync(baseAgentDir, agentDir, { recursive: true });
// Use the current repo extension, not the stale copy in the base agent dir.
fs.rmSync(path.join(agentDir, "extensions", "pi-harness"), { recursive: true, force: true });
fs.cpSync(path.join(repoRoot, "extensions", "pi-harness"), path.join(agentDir, "extensions", "pi-harness"), {
  recursive: true,
});

const projectDir = path.join(tempRoot, "project");
fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });

const failures = [];
function check(ok, label, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(label);
}

function systemText(body) {
  const sys = body.messages?.find((m) => m.role === "system" || m.role === "developer");
  return typeof sys?.content === "string" ? sys.content : JSON.stringify(sys?.content ?? "");
}

function toolNames(body) {
  return (body.tools ?? []).map((t) => t.function?.name ?? t.custom?.name ?? t.name).filter(Boolean);
}

function contentText(message) {
  if (typeof message?.content === "string") return message.content;
  if (!Array.isArray(message?.content)) return "";
  return message.content
    .map((block) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

const server = await startMockServer((record, index) => {
  if (index === 0) return { content: "ALPHA" };
  return { content: "The word was ALPHA." };
});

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

  await client.promptAndSettle("Reply with exactly one word: ALPHA");
  const before = await client.send({ id: "state-before", type: "get_state" });
  const beforeCount = before.data?.messageCount ?? before.data?.messages?.length;

  const mark = client.frames.length;
  const btw = await client.send({ id: "btw-1", type: "prompt", message: "/btw what word did you just say?" });
  check(btw.success && btw.data?.disposition === "handled", "/btw command handled", btw.data);
  const widget = await client.waitForFrame(
    (frame) => frame.type === "extension_ui_request" && frame.method === "setWidget" && frame.widgetKey === "btw-answer",
    60000,
    mark,
  );
  check((widget.widgetLines ?? []).join("\n").includes("ALPHA"), "/btw answer shown", widget.widgetLines);

  check(server.requests.length === 2, "exactly two requests (seed + /btw)", server.requests.length);
  const seed = server.requests[0]?.body;
  const btwBody = server.requests[1]?.body;

  if (seed && btwBody) {
    check(systemText(seed) === systemText(btwBody), "same system prompt as the main session");
    const seedTools = toolNames(seed);
    const btwTools = toolNames(btwBody);
    check(seedTools.length > 0 && JSON.stringify(seedTools) === JSON.stringify(btwTools), "same tool declarations", {
      seedTools,
      btwTools,
    });
    check(btwBody.model === "ds41-flash", "wire model id rewritten for /btw", btwBody.model);
    check(btwBody.temperature === 0.6 && btwBody.top_k === 40, "sampling params kept", {
      temperature: btwBody.temperature,
      top_k: btwBody.top_k,
    });
    check(
      btwBody.thinking?.type === "disabled" && btwBody.reasoning_effort === undefined,
      "/btw runs thinking off",
      { thinking: btwBody.thinking, reasoning_effort: btwBody.reasoning_effort },
    );

    const seedMessages = seed.messages ?? [];
    const btwMessages = btwBody.messages ?? [];
    const prefixMatches = seedMessages.every(
      (message, index) => JSON.stringify(message) === JSON.stringify(btwMessages[index]),
    );
    check(prefixMatches, "history prefix matches the main session request", {
      seedCount: seedMessages.length,
      btwCount: btwMessages.length,
    });

    const last = btwMessages[btwMessages.length - 1];
    const lastText = contentText(last);
    check(last?.role === "user", "question appended as a user message", last?.role);
    check(
      lastText.includes("Do not call any tools") && lastText.includes("what word did you just say?"),
      "instructions and question in the last message",
      lastText.slice(0, 160),
    );
  }

  const after = await client.send({ id: "state-after", type: "get_state" });
  const afterCount = after.data?.messageCount ?? after.data?.messages?.length;
  check(beforeCount !== undefined && beforeCount === afterCount, "/btw added nothing to the session", {
    beforeCount,
    afterCount,
  });
} catch (error) {
  check(false, "mock /btw run", error instanceof Error ? error.message : String(error));
  if (client.stderrText) console.log("stderr:", client.stderrText.slice(-2000));
} finally {
  await client.close();
  await server.close();
}

console.log(failures.length === 0 ? "\nALL PASS" : `\nFAILURES: ${failures.join(", ")}`);
process.exit(failures.length === 0 ? 0 : 1);
