import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, assistantTexts, toolEvents } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const agentDir = process.env.PI_CODING_AGENT_DIR || "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const projectDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-live-implementer";
fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });
const targetFile = path.join(projectDir, "implementer-output.txt");
const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
delete env.NODE_EXTRA_CA_CERTS;
delete env.CURL_CA_BUNDLE;
const client = new PiRpcClient({ command: process.execPath, args: [cli, "--mode", "rpc", "--no-session"], cwd: projectDir, env });
try {
  await client.start();
  const { frames } = await client.promptAndSettle(
    `Call the task tool with agent 'implementer' and task 'Create ${targetFile} containing exactly IMPLEMENTER_OK (no extra text). Then reply with the subagent result.' Do not create the file yourself.`,
    { timeoutMs: 300000 },
  );
  const taskEvents = toolEvents(frames, "task");
  const end = taskEvents.find((e) => e.type === "tool_execution_end");
  console.log("task end isError:", end?.isError);
  console.log("task result:", JSON.stringify(end?.result).slice(0, 600));
  const fileContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, "utf8").trim() : undefined;
  console.log("file content:", JSON.stringify(fileContent));
  const texts = assistantTexts(frames).join("\n");
  console.log("assistant text:", texts.trim().slice(0, 300));
  const details = end?.result?.details;
  const usage = details?.results?.[0]?.usage;
  console.log("subagent usage:", usage);
  const ok =
    fileContent === "IMPLEMENTER_OK" &&
    end &&
    !end.isError &&
    usage &&
    (usage.reasoning ?? 0) === 0 &&
    /IMPLEMENTER_OK/.test(texts);
  console.log(ok ? "PASS" : "FAIL");
  if (!ok) process.exit(1);
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr:", client.stderrText.slice(-2000));
  process.exit(1);
} finally {
  await client.close();
}
