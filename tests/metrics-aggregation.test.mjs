import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateUsage, addSubagentUsage } from "../extensions/pi-harness/src/metrics-calc.ts";

test("aggregateUsage sums explicit turns instead of counting array elements", () => {
  const total = aggregateUsage([
    { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, turns: 3 },
    { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, turns: 1 },
  ]);
  assert.equal(total.turns, 4);
});

test("addSubagentUsage counts runs, completed, failed, and turns", () => {
  let totals = {
    runs: 0,
    completed: 0,
    failed: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 0, turns: 0 },
  };
  totals = addSubagentUsage(totals, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, contextTokens: 15 }, "completed");
  totals = addSubagentUsage(totals, { input: 20, output: 7, cacheRead: 0, cacheWrite: 0, totalTokens: 27 }, "failed");
  assert.equal(totals.runs, 2);
  assert.equal(totals.completed, 1);
  assert.equal(totals.failed, 1);
  assert.equal(totals.usage.turns, 2);
  assert.equal(totals.usage.input, 30);
  assert.equal(totals.usage.totalTokens, 42);
});
