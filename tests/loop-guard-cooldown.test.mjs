import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createLoopGuardState,
  markReviewAttempt,
  shouldRunReview,
} from "../extensions/pi-harness/src/loop-guard-core.ts";

const config = {
  enabled: true,
  windowSteps: 20,
  minSteps: 1,
  staticThreshold: 0.5,
  backstopRounds: 3,
  cooldownSteps: 10,
};

test("markReviewAttempt sets the cooldown even when the review fails", () => {
  let state = createLoopGuardState();
  const signals = { stepCount: 5, suspicion: 0.9 };
  assert.equal(shouldRunReview(state, signals, config, 1, 5).run, true);
  state = markReviewAttempt(state, 5, 1, "suspicion");
  assert.equal(shouldRunReview(state, signals, config, 1, 6).run, false);
  assert.equal(shouldRunReview(state, signals, config, 1, 14).run, false);
  assert.equal(shouldRunReview(state, signals, config, 1, 15).run, true);
});

test("markReviewAttempt records the backstop round only for backstop reviews", () => {
  let state = createLoopGuardState();
  state = markReviewAttempt(state, 5, 3, "backstop");
  assert.equal(state.lastBackstopRound, 3);
  state = markReviewAttempt(state, 15, 4, "suspicion");
  assert.equal(state.lastBackstopRound, 3);
});
