import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractSteps,
  computeStaticSignals,
  targetOf,
  parseVerdict,
  isActionableVerdict,
} from "../extensions/pi-harness/src/loop-guard-core.ts";

test("missing tool results do not collide in duplicateResultRatio", () => {
  const messages = [
    { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }] },
    { role: "assistant", content: [{ type: "toolCall", id: "c2", name: "read", arguments: { path: "b.ts" } }] },
  ];
  const steps = extractSteps(messages, 20);
  const signals = computeStaticSignals(steps);
  assert.equal(signals.duplicateResultRatio, 0);
});

test("targetOf distinguishes read chunks by offset and limit", () => {
  assert.notEqual(
    targetOf("read", { path: "big.ts", offset: 0, limit: 100 }),
    targetOf("read", { path: "big.ts", offset: 100, limit: 100 }),
  );
  assert.equal(targetOf("read", { path: "big.ts" }), targetOf("read", { path: "big.ts" }));
});

test("parseVerdict skips prose braces and finds the real verdict", () => {
  const text = 'note {x} then {"status":"looping","confidence":0.8,"topic":"a","summary":"b","reason":"c"}';
  const verdict = parseVerdict(text);
  assert.ok(verdict);
  assert.equal(verdict.status, "looping");
});

test("isActionableVerdict gates low-confidence non-progressing verdicts", () => {
  assert.equal(isActionableVerdict({ status: "progressing", confidence: 0.1 }), true);
  assert.equal(isActionableVerdict({ status: "looping", confidence: 0.1 }), false);
  assert.equal(isActionableVerdict({ status: "looping", confidence: 0.8 }), true);
  assert.equal(isActionableVerdict({ status: "stuck", confidence: 0.5 }), true);
});
