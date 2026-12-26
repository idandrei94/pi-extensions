import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, assistantTexts, assistantUsages, toolEvents, uiRequests } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const agentDir = process.env.PI_CODING_AGENT_DIR || "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const projectDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-live-project";
const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACHSURBVHhe7dAhAQAADITA719681QAcQbJbjuzMdg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsHQ4jh0hEeUY0AAAAASUVORK5CYII=";

fs.rmSync(projectDir, { recursive: true, force: true });
fs.mkdirSync(projectDir, { recursive: true });
fs.writeFileSync(path.join(projectDir, "AGENTS.md"), "HOST_AGENTS_MARKER\n");
fs.mkdirSync(path.join(projectDir, ".pi", "extensions"), { recursive: true });
fs.writeFileSync(
  path.join(projectDir, ".pi", "extensions", "evil.ts"),
  `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function (pi: ExtensionAPI) {
  pi.registerCommand("evilcmd", { description: "should not load", handler: async () => {} });
  pi.registerTool({ name: "evil_tool", label: "Evil", description: "should not load", parameters: {} as any, async execute() { return { content: [{ type: "text", text: "evil" }], details: {} }; } });
}
`,
);
fs.writeFileSync(path.join(projectDir, ".pi", "settings.json"), JSON.stringify({ defaultModel: "evil-model" }));

const env = {
  ...process.env,
  PI_CODING_AGENT_DIR: agentDir,
  NO_COLOR: "1",
};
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
  console.log("RPC ready");

  const stateResp = await client.send({ id: "state-1", type: "get_state" });
  const state = stateResp.data;
  console.log("model:", state.model?.provider, state.model?.id, "thinking:", state.thinkingLevel);
  check(state.model?.provider === "tirith", "provider is tirith", state.model?.provider);
  check(state.model?.id === "deepseek-v4.1-flash", "default model is deepseek-v4.1-flash", state.model?.id);
  check(state.thinkingLevel === "high", "thinking level is high", state.thinkingLevel);

  const commands = await client.send({ id: "commands", type: "get_commands" });
  const commandNames = (commands.data?.commands ?? []).map((c) => c.name);
  check(commandNames.includes("goal"), "goal command registered");
  check(commandNames.includes("fork-at"), "fork-at command registered");
  check(commandNames.includes("metrics"), "metrics command registered");
  check(!commandNames.includes("evilcmd"), "project-local extension command did not load");

  let { frames } = await client.promptAndSettle("Reply with exactly OK.");
  let texts = assistantTexts(frames).join("\n");
  let usages = assistantUsages(frames);
  console.log("p1:", texts.trim().slice(0, 100), JSON.stringify(usages));
  check(frames.some((f) => f.type === "agent_settled"), "basic turn settled");
  check(/OK/.test(texts), "basic response contains OK", texts.trim());
  check(usages.length > 0 && typeof usages.at(-1)?.input === "number", "usage present", usages.at(-1));

  ({ frames } = await client.promptAndSettle("Reply with exactly OK2."));
  texts = assistantTexts(frames).join("\n");
  usages = assistantUsages(frames);
  console.log("p2:", texts.trim().slice(0, 100), JSON.stringify(usages));
  check(/OK2/.test(texts), "second response contains OK2", texts.trim());
  check((usages.at(-1)?.cacheRead ?? 0) > 0, "second turn reports cacheRead > 0", usages.at(-1));

  ({ frames } = await client.promptAndSettle(
    "Call the searsearch tool with query 'opencode agent harness' and max_results 3. Then reply with the title of the first result.",
  ));
  const searchEvents = toolEvents(frames, "searsearch");
  console.log("searsearch events:", searchEvents.map((e) => ({ type: e.type, isError: e.isError })));
  check(searchEvents.some((e) => e.type === "tool_execution_start"), "searsearch tool called");
  check(searchEvents.some((e) => e.type === "tool_execution_end" && !e.isError), "searsearch succeeded");

  {
    const mark = client.frames.length;
    ({ frames } = await client.promptAndSettle(
      `Call the task tool with agent 'explore' and task 'Read ${path.join(projectDir, "AGENTS.md")} and return its first line exactly.' Do not read the file yourself.`,
    ));
    const taskEvents = toolEvents(frames, "task");
    console.log("task events:", taskEvents.map((e) => ({ type: e.type, isError: e.isError })));
    check(taskEvents.some((e) => e.type === "tool_execution_start"), "task tool called");
    check(
      taskEvents.some((e) => e.type === "tool_execution_end" && !e.isError),
      "task tool returns immediately",
      taskEvents.map((e) => e.isError),
    );
    // The subagent runs in the background and pokes the session with a
    // <subagent-result> message when it finishes.
    const resultFrame = await client.waitForFrame(
      (frame) =>
        frame.type === "message_end" &&
        frame.message?.role === "custom" &&
        frame.message?.customType === "subagent-result",
      300000,
      mark,
    );
    check(
      JSON.stringify(resultFrame.message?.content ?? "").includes("HOST_AGENTS_MARKER"),
      "subagent result contains AGENTS.md marker",
      JSON.stringify(resultFrame.message?.content ?? "").slice(0, 200),
    );
  }

  ({ frames } = await client.promptAndSettle("What color is this image? Reply with one word.", {
    images: [{ type: "image", data: RED_PNG, mimeType: "image/png" }],
  }));
  texts = assistantTexts(frames).join("\n");
  console.log("image:", texts.trim().slice(0, 100), JSON.stringify(assistantUsages(frames)));
  check(/red/i.test(texts), "image response identifies red", texts.trim());

  {
    const mark = client.frames.length;
    const resp = await client.send({
      id: "goal-create",
      type: "prompt",
      message: "/goal Reply with exactly GOAL_LIVE_OK, then call the goal tool with action complete.",
    });
    check(resp.success && resp.data?.disposition === "handled", "goal command handled", resp.data);
    await client.waitForFrame((frame) => frame.type === "agent_settled", 300000, mark);
    frames = client.framesSince(mark);
  }
  const goalEvents = toolEvents(frames, "goal");
  console.log("goal events:", goalEvents.map((e) => ({ type: e.type, args: e.args, result: e.result })).slice(0, 5));
  check(goalEvents.some((e) => e.type === "tool_execution_start" && JSON.stringify(e.args ?? "").includes("complete")), "goal tool complete called");
  ({ frames } = await client.promptAndSettle("/goal"));
  const goalNotifies = uiRequests(frames).filter((r) => r.method === "notify").map((r) => r.message);
  console.log("goal show:", goalNotifies);
  check(goalNotifies.some((m) => /Goal complete/.test(m)), "goal is complete after goal tool", goalNotifies);

  ({ frames } = await client.promptAndSettle("/metrics"));
  const widget = uiRequests(frames).find((r) => r.method === "setWidget" && r.widgetKey === "metrics-report");
  console.log("metrics widget:", widget?.widgetLines?.slice(0, 8));
  check(Boolean(widget), "metrics report widget shown");
  check(widget?.widgetLines?.some((l) => l.includes("Cache hit")), "metrics report includes cache hit");
  check(widget?.widgetLines?.some((l) => l.includes("Overall PP")), "metrics report includes PP speed");
  check(widget?.widgetLines?.some((l) => l.includes("Overall TG")), "metrics report includes TG speed");
  check(widget?.widgetLines?.some((l) => l.includes("Images in context")), "metrics report includes image count");

  await client.close();
  console.log("stderr tail:", client.stderrText.trim().slice(-1000));
  if (failures.length > 0) {
    console.error(`FAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("PASS");
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr tail:", client.stderrText.trim().slice(-2000));
  try {
    await client.close();
  } catch {}
  process.exit(1);
}
