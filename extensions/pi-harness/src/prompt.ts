import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";
import { buildHarnessPromptLines } from "./prompt-core.ts";

export function registerPrompt(pi: ExtensionAPI, config: HarnessConfig) {
  // Snapshot the harness section at registration so a mid-session settings
  // change cannot alter the system prompt and break the prompt cache.
  const harnessSection = buildHarnessPromptLines(config).join("\n");
  pi.on("before_agent_start", async (event) => {
    const options = event.systemPromptOptions;
    if (!options) return;
    options.sections = { ...(options.sections ?? {}), harness: harnessSection };
  });
}
