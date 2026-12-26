import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { DEFAULT_CONFIG, normalizeConfig, type HarnessConfig } from "./config-core.ts";

export { DEFAULT_CONFIG, type HarnessConfig } from "./config-core.ts";

function readGlobalSettings(): Record<string, unknown> {
  try {
    const settingsPath = path.join(getAgentDir(), "settings.json");
    if (!fs.existsSync(settingsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, ""));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function loadConfig(_pi: ExtensionAPI): HarnessConfig {
  // pi.getSettings() is not available during extension loading, so read the
  // global settings file directly. /reload re-reads it.
  const settings = readGlobalSettings();
  const custom = settings.harness;
  return normalizeConfig(DEFAULT_CONFIG, custom, process.env);
}
