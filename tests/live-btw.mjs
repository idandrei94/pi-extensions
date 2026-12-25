import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PiRpcClient, uiRequests } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const agentDir = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
const projectDir = path.join(os.tmpdir(), "opencode", "pi-harness-btw-project");
fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });

const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
delete env.NODE_EXTRA_CA_CERTS;
delete env.CURL_CA_BUNDLE;

const failures = [];
function check(ok, label, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!ok) failures.push(label);
}

const uiQueue = [];
const client = new PiRpcClient({
  command: process.execPath,
  args: [cli, "--mode", "rpc", "--no-session"],
  cwd: projectDir,
  env,
  onUiRequest: (frame) => {
    if (frame.method === "input") {
      const next = uiQueue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    return { cancelled: true };
  },
});

function widgetFrames(frames) {
  return uiRequests(frames).filter((frame) => frame.method === "setWidget" && frame.widgetKey === "btw-answer");
}

try {
  await client.start();

  // 1. Seed the conversation so /btw has context to answer from.
  const seed = await client.promptAndSettle("Reply with exactly one word: ALPHA");
  const seedText = seed.frames
    .filter((frame) => frame.type === "message_end" && frame.message?.role === "assistant")
    .flatMap((frame) => (Array.isArray(frame.message.content) ? frame.message.content : []))
    .filter((block) => block?.type === "text")
    .map((block) => block.text)
    .join(" ");
  check(/ALPHA/i.test(seedText), "seed turn answered ALPHA", seedText.slice(0, 80));

  const before = await client.send({ id: "state-before", type: "get_state" });
  const beforeCount = before.data?.messageCount ?? before.data?.messages?.length;

  // 2. /btw with a question: answer comes from the session context, nothing is added.
  const mark = client.frames.length;
  const btw = await client.send({ id: "btw-1", type: "prompt", message: "/btw what word did you just say?" });
  check(btw.success && btw.data?.disposition === "handled", "/btw command handled", btw.data);
  const widget = await client.waitForFrame(
    (frame) => frame.type === "extension_ui_request" && frame.method === "setWidget" && frame.widgetKey === "btw-answer",
    120000,
    mark,
  );
  const widgetText = (widget.widgetLines ?? []).join("\n");
  check(/ALPHA/i.test(widgetText), "/btw answer uses the conversation context", widgetText.slice(0, 200));

  const after = await client.send({ id: "state-after", type: "get_state" });
  const afterCount = after.data?.messageCount ?? after.data?.messages?.length;
  check(beforeCount !== undefined && beforeCount === afterCount, "/btw added nothing to the session", { beforeCount, afterCount });

  // 3. /btw with no arguments prompts for the question.
  uiQueue.push("What is 2+2? Answer with the number only.");
  const mark2 = client.frames.length;
  const btw2 = await client.send({ id: "btw-2", type: "prompt", message: "/btw" });
  check(btw2.success && btw2.data?.disposition === "handled", "/btw with no args handled", btw2.data);
  const widget2 = await client.waitForFrame(
    (frame) => frame.type === "extension_ui_request" && frame.method === "setWidget" && frame.widgetKey === "btw-answer",
    120000,
    mark2,
  );
  const widgetText2 = (widget2.widgetLines ?? []).join("\n");
  check(/4/.test(widgetText2), "/btw prompted and answered the typed question", widgetText2.slice(0, 200));

  const after2 = await client.send({ id: "state-after-2", type: "get_state" });
  const afterCount2 = after2.data?.messageCount ?? after2.data?.messages?.length;
  check(beforeCount === afterCount2, "/btw with no args added nothing to the session", { beforeCount, afterCount2 });
} catch (error) {
  check(false, "live /btw run", error instanceof Error ? error.message : String(error));
  if (client.stderrText) console.log("stderr:", client.stderrText.slice(-2000));
} finally {
  await client.close();
}

console.log(failures.length === 0 ? "\nALL PASS" : `\nFAILURES: ${failures.join(", ")}`);
process.exit(failures.length === 0 ? 0 : 1);
