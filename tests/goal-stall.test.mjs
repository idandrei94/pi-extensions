import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeGoalState,
  recordGoalActivity,
  createGoal,
} from "../extensions/pi-harness/src/goal-state.ts";

test("normalizeGoalState repairs missing numeric fields", () => {
  const legacy = { id: "g", objective: "x", status: "active", createdAt: 1, updatedAt: 1 };
  const fixed = normalizeGoalState(legacy);
  assert.equal(fixed.rounds, 0);
  assert.equal(fixed.stalls, 0);
  assert.equal(fixed.tokensUsed, 0);
  assert.equal(fixed.timeUsedSeconds, 0);
  const active = recordGoalActivity(fixed, false, undefined, 3, 2);
  assert.equal(active.stalls, 1);
});

test("normalizeGoalState treats legacy dropped as paused", () => {
  const legacy = { id: "g", objective: "x", status: "dropped", rounds: 0, stalls: 0, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 };
  assert.equal(normalizeGoalState(legacy).status, "paused");
});

test("recordGoalActivity pauses on a repeated stall reason even with tool activity", () => {
  let goal = createGoal("x", 1000);
  goal = recordGoalActivity(goal, true, "same error", 3, 1001);
  assert.equal(goal.stalls, 0);
  goal = recordGoalActivity(goal, true, "same error", 3, 1002);
  assert.equal(goal.stalls, 1);
  goal = recordGoalActivity(goal, true, "same error", 3, 1003);
  assert.equal(goal.stalls, 2);
  goal = recordGoalActivity(goal, true, "same error", 3, 1004);
  assert.equal(goal.status, "paused");
});
