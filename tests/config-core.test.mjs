import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig, DEFAULT_CONFIG } from "../extensions/pi-harness/src/config-core.ts";

test("normalizeConfig does not mutate DEFAULT_CONFIG", () => {
  const first = normalizeConfig(DEFAULT_CONFIG, {}, { PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY: "8" });
  assert.equal(first.subagents.maxConcurrency, 8);
  const second = normalizeConfig(DEFAULT_CONFIG, {}, {});
  assert.equal(second.subagents.maxConcurrency, 2);
  assert.equal(DEFAULT_CONFIG.subagents.maxConcurrency, 2);
});

test("bad section shapes fall back to defaults instead of throwing", () => {
  const config = normalizeConfig(DEFAULT_CONFIG, { subagents: null, jobs: "x", images: [] }, {});
  assert.equal(config.subagents.maxConcurrency, DEFAULT_CONFIG.subagents.maxConcurrency);
  assert.equal(config.jobs.maxConcurrency, DEFAULT_CONFIG.jobs.maxConcurrency);
  assert.equal(config.images.budget, DEFAULT_CONFIG.images.budget);
});

test("env overrides respect the same clamps as settings", () => {
  const config = normalizeConfig(
    DEFAULT_CONFIG,
    {},
    {
      PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY: "1000",
      PI_HARNESS_IMAGE_BUDGET: "99999",
      PI_HARNESS_IMAGE_EVICTION_STEP: "500",
      PI_HARNESS_MAX_IMAGES_PER_PROMPT: "999",
      PI_HARNESS_GOAL_MAX_STALLS: "999",
    },
  );
  assert.equal(config.subagents.maxConcurrency, 32);
  assert.equal(config.images.budget, 1000);
  assert.equal(config.images.evictionStepPercent, 100);
  assert.equal(config.images.maxImagesPerPrompt, 100);
  assert.equal(config.goal.maxStalls, 100);
});

test("default API key is the N/A sentinel and TIRITH_API_KEY overrides it", () => {
  assert.equal(DEFAULT_CONFIG.provider.apiKey, "N/A");
  const config = normalizeConfig(DEFAULT_CONFIG, {}, { TIRITH_API_KEY: "secret" });
  assert.equal(config.provider.apiKey, "secret");
});

test("model ids derive from the configured provider id", () => {
  const config = normalizeConfig(DEFAULT_CONFIG, { provider: { id: "other" } }, {});
  assert.equal(config.subagents.defaultModel, "other/deepseek-v4.1-flash-400k");
  assert.equal(config.loopGuard.llmModel, "other/deepseek-v4.1-flash-400k");
});

test("loopGuard and thinkingLoop fields are clamped", () => {
  const config = normalizeConfig(
    DEFAULT_CONFIG,
    {
      loopGuard: {
        backstopRounds: 0,
        cooldownSteps: -5,
        windowSteps: 0,
        thinkingLoop: { sampleEveryChars: 0, sustainedSamples: 0, cooldownSamples: -1, ngramSize: 0 },
      },
    },
    {},
  );
  assert.ok(config.loopGuard.backstopRounds >= 1);
  assert.ok(config.loopGuard.cooldownSteps >= 0);
  assert.ok(config.loopGuard.windowSteps >= 1);
  assert.ok(config.loopGuard.thinkingLoop.sampleEveryChars >= 1);
  assert.ok(config.loopGuard.thinkingLoop.sustainedSamples >= 1);
  assert.ok(config.loopGuard.thinkingLoop.cooldownSamples >= 0);
  assert.ok(config.loopGuard.thinkingLoop.ngramSize >= 1);
});

test("unknown thinking level falls back to the default", () => {
  const config = normalizeConfig(DEFAULT_CONFIG, { subagents: { defaultThinking: "turbo" } }, {});
  assert.equal(config.subagents.defaultThinking, DEFAULT_CONFIG.subagents.defaultThinking);
});

test("subagent timeouts default to 5 min health checks and a 60 min hard timeout", () => {
  assert.equal(DEFAULT_CONFIG.subagents.healthCheckIntervalMs, 300000);
  assert.equal(DEFAULT_CONFIG.subagents.hardTimeoutMs, 3600000);
  const config = normalizeConfig(DEFAULT_CONFIG, {}, {});
  assert.equal(config.subagents.healthCheckIntervalMs, 300000);
  assert.equal(config.subagents.hardTimeoutMs, 3600000);
});

test("legacy subagents.timeoutMs maps to hardTimeoutMs when hardTimeoutMs is absent", () => {
  const config = normalizeConfig(DEFAULT_CONFIG, { subagents: { timeoutMs: 600000 } }, {});
  assert.equal(config.subagents.hardTimeoutMs, 600000);
  assert.equal(config.subagents.healthCheckIntervalMs, 300000);
});

test("hardTimeoutMs wins over legacy timeoutMs when both are present", () => {
  const config = normalizeConfig(DEFAULT_CONFIG, { subagents: { timeoutMs: 600000, hardTimeoutMs: 900000 } }, {});
  assert.equal(config.subagents.hardTimeoutMs, 900000);
});

test("subagent timeout values are clamped", () => {
  const low = normalizeConfig(DEFAULT_CONFIG, { subagents: { hardTimeoutMs: 0, healthCheckIntervalMs: 0 } }, {});
  assert.equal(low.subagents.hardTimeoutMs, 1000);
  assert.equal(low.subagents.healthCheckIntervalMs, 1000);
  const high = normalizeConfig(
    DEFAULT_CONFIG,
    { subagents: { hardTimeoutMs: 999999999, healthCheckIntervalMs: 999999999 } },
    {},
  );
  assert.equal(high.subagents.hardTimeoutMs, 86400000);
  assert.equal(high.subagents.healthCheckIntervalMs, 3600000);
});
