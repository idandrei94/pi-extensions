import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, assistantTexts } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-live-image-error";
const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

const agentDir = path.join(tempRoot, "agent");
fs.rmSync(agentDir, { recursive: true, force: true });
fs.cpSync(baseAgentDir, agentDir, { recursive: true });
const settingsPath = path.join(agentDir, "settings.json");
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
settings.harness.images.budget = 100;
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
const projectDir = path.join(tempRoot, "project");
fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });

const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
delete env.NODE_EXTRA_CA_CERTS;
delete env.CURL_CA_BUNDLE;
const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });

try {
  await client.start();
  const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
  const { frames } = await client.promptAndSettle("Describe these images briefly.", { images: images33, timeoutMs: 300000 });
  const texts = assistantTexts(frames).join("\n");
  const compactionFrames = frames.filter((f) => f.type === "compaction_start" || f.type === "compaction_end");
  console.log("compaction frames:", compactionFrames.map((f) => ({ type: f.type, reason: f.reason, errorMessage: f.errorMessage })));
  console.log("assistant text:", texts.trim().slice(0, 300));
  const assistantErrors = frames.filter((f) => f.type === "message_end" && f.message?.role === "assistant" && f.message?.stopReason === "error");
  console.log("assistant errors:", assistantErrors.map((f) => f.message.errorMessage?.slice(0, 200)));
  const entries = await client.send({ id: "entries", type: "get_entries" });
  const compaction = (entries.data?.entries ?? []).find((e) => e.type === "compaction");
  console.log("compaction entry:", compaction?.details, compaction?.summary?.slice(0, 160));
  const ok =
    compactionFrames.some((f) => f.type === "compaction_end" && f.result) &&
    compaction?.details?.method === "image-error" &&
    texts.trim().length > 0 &&
    !texts.includes("image input: the request carries");
  console.log(ok ? "PASS" : "FAIL");
  if (!ok) process.exit(1);
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr:", client.stderrText.slice(-2000));
  process.exit(1);
} finally {
  await client.close();
}
