import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-live-compaction";
const agentDir = path.join(tempRoot, "agent");
fs.rmSync(agentDir, { recursive: true, force: true });
fs.cpSync(baseAgentDir, agentDir, { recursive: true });
const settingsPath = path.join(agentDir, "settings.json");
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
settings.compaction.keepRecentTokens = 1;
settings.compaction.reserveTokens = 1000;
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
const projectDir = path.join(tempRoot, "project");
fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });
const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
delete env.NODE_EXTRA_CA_CERTS;
delete env.CURL_CA_BUNDLE;
const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc"], cwd: projectDir, env });

try {
  await client.start();
  let mark = client.frames.length;
  await client.send({ id: "goal-create", type: "prompt", message: "/goal Preserve GOAL_OBJ_42" });
  await client.waitForFrame((f) => f.type === "agent_settled", 120000, mark);
  await client.send({ id: "goal-pause", type: "prompt", message: "/goal pause" });
  await client.promptAndSettle("Remember ALPHA-42");
  await client.promptAndSettle("Remember BETA-99");

  const compactResp = await client.send({ id: "compact", type: "compact" }, 300000);
  console.log("compact response:", JSON.stringify(compactResp).slice(0, 1200));
  const summary = String(compactResp.data?.summary ?? "");
  const ok =
    compactResp.success &&
    summary.includes("ALPHA-42") &&
    summary.includes("BETA-99") &&
    summary.includes("GOAL_OBJ_42") &&
    compactResp.data?.details?.method === "handoff";
  console.log(ok ? "PASS" : "FAIL");
  if (!ok) process.exit(1);
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr:", client.stderrText.slice(-2000));
  process.exit(1);
} finally {
  await client.close();
}
