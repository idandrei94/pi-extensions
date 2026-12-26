import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTokens, computeSpeeds, aggregateUsage } from "../extensions/pi-harness/src/metrics-calc.ts";

test("formatTokens rounds before choosing the unit", () => {
  assert.equal(formatTokens(999.6), "1.0k");
  assert.equal(formatTokens(999.4), "999");
  assert.equal(formatTokens(9999.6), "10k");
});

test("computeSpeeds subtracts TTFT from total seconds when prefill is missing", () => {
  const speed = computeSpeeds({
    usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 },
    telemetry: { seconds: 5, timeToFirstToken: 1 },
  });
  // decode = 5 - 1 = 4s, so tg = 100 / 4 = 25
  assert.equal(speed.tgSpeed, 25);
});

test("aggregateUsage does not produce NaN when fields are undefined", () => {
  const total = aggregateUsage([{ input: undefined, output: undefined, cacheRead: undefined, cacheWrite: undefined }]);
  assert.ok(Number.isFinite(total.totalTokens));
  assert.equal(total.totalTokens, 0);
});
