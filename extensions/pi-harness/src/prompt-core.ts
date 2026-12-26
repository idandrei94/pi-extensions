/** Pure builder for the `<harness>` system-prompt section. */

export interface HarnessPromptConfig {
  subagents: {
    maxConcurrency: number;
    defaultModel: string;
    defaultThinking: string;
  };
  images: {
    maxImagesPerPrompt: number;
    budget: number;
  };
}

export function buildHarnessPromptLines(config: HarnessPromptConfig): string[] {
  return [
    "- Use the question tool for clarifications: ask before guessing when requirements are ambiguous, a decision is needed, or user preferences matter.",
    "- Use searsearch for web searches; it is the only web search tool.",
    `- Use task for subagents. At most ${config.subagents.maxConcurrency} subagents run in parallel; extra tasks queue. Default subagent model ${config.subagents.defaultModel} with thinking ${config.subagents.defaultThinking}; implementer runs with thinking off.`,
    `- Images: do not load more than ${config.images.maxImagesPerPrompt} images at once. The context keeps at most ${config.images.budget} images; older images are evicted.`,
    "- Prompt cache: keep the system prompt, tool set, and thinking effort stable during a session.",
    "- Use the goal tool to mark an active goal complete only after verifying the objective with evidence, or blocked when user input is needed.",
  ];
}
