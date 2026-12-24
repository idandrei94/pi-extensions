import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";
import { rewriteStrixfoldPayload } from "./payload.ts";

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function strixfoldCompat() {
  return {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: true,
    thinkingFormat: "deepseek" as const,
    maxTokensField: "max_tokens" as const,
    requiresReasoningContentOnAssistantMessages: true,
    requiresNonNullAssistantContent: true,
    supportsUsageInStreaming: true,
    supportsFinishReason: true,
    supportsMidConvoSystemMessages: false,
    supportsMidConvoToolAdditions: false,
    promptCacheKeyMode: "disabled" as const,
    sendSessionAffinityHeaders: false,
    supportsLongCacheRetention: false,
  };
}

export function registerProvider(pi: ExtensionAPI, config: HarnessConfig) {
  const provider = config.provider;
  const thinkingLevelMap = { minimal: null, low: null, medium: null } as const;

  pi.registerProvider(provider.id, {
    name: "StrixFold",
    baseUrl: provider.baseUrl,
    api: "openai-completions",
    apiKey: provider.apiKey,
    authHeader: false,
    models: [
      {
        id: provider.mainModelId,
        name: "DeepSeek V4.1 Flash (StrixFold)",
        reasoning: true,
        input: ["text", "image"],
        cost: ZERO_COST,
        contextWindow: provider.mainContextWindow,
        maxTokens: provider.mainMaxTokens,
        samplingParams: { ...provider.sampling },
        thinkingLevelMap: { ...thinkingLevelMap },
        compat: strixfoldCompat(),
      },
      {
        id: provider.subagentModelId,
        name: "DeepSeek V4.1 Flash 400k (subagents)",
        reasoning: true,
        input: ["text", "image"],
        cost: ZERO_COST,
        contextWindow: provider.subagentContextWindow,
        maxTokens: provider.subagentMaxTokens,
        samplingParams: { ...provider.sampling },
        thinkingLevelMap: { ...thinkingLevelMap },
        compat: strixfoldCompat(),
      },
    ],
  });

  pi.on("before_provider_request", (event, ctx) => {
    if (ctx.model?.provider !== provider.id) return;
    return rewriteStrixfoldPayload(event.payload, provider.wireModelId, provider.sampling);
  });

  // StrixFold's cache is free and server-managed; don't spend compute warming it.
  pi.on("cache_warming_decision", (_event, ctx) => {
    if (ctx.model?.provider === provider.id) return { action: "stop" };
  });
}
