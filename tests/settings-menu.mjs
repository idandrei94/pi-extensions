import * as fs from "node:fs";
import * as path from "node:path";
import { PiRpcClient, uiRequests } from "./pi-rpc-client.mjs";

const cli =
  process.env.PI_CLI ||
  "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
const baseAgentDir = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-agent";
const tempRoot = "C:\\Users\\idand\\AppData\\Local\\Temp\\opencode\\pi-harness-settings-test";
const agentDir = path.join(tempRoot, "agent");
fs.rmSync(agentDir, { recursive: true, force: true });
fs.cpSync(baseAgentDir, agentDir, { recursive: true });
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

const uiQueue = [];
const seenSelects = [];
const client = new PiRpcClient({
  command: process.execPath,
  args: [cli, "--mode", "rpc", "--no-session"],
  cwd: projectDir,
  env,
  onUiRequest: (frame) => {
    if (frame.method === "select") {
      seenSelects.push({ title: frame.title, options: frame.options });
      const next = uiQueue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "input") {
      const next = uiQueue.shift();
      return next === undefined ? { cancelled: true } : { value: next };
    }
    if (frame.method === "confirm") return { confirmed: true };
    return { cancelled: true };
  },
});

async function waitForSettings(predicate, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const settings = JSON.parse(fs.readFileSync(path.join(agentDir, "settings.json"), "utf8"));
      if (predicate(settings)) return settings;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timeout waiting for settings update");
}

try {
  await client.start();

  // Change harness.subagents.maxConcurrency from 2 to 3 through the RPC menu fallback.
  uiQueue.push("Subagents", "Max concurrency: 2", "3", "Done");
  const resp = await client.send({ id: "settings-1", type: "prompt", message: "/settings" });
  check(resp.success && resp.data?.disposition === "handled", "settings command handled", resp.data);
  const settings = await waitForSettings((s) => s.harness?.subagents?.maxConcurrency === 3);
  check(settings.harness.subagents.maxConcurrency === 3, "maxConcurrency saved to settings.json", settings.harness.subagents);
  await new Promise((resolve) => setTimeout(resolve, 500));

  // Reopen the menu and verify the new value is shown.
  seenSelects.length = 0;
  uiQueue.push("Subagents", undefined, "Done");
  const resp2 = await client.send({ id: "settings-2", type: "prompt", message: "/settings" });
  check(resp2.success && resp2.data?.disposition === "handled", "settings command handled after reload", resp2.data);
  const submenu = seenSelects.find((s) => s.title === "Subagents settings");
  check(Boolean(submenu) && submenu.options.some((o) => o === "Max concurrency: 3"), "menu shows updated value", submenu?.options);

  // Verify the harness-reload command still works.
  const reloadResp = await client.send({ id: "reload-1", type: "prompt", message: "/harness-reload" });
  check(reloadResp.success && reloadResp.data?.disposition === "handled", "harness-reload command handled", reloadResp.data);
  const state = await client.send({ id: "state-after", type: "get_state" });
  check(state.success, "session still responds after reload");

  await client.close();
  if (failures.length > 0) {
    console.error(`FAILED (${failures.length}): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("PASS");
} catch (error) {
  console.error("ERROR:", error);
  console.error("stderr:", client.stderrText.slice(-2000));
  try {
    await client.close();
  } catch {}
  process.exit(1);
}
