import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, assistantTexts, toolEvents } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\.pi\\agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-live-goal-skills";
const agentDir = path.join(tempRoot, "agent");
fs.rmSync(agentDir, { recursive: true, force: true });
fs.mkdirSync(agentDir, { recursive: true });
for (const name of ["settings.json", "auth.json", "models-store.json", "SYSTEM.md", "AGENTS.md"]) {
  const src = path.join(baseAgentDir, name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(agentDir, name));
}
for (const name of ["skills", "agents", "extensions", "themes"]) {
  const src = path.join(baseAgentDir, name);
  if (fs.existsSync(src)) fs.cpSync(src, path.join(agentDir, name), { recursive: true });
}
const projectDir = path.join(tempRoot, "project");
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

const client = new PiRpcClient({
  command: process.execPath,
  args: [cli, "--mode", "rpc", "--no-session"],
  cwd: projectDir,
  env,
});

try {
  await client.start();
  const mark = client.frames.length;
  const createResp = await client.send({
    id: "goal-skill-live",
    type: "prompt",
    message:
      "/goal Use the injected handoff skill. Reply with the exact first sentence of the handoff skill body verbatim, then call the goal tool with action complete. /skill:handoff",
  });
  check(createResp.success && createResp.data?.disposition === "handled", "goal create command handled", createResp.data);

  await client.waitForFrame(
    (frame) => frame.type === "agent_settled",
    180000,
    mark,
  );
  const frames = client.framesSince(mark);
  const texts = assistantTexts(frames);
  const all = texts.join("\n");
  console.log("assistant texts:", all.slice(0, 1200));
  check(
    all.includes("Write a handoff document summarising the current conversation"),
    "model quoted the handoff skill body (proves the skill was injected)",
    all.slice(0, 400),
  );

  const goalEvents = toolEvents(frames, "goal");
  check(
    goalEvents.some((e) => e.type === "tool_execution_end" && !e.isError),
    "goal tool completed the goal",
  );
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr:", client.stderrText.slice(-2000));
  failures.push("unexpected error");
} finally {
  await client.close();
}

if (failures.length > 0) {
  console.log(`\nFAILURES: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("\nLive goal skills test passed.");
