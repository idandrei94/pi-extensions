import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";

export function registerPrompt(pi: ExtensionAPI, config: HarnessConfig) {
  pi.on("before_agent_start", async (event) => {
    const options = event.systemPromptOptions;
    if (!options) return;
    const lines = [
      "- Use the question tool for clarifications: ask before guessing when requirements are ambiguous, a decision is needed, or user preferences matter.",
      "- Use searsearch for web searches; it is the only web search tool.",
      `- Use task for subagents. At most ${config.subagents.maxConcurrency} subagents run in parallel; extra tasks queue. Subagents use the 400k model with thinking high; implementer runs with thinking off.`,
      `- Images: do not load more than ${config.images.maxImagesPerPrompt} images at once. The context keeps at most ${config.images.budget} images; older images are evicted.`,
      "- Prompt cache: keep the system prompt, tool set, and thinking effort stable during a session.",
      "- Use the goal tool to mark an active goal complete only after verifying the objective with evidence, or blocked when user input is needed.",
    ];
    options.sections = { ...(options.sections ?? {}), harness: lines.join("\n") };
  });
}
