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
  setGoalBudget,
} from "../extensions/pi-harness/src/goal-state.ts";

test("parseGoalCommand handles create and control words", () => {
  assert.deepEqual(parseGoalCommand(""), { action: "show" });
  assert.deepEqual(parseGoalCommand("pause"), { action: "pause" });
  assert.deepEqual(parseGoalCommand("resume"), { action: "resume" });
  assert.deepEqual(parseGoalCommand("clear"), { action: "clear" });
  assert.deepEqual(parseGoalCommand("budget 5000"), { action: "budget", budget: 5000 });
  assert.deepEqual(parseGoalCommand("budget off"), { action: "budget", budget: undefined });
  assert.deepEqual(parseGoalCommand('"Ship the release"'), { action: "create", objective: "Ship the release" });
  assert.deepEqual(parseGoalCommand("Ship the release"), { action: "create", objective: "Ship the release" });
  assert.ok(Number.isNaN(parseGoalCommand("budget nope").budget));
});

test("goal lifecycle: create, pause, resume, complete", () => {
  let goal = createGoal("Ship it", 1000, { maxRounds: 5 });
  assert.equal(goal.status, "active");
  assert.equal(goal.rounds, 0);
  assert.equal(canContinueGoal(goal), true);
  goal = pauseGoal(goal, "user", 1001);
  assert.equal(goal.status, "paused");
  assert.equal(canContinueGoal(goal), false);
  goal = resumeGoal(goal, 1002);
  assert.equal(goal.status, "active");
  assert.equal(goal.rounds, 1);
  goal = completeGoal(goal, "verified", 1003);
  assert.equal(goal.status, "complete");
  assert.equal(formatGoalStatus(goal).includes("Goal complete"), true);
  assert.equal(goalFooterText(goal), "goal complete");
});

test("goal budget accounting excludes cache reads and pauses at budget", () => {
  let goal = createGoal("Budgeted", 1000, { tokenBudget: 100 });
  goal = recordGoalUsage(goal, { input: 40, output: 20, cacheRead: 1000, cacheWrite: 10 }, 2, 1001);
  assert.equal(goal.tokensUsed, 70);
  assert.equal(goal.status, "active");
  goal = recordGoalUsage(goal, { input: 20, output: 20, cacheRead: 0, cacheWrite: 0 }, 1, 1002);
  assert.equal(goal.tokensUsed, 110);
  assert.equal(goal.status, "budget-limited");
  assert.equal(canContinueGoal(goal), false);
  const resumed = resumeGoal(goal, 1003);
  assert.equal(resumed.status, "budget-limited");
  const raised = setGoalBudget(goal, 200, 1004);
  assert.equal(raised.status, "active");
  assert.equal(canContinueGoal(raised), true);
});

test("stall detection pauses after consecutive rounds without tool activity", () => {
  let goal = createGoal("Stalling", 1000, { maxRounds: 10 });
  goal = recordGoalActivity(goal, false, undefined, 3, 1001);
  assert.equal(goal.stalls, 1);
  assert.equal(goal.status, "active");
  goal = recordGoalActivity(goal, false, undefined, 3, 1002);
  assert.equal(goal.stalls, 2);
  goal = recordGoalActivity(goal, false, undefined, 3, 1003);
  assert.equal(goal.status, "paused");
  assert.match(goal.reason, /Not making progress/);
  const active = createGoal("Progress", 2000, { maxRounds: 10 });
  const progressed = recordGoalActivity(active, true, undefined, 3, 2001);
  assert.equal(progressed.stalls, 0);
  assert.equal(progressed.status, "active");
});

test("round cap and blocking", () => {
  let goal = createGoal("Rounds", 1000, { maxRounds: 2 });
  goal = advanceGoalRound(goal, 1001);
  goal = advanceGoalRound(goal, 1002);
  assert.equal(canContinueGoal(goal), false);
  const blocked = blockGoal(goal, "Need credentials", 1003);
  assert.equal(blocked.status, "paused");
  assert.equal(blocked.reason, "Need credentials");
});
