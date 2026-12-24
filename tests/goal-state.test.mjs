import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceGoalRound,
  blockGoal,
  canContinueGoal,
  completeGoal,
  createGoal,
  formatGoalStatus,
  goalFooterText,
  parseGoalCommand,
  pauseGoal,
  recordGoalActivity,
  recordGoalUsage,
  resumeGoal,
} from "../extensions/pi-harness/src/goal-state.ts";

test("parseGoalCommand handles create and control words", () => {
  assert.deepEqual(parseGoalCommand(""), { action: "show" });
  assert.deepEqual(parseGoalCommand("pause"), { action: "pause" });
  assert.deepEqual(parseGoalCommand("resume"), { action: "resume" });
  assert.deepEqual(parseGoalCommand("clear"), { action: "clear" });
  assert.deepEqual(parseGoalCommand('"Ship the release"'), { action: "create", objective: "Ship the release" });
  assert.deepEqual(parseGoalCommand("Ship the release"), { action: "create", objective: "Ship the release" });
});

test("goal lifecycle: create, pause, resume, complete", () => {
  let goal = createGoal("Ship it", 1000);
  assert.equal(goal.status, "active");
  assert.equal(goal.rounds, 0);
  assert.equal(canContinueGoal(goal), true);
  goal = pauseGoal(goal, "user", 1001);
  assert.equal(goal.status, "paused");
  assert.equal(canContinueGoal(goal), false);
  goal = advanceGoalRound(goal, 1002);
  assert.equal(goal.rounds, 1);
  goal = resumeGoal(goal, 1003);
  assert.equal(goal.status, "active");
  assert.equal(goal.rounds, 1);
  goal = completeGoal(goal, "verified", 1003);
  assert.equal(goal.status, "complete");
  assert.equal(formatGoalStatus(goal).includes("Goal complete"), true);
  assert.equal(goalFooterText(goal), "goal complete");
});

test("goal token accounting excludes cache reads and never limits", () => {
  let goal = createGoal("Tracked", 1000);
  goal = recordGoalUsage(goal, { input: 40, output: 20, cacheRead: 1000, cacheWrite: 10 }, 2, 1001);
  assert.equal(goal.tokensUsed, 70);
  assert.equal(goal.status, "active");
  goal = recordGoalUsage(goal, { input: 20, output: 20, cacheRead: 0, cacheWrite: 0 }, 1, 1002);
  assert.equal(goal.tokensUsed, 110);
  assert.equal(goal.status, "active");
  assert.equal(canContinueGoal(goal), true);
});

test("stall detection pauses after consecutive rounds without tool activity", () => {
  let goal = createGoal("Stalling", 1000);
  goal = recordGoalActivity(goal, false, undefined, 3, 1001);
  assert.equal(goal.stalls, 1);
  assert.equal(goal.status, "active");
  goal = recordGoalActivity(goal, false, undefined, 3, 1002);
  assert.equal(goal.stalls, 2);
  goal = recordGoalActivity(goal, false, undefined, 3, 1003);
  assert.equal(goal.status, "paused");
  assert.match(goal.reason, /Not making progress/);
  const active = createGoal("Progress", 2000);
  const progressed = recordGoalActivity(active, true, undefined, 3, 2001);
  assert.equal(progressed.stalls, 0);
  assert.equal(progressed.status, "active");
});

test("blocking pauses the goal", () => {
  let goal = createGoal("Blocked", 1000);
  goal = advanceGoalRound(goal, 1001);
  const blocked = blockGoal(goal, "Need credentials", 1003);
  assert.equal(blocked.status, "paused");
  assert.equal(blocked.reason, "Need credentials");
});

test("rounds keep counting with no cap", () => {
  let goal = createGoal("Unlimited", 1000);
  assert.equal(canContinueGoal(goal), true);
  for (let i = 0; i < 100; i++) goal = advanceGoalRound(goal, 1001 + i);
  assert.equal(goal.rounds, 100);
  assert.equal(canContinueGoal(goal), true);
  assert.match(goalFooterText(goal), /rounds/);
  assert.match(goalFooterText(goal), /100 rounds/);
});
