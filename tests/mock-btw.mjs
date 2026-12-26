import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PiRpcClient, uiRequests } from "./pi-rpc-client.mjs";
import { startMockServer, imagePartsInRequest } from "./mock-openai-server.mjs";

const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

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
    (frame) =>
      frame.type === "extension_ui_request" &&
      frame.method === "setWidget" &&
      frame.widgetKey === "btw-answer" &&
      (frame.widgetLines ?? []).join("\n").includes("ALPHA"),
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

  // Image scenario: 33 images in the branch, then /btw must send the evicted
  // prefix (25 images), not the raw 33.
  const images33 = Array.from({ length: 33 }, () => ({ type: "image", data: RED_PNG, mimeType: "image/png" }));
  await client.promptAndSettle("Describe these images briefly.", { images: images33 });
  const mainBody = server.requests[server.requests.length - 1]?.body;
  const mainImages = imagePartsInRequest(mainBody).length;
  check(mainImages === 25, "main request evicts 33 -> 25 images", mainImages);

  const mark2 = client.frames.length;
  const btw2 = await client.send({ id: "btw-2", type: "prompt", message: "/btw how many images were in that message?" });
  check(btw2.success && btw2.data?.disposition === "handled", "/btw with images handled", btw2.data);
  await client.waitForFrame(
    (frame) => frame.type === "extension_ui_request" && frame.method === "setWidget" && frame.widgetKey === "btw-answer",
    60000,
    mark2,
  );
  const btwBody2 = server.requests[server.requests.length - 1]?.body;
  const btwImages = imagePartsInRequest(btwBody2).length;
  check(btwImages === 25, "/btw sends the evicted prefix (25 images), not the raw 33", btwImages);

  const mainMessages = mainBody?.messages ?? [];
  const btwMessages2 = btwBody2?.messages ?? [];
  const prefixMatches2 = mainMessages.every(
    (message, index) => JSON.stringify(message) === JSON.stringify(btwMessages2[index]),
  );
  check(prefixMatches2, "/btw image prefix matches the main session request", {
    mainCount: mainMessages.length,
    btwCount: btwMessages2.length,
  });

  const mark3 = client.frames.length;
  const metricsResp = await client.send({ id: "metrics-1", type: "prompt", message: "/metrics" });
  check(metricsResp.success, "metrics command accepted");
  const metricsWidget = client
    .framesSince(mark3)
    .find((f) => f.type === "extension_ui_request" && f.method === "setWidget" && f.widgetKey === "metrics-report");
  const metricsLines = metricsWidget?.widgetLines ?? [];
  check(
    metricsLines.some((l) => l.includes("Images in context: 25 / 32")),
    "metrics shows the effective image count (25 / 32), not the raw 33",
    metricsLines.find((l) => l.includes("Images in context")),
  );
} catch (error) {
  check(false, "mock /btw run", error instanceof Error ? error.message : String(error));
  if (client.stderrText) console.log("stderr:", client.stderrText.slice(-2000));
} finally {
  await client.close();
  await server.close();
}

console.log(failures.length === 0 ? "\nALL PASS" : `\nFAILURES: ${failures.join(", ")}`);
process.exit(failures.length === 0 ? 0 : 1);
