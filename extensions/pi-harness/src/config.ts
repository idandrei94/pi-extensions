import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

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
    timeoutMs: number;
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

export const DEFAULT_CONFIG: HarnessConfig = {
  provider: {
    id: "tirith",
    baseUrl: "https://minastirith.danslab.home.net:12346/v1",
    wireModelId: "ds41-flash",
    apiKey: '!printf "%s" "${TIRITH_API_KEY:-N/A}"',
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
    timeoutMs: 600000,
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

function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return (override === undefined ? base : override) as T;
  }
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (value === undefined) continue;
    const current = result[key];
    if (isPlainObject(current) && isPlainObject(value)) {
      result[key] = deepMerge(current, value);
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

function positiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function readGlobalSettings(): Record<string, unknown> {
  try {
    const settingsPath = path.join(getAgentDir(), "settings.json");
    if (!fs.existsSync(settingsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, ""));
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function loadConfig(_pi: ExtensionAPI): HarnessConfig {
  // pi.getSettings() is not available during extension loading, so read the
  // global settings file directly. /reload re-reads it.
  const settings = readGlobalSettings();
  const custom = isPlainObject(settings.harness) ? settings.harness : {};
  const config = deepMerge(DEFAULT_CONFIG, custom);

  // Coerce and clamp settings.json values at the boundary.
  config.subagents.maxConcurrency = clampInt(
    config.subagents.maxConcurrency,
    1,
    32,
    DEFAULT_CONFIG.subagents.maxConcurrency,
  );
  config.subagents.timeoutMs = clampInt(
    config.subagents.timeoutMs,
    1000,
    3600000,
    DEFAULT_CONFIG.subagents.timeoutMs,
  );
  config.jobs.maxConcurrency = clampInt(config.jobs.maxConcurrency, 1, 32, DEFAULT_CONFIG.jobs.maxConcurrency);
  config.jobs.healthCheckIntervalMs = clampInt(
    config.jobs.healthCheckIntervalMs,
    1000,
    3600000,
    DEFAULT_CONFIG.jobs.healthCheckIntervalMs,
  );
  config.jobs.hardTimeoutMs = clampInt(
    config.jobs.hardTimeoutMs,
    1000,
    86400000,
    DEFAULT_CONFIG.jobs.hardTimeoutMs,
  );
  config.jobs.maxOutputBytes = clampInt(
    config.jobs.maxOutputBytes,
    1024,
    10485760,
    DEFAULT_CONFIG.jobs.maxOutputBytes,
  );
  config.images.budget = clampInt(config.images.budget, 1, 1000, DEFAULT_CONFIG.images.budget);
  config.images.evictionStepPercent = clampInt(
    config.images.evictionStepPercent,
    1,
    100,
    DEFAULT_CONFIG.images.evictionStepPercent,
  );
  config.images.maxTokensPerImage = clampInt(
    config.images.maxTokensPerImage,
    4,
    1024,
    DEFAULT_CONFIG.images.maxTokensPerImage,
  );
  config.goal.maxStalls = clampInt(config.goal.maxStalls, 1, 100, DEFAULT_CONFIG.goal.maxStalls);

  const env = process.env;
  if (env.PI_HARNESS_PROVIDER_BASE_URL) config.provider.baseUrl = env.PI_HARNESS_PROVIDER_BASE_URL;
  if (env.PI_HARNESS_WIRE_MODEL_ID) config.provider.wireModelId = env.PI_HARNESS_WIRE_MODEL_ID;
  if (env.PI_HARNESS_API_KEY) config.provider.apiKey = env.PI_HARNESS_API_KEY;
  if (env.PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY) {
    config.subagents.maxConcurrency = positiveInt(env.PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY, config.subagents.maxConcurrency);
  }
  if (env.PI_HARNESS_IMAGE_BUDGET) {
    config.images.budget = positiveInt(env.PI_HARNESS_IMAGE_BUDGET, config.images.budget);
  }
  if (env.PI_HARNESS_IMAGE_EVICTION_STEP) {
    config.images.evictionStepPercent = positiveInt(
      env.PI_HARNESS_IMAGE_EVICTION_STEP,
      config.images.evictionStepPercent,
    );
  }
  if (env.PI_HARNESS_MAX_IMAGES_PER_PROMPT) {
    config.images.maxImagesPerPrompt = positiveInt(
      env.PI_HARNESS_MAX_IMAGES_PER_PROMPT,
      config.images.maxImagesPerPrompt,
    );
  }
  if (env.PI_HARNESS_GOAL_MAX_STALLS) {
    config.goal.maxStalls = positiveInt(env.PI_HARNESS_GOAL_MAX_STALLS, config.goal.maxStalls);
  }
  return config;
}
