/**
 * Pure config defaults and normalization. Kept separate from `config.ts` so
 * tests can import it without the Pi runtime.
 */

export interface HarnessConfig {
  provider: {
    id: string;
    baseUrl: string;
    wireModelId: string;
    apiKey: string;
    mainModelId: string;
    subagentModelId: string;
    mainContextWindow: number;
    mainMaxTokens: number;
    subagentContextWindow: number;
    subagentMaxTokens: number;
    sampling: { temperature: number; top_k: number };
  };
  subagents: {
    maxConcurrency: number;
    maxParallelTasks: number;
    allowProjectAgents: boolean;
    healthCheckIntervalMs: number;
    hardTimeoutMs: number;
    defaultModel: string;
    defaultThinking: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  };
  jobs: {
    maxConcurrency: number;
    healthCheckIntervalMs: number;
    hardTimeoutMs: number;
    maxOutputBytes: number;
  };
  images: {
    budget: number;
    evictionStepPercent: number;
    maxImagesPerPrompt: number;
    targetBytes: number;
    jpegQuality: number;
    resizeCacheSize: number;
    maxTokensPerImage: number;
    minPixels: number;
    patchSize: number;
    downsample: number;
  };
  goal: {
    maxStalls: number;
    maxObjective: number;
    continuationDelayMs: number;
  };
  loopGuard: {
    enabled: boolean;
    windowSteps: number;
    minSteps: number;
    staticThreshold: number;
    backstopRounds: number;
    cooldownSteps: number;
    llmModel: string;
    llmMaxTokens: number;
    llmTimeoutMs: number;
    thinkingLoop: {
      enabled: boolean;
      sampleEveryChars: number;
      windowWords: number;
      ngramSize: number;
      threshold: number;
      sustainedSamples: number;
      cooldownSamples: number;
    };
  };
  compaction: {
    methodOrder: string[];
    maxSummaryTokens: number;
    softMaxSummaryTokens: number;
  };
  metrics: {
    enabled: boolean;
  };
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export const DEFAULT_CONFIG: HarnessConfig = {
  provider: {
    id: "tirith",
    baseUrl: "https://minastirith.danslab.home.net:12346/v1",
    wireModelId: "ds41-flash",
    apiKey: "N/A",
    mainModelId: "deepseek-v4.1-flash",
    subagentModelId: "deepseek-v4.1-flash-400k",
    mainContextWindow: 1046510,
    mainMaxTokens: 128000,
    subagentContextWindow: 400000,
    subagentMaxTokens: 65536,
    sampling: { temperature: 0.6, top_k: 40 },
  },
  subagents: {
    maxConcurrency: 2,
    maxParallelTasks: 8,
    allowProjectAgents: false,
    healthCheckIntervalMs: 300000,
    hardTimeoutMs: 3600000,
    defaultModel: "tirith/deepseek-v4.1-flash-400k",
    defaultThinking: "high",
  },
  jobs: {
    maxConcurrency: 4,
    healthCheckIntervalMs: 300000,
    hardTimeoutMs: 1800000,
    maxOutputBytes: 262144,
  },
  images: {
    budget: 32,
    evictionStepPercent: 25,
    maxImagesPerPrompt: 10,
    targetBytes: 2 * 1024 * 1024,
    jpegQuality: 85,
    resizeCacheSize: 128,
    maxTokensPerImage: 1024,
    minPixels: 544 * 544,
    patchSize: 14,
    downsample: 3,
  },
  goal: {
    maxStalls: 3,
    maxObjective: 4000,
    continuationDelayMs: 800,
  },
  loopGuard: {
    enabled: true,
    windowSteps: 20,
    minSteps: 5,
    staticThreshold: 0.5,
    backstopRounds: 3,
    cooldownSteps: 10,
    llmModel: "tirith/deepseek-v4.1-flash-400k",
    llmMaxTokens: 600,
    llmTimeoutMs: 20000,
    thinkingLoop: {
      enabled: true,
      sampleEveryChars: 800,
      windowWords: 400,
      ngramSize: 4,
      threshold: 0.5,
      sustainedSamples: 3,
      cooldownSamples: 20,
    },
  },
  compaction: {
    methodOrder: ["handoff", "soft"],
    maxSummaryTokens: 16384,
    softMaxSummaryTokens: 8192,
  },
  metrics: {
    enabled: true,
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Deep merge that keeps the base shape: an object field is never replaced by a
 * non-object override, so malformed settings fall back to defaults instead of
 * crashing. The base is cloned first so DEFAULT_CONFIG is never mutated.
 */
export function deepMergeConfig<T>(base: T, override: unknown): T {
  if (!isPlainObject(base)) return (override === undefined ? base : override) as T;
  if (!isPlainObject(override)) return base;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (value === undefined) continue;
    const current = result[key];
    if (isPlainObject(current)) {
      result[key] = isPlainObject(value) ? deepMergeConfig(current, value) : current;
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function clampField(obj: any, key: string, min: number, max: number, fallback: number): void {
  obj[key] = clampInt(obj[key], min, max, fallback);
}

function clampFloatField(obj: any, key: string, min: number, max: number, fallback: number): void {
  obj[key] = clampFloat(obj[key], min, max, fallback);
}

function applyClamps(config: HarnessConfig): void {
  const d = DEFAULT_CONFIG;
  clampField(config.provider, "mainContextWindow", 1, 10_000_000, d.provider.mainContextWindow);
  clampField(config.provider, "mainMaxTokens", 1, 1_000_000, d.provider.mainMaxTokens);
  clampField(config.provider, "subagentContextWindow", 1, 10_000_000, d.provider.subagentContextWindow);
  clampField(config.provider, "subagentMaxTokens", 1, 1_000_000, d.provider.subagentMaxTokens);
  clampFloatField(config.provider.sampling, "temperature", 0, 2, d.provider.sampling.temperature);
  clampField(config.provider.sampling, "top_k", 1, 200, d.provider.sampling.top_k);

  clampField(config.subagents, "maxConcurrency", 1, 32, d.subagents.maxConcurrency);
  clampField(config.subagents, "maxParallelTasks", 1, 32, d.subagents.maxParallelTasks);
  clampField(config.subagents, "healthCheckIntervalMs", 1000, 3_600_000, d.subagents.healthCheckIntervalMs);
  clampField(config.subagents, "hardTimeoutMs", 1000, 86_400_000, d.subagents.hardTimeoutMs);
  if (!THINKING_LEVELS.includes(config.subagents.defaultThinking as any)) {
    config.subagents.defaultThinking = d.subagents.defaultThinking;
  }

  clampField(config.jobs, "maxConcurrency", 1, 32, d.jobs.maxConcurrency);
  clampField(config.jobs, "healthCheckIntervalMs", 1000, 3_600_000, d.jobs.healthCheckIntervalMs);
  clampField(config.jobs, "hardTimeoutMs", 1000, 86_400_000, d.jobs.hardTimeoutMs);
  clampField(config.jobs, "maxOutputBytes", 1024, 10_485_760, d.jobs.maxOutputBytes);

  clampField(config.images, "budget", 1, 1000, d.images.budget);
  clampField(config.images, "evictionStepPercent", 1, 100, d.images.evictionStepPercent);
  clampField(config.images, "maxImagesPerPrompt", 1, 100, d.images.maxImagesPerPrompt);
  clampField(config.images, "targetBytes", 1024, 50 * 1024 * 1024, d.images.targetBytes);
  clampField(config.images, "jpegQuality", 1, 100, d.images.jpegQuality);
  clampField(config.images, "resizeCacheSize", 1, 1024, d.images.resizeCacheSize);
  clampField(config.images, "maxTokensPerImage", 4, 1024, d.images.maxTokensPerImage);
  clampField(config.images, "minPixels", 1, 4096 * 4096, d.images.minPixels);
  clampField(config.images, "patchSize", 1, 64, d.images.patchSize);
  clampField(config.images, "downsample", 1, 16, d.images.downsample);

  clampField(config.goal, "maxStalls", 1, 100, d.goal.maxStalls);
  clampField(config.goal, "maxObjective", 100, 100_000, d.goal.maxObjective);
  clampField(config.goal, "continuationDelayMs", 0, 60_000, d.goal.continuationDelayMs);

  clampField(config.loopGuard, "windowSteps", 1, 200, d.loopGuard.windowSteps);
  clampField(config.loopGuard, "minSteps", 0, 200, d.loopGuard.minSteps);
  clampFloatField(config.loopGuard, "staticThreshold", 0, 1, d.loopGuard.staticThreshold);
  clampField(config.loopGuard, "backstopRounds", 1, 100, d.loopGuard.backstopRounds);
  clampField(config.loopGuard, "cooldownSteps", 0, 1000, d.loopGuard.cooldownSteps);
  clampField(config.loopGuard, "llmMaxTokens", 1, 8192, d.loopGuard.llmMaxTokens);
  clampField(config.loopGuard, "llmTimeoutMs", 1000, 300_000, d.loopGuard.llmTimeoutMs);

  const tl = config.loopGuard.thinkingLoop;
  const dtl = d.loopGuard.thinkingLoop;
  clampField(tl, "sampleEveryChars", 1, 100_000, dtl.sampleEveryChars);
  clampField(tl, "windowWords", 10, 10_000, dtl.windowWords);
  clampField(tl, "ngramSize", 1, 10, dtl.ngramSize);
  clampFloatField(tl, "threshold", 0, 1, dtl.threshold);
  clampField(tl, "sustainedSamples", 1, 100, dtl.sustainedSamples);
  clampField(tl, "cooldownSamples", 0, 1000, dtl.cooldownSamples);

  clampField(config.compaction, "maxSummaryTokens", 1, 100_000, d.compaction.maxSummaryTokens);
  clampField(config.compaction, "softMaxSummaryTokens", 1, 100_000, d.compaction.softMaxSummaryTokens);
}

function applyEnvOverrides(config: HarnessConfig, env: Record<string, string | undefined>): void {
  if (env.PI_HARNESS_PROVIDER_BASE_URL) config.provider.baseUrl = env.PI_HARNESS_PROVIDER_BASE_URL;
  if (env.PI_HARNESS_WIRE_MODEL_ID) config.provider.wireModelId = env.PI_HARNESS_WIRE_MODEL_ID;
  if (env.PI_HARNESS_API_KEY) config.provider.apiKey = env.PI_HARNESS_API_KEY;
  if (env.TIRITH_API_KEY) config.provider.apiKey = env.TIRITH_API_KEY;
  if (env.PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY) {
    config.subagents.maxConcurrency = clampInt(
      env.PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY,
      1,
      32,
      config.subagents.maxConcurrency,
    );
  }
  if (env.PI_HARNESS_IMAGE_BUDGET) {
    config.images.budget = clampInt(env.PI_HARNESS_IMAGE_BUDGET, 1, 1000, config.images.budget);
  }
  if (env.PI_HARNESS_IMAGE_EVICTION_STEP) {
    config.images.evictionStepPercent = clampInt(
      env.PI_HARNESS_IMAGE_EVICTION_STEP,
      1,
      100,
      config.images.evictionStepPercent,
    );
  }
  if (env.PI_HARNESS_MAX_IMAGES_PER_PROMPT) {
    config.images.maxImagesPerPrompt = clampInt(
      env.PI_HARNESS_MAX_IMAGES_PER_PROMPT,
      1,
      100,
      config.images.maxImagesPerPrompt,
    );
  }
  if (env.PI_HARNESS_GOAL_MAX_STALLS) {
    config.goal.maxStalls = clampInt(env.PI_HARNESS_GOAL_MAX_STALLS, 1, 100, config.goal.maxStalls);
  }
}

function deriveModelIds(config: HarnessConfig): void {
  const defaultProvider = DEFAULT_CONFIG.provider.id;
  if (config.provider.id === defaultProvider) return;
  const prefix = `${defaultProvider}/`;
  if (config.subagents.defaultModel.startsWith(prefix)) {
    config.subagents.defaultModel = `${config.provider.id}/${config.subagents.defaultModel.slice(prefix.length)}`;
  }
  if (config.loopGuard.llmModel.startsWith(prefix)) {
    config.loopGuard.llmModel = `${config.provider.id}/${config.loopGuard.llmModel.slice(prefix.length)}`;
  }
}

/**
 * Older settings used `subagents.timeoutMs` as the kill timer. Map it to
 * `hardTimeoutMs` when the new key is absent so existing configs keep working.
 */
function migrateSubagentTimeout(custom: unknown): unknown {
  if (!isPlainObject(custom)) return custom;
  const subagents = custom.subagents;
  if (!isPlainObject(subagents)) return custom;
  if (subagents.hardTimeoutMs !== undefined) return custom;
  if (subagents.timeoutMs === undefined) return custom;
  const { timeoutMs, ...rest } = subagents;
  return { ...custom, subagents: { ...rest, hardTimeoutMs: timeoutMs } };
}

/** Clone defaults, merge user settings, clamp everything, then apply env overrides. */
export function normalizeConfig(
  defaults: HarnessConfig,
  custom: unknown,
  env: Record<string, string | undefined> = {},
): HarnessConfig {
  const config = deepMergeConfig(structuredClone(defaults), migrateSubagentTimeout(custom));
  applyClamps(config);
  applyEnvOverrides(config, env);
  deriveModelIds(config);
  return config;
}
