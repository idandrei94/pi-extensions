import { test } from "node:test";
import assert from "node:assert/strict";
import { extractGoalObjective, sameMessage } from "../extensions/pi-harness/src/compaction-utils.ts";

test("extractGoalObjective clears the objective after /goal clear", () => {
  const entries = [
    { type: "custom", customType: "goal-state", data: { goal: { objective: "Ship it", status: "active" } } },
    { type: "custom", customType: "goal-state", data: { goal: null } },
  ];
  assert.equal(extractGoalObjective(entries), undefined);
});

test("extractGoalObjective keeps an active objective", () => {
  const entries = [
    { type: "custom", customType: "goal-state", data: { goal: { objective: "Ship it", status: "active" } } },
  ];
  assert.equal(extractGoalObjective(entries), "Ship it");
});

test("extractGoalObjective clears on complete", () => {
  const entries = [
    { type: "custom", customType: "goal-state", data: { goal: { objective: "Ship it", status: "active" } } },
    { type: "custom", customType: "goal-state", data: { goal: { objective: "Ship it", status: "complete" } } },
  ];
  assert.equal(extractGoalObjective(entries), undefined);
});

test("sameMessage compares full content, not just the first 200 chars", () => {
  const prefix = "x".repeat(200);
  const a = { role: "user", content: `${prefix}AAA` };
  const b = { role: "user", content: `${prefix}BBB` };
  assert.equal(sameMessage(a, b), false);
  assert.equal(sameMessage(a, { role: "user", content: `${prefix}AAA` }), true);
});
