import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateUsage,
  cacheHitPercent,
  computeSpeeds,
  formatPercent,
  formatSpeed,
  formatTokens,
} from "../extensions/pi-harness/src/metrics-calc.ts";

test("cache hit percent uses cacheRead over all prompt tokens", () => {
  assert.equal(cacheHitPercent(900, 100, 0), 90);
  assert.equal(cacheHitPercent(0, 0, 0), 0);
  assert.equal(cacheHitPercent(50, 50, 0), 50);
});

test("speeds prefer StrixFold telemetry", () => {
  const result = computeSpeeds({
    usage: { input: 1000, output: 200, cacheRead: 9000, cacheWrite: 0 },
    telemetry: { tokensPerSecond: 45, seconds: 5, prefillSeconds: 1, timeToFirstToken: 0.5 },
    wallMs: 6000,
    ttftMs: 700,
  });
  assert.equal(result.ppSpeed, 1000);
  assert.equal(result.tgSpeed, 45);
  assert.equal(result.ttftMs, 500);
  assert.equal(result.cacheHitPct, 90);
});

test("speeds fall back to wall-clock and ttft", () => {
  const result = computeSpeeds({
    usage: { input: 800, output: 100, cacheRead: 0, cacheWrite: 0 },
    wallMs: 3000,
    ttftMs: 1000,
  });
  assert.equal(result.ppSpeed, 800);
  assert.equal(result.tgSpeed, 50);
  assert.equal(result.decodeMs, 2000);
});

test("aggregateUsage sums buckets and turns", () => {
  const total = aggregateUsage([
    { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, reasoning: 2 },
    { input: 20, output: 7, cacheRead: 200, cacheWrite: 1, reasoning: 3 },
  ]);
  assert.equal(total.input, 30);
  assert.equal(total.output, 12);
  assert.equal(total.cacheRead, 300);
  assert.equal(total.cacheWrite, 1);
  assert.equal(total.reasoning, 5);
  assert.equal(total.turns, 2);
});

test("formatters are stable", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1234), "1.2k");
  assert.equal(formatTokens(123456), "123k");
  assert.equal(formatTokens(1234567), "1.23M");
  assert.equal(formatSpeed(45.2), "45.2 t/s");
  assert.equal(formatSpeed(1100), "1.1k t/s");
  assert.equal(formatPercent(87.34), "87.3%");
});
