// Edge-case tests derived from docs and existing test shapes only.
// Expected behaviour comes from docs/PLAN.md, docs/DECISIONS.md,
// docs/FINDINGS.md, and README.md.

import test from "node:test";
import assert from "node:assert/strict";
import {
  canContinueGoal,
  completeGoal,
  createGoal,
  formatGoalStatus,
  parseGoalCommand,
  recordGoalUsage,
  resumeGoal,
  blockGoal,
} from "../extensions/pi-harness/src/goal-state.ts";

import {
  applyVerdict,
  buildReviewPrompt,
  classifyTool,
  computeStaticSignals,
  createLoopGuardState,
  extractSteps,
  parseVerdict,
  shouldRunReview,
} from "../extensions/pi-harness/src/loop-guard-core.ts";

import {
  appendThinking,
  computeSampleStats,
  createThinkingLoopState,
  ngramRepeatRate,
  tokenizeWords,
  topRepeatedNgram,
} from "../extensions/pi-harness/src/thinking-loop-core.ts";

import {
  aggregateUsage,
  cacheHitPercent,
  computeSpeeds,
  formatPercent,
} from "../extensions/pi-harness/src/metrics-calc.ts";

const LOOP_CONFIG = {
  enabled: true,
  windowSteps: 20,
  minSteps: 5,
  staticThreshold: 0.5,
  backstopRounds: 3,
  cooldownSteps: 10,
  llmModel: "tirith/deepseek-v4.1-flash-400k",
  llmMaxTokens: 600,
  llmTimeoutMs: 20000,
};

const THINK_CONFIG = {
  enabled: true,
  sampleEveryChars: 800,
  windowWords: 400,
  ngramSize: 4,
  threshold: 0.5,
  sustainedSamples: 3,
  cooldownSamples: 20,
};

const LOOP_TEXT = "let me check the sdl3 debug font ".repeat(40);

function assistantMessage(text, thinking, calls) {
  return {
    role: "assistant",
    content: [
      { type: "thinking", thinking },
      { type: "text", text },
      ...calls.map((call) => ({ type: "toolCall", id: call.id, name: call.name, arguments: call.arguments })),
    ],
  };
}

function toolResultMessage(id, name, text, isError = false) {
  return { role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError };
}

function loopMessages(count) {
  const messages = [];
  for (let i = 0; i < count; i++) {
    const id = `call-${i}`;
    messages.push(
      assistantMessage(
        "Let me check how Pi handles ctrl+v.",
        "Hmm, so the keybinding matching should work.",
        [{ id, name: "bash", arguments: { command: `cd D:/projects/ai/omp/pi && sed -n '${100 + i},${120 + i}p' packages/tui/src/keys.ts` } }],
      ),
    );
    messages.push(toolResultMessage(id, "bash", "export function matchesKey(data: string, keyId: KeyId): boolean { ... }"));
  }
  return messages;
}

// ---------------------------------------------------------------------------
// goal-state
// ---------------------------------------------------------------------------

test("E01 parseGoalCommand trims the objective and keeps CJK text", () => {
  assert.deepEqual(parseGoalCommand("  修复 bug  "), { action: "create", objective: "修复 bug" });
});

// TODO(ticket 12): quoted control word should be an objective.
test.skip("E02 parseGoalCommand treats a quoted control word as an objective", () => {
  assert.deepEqual(parseGoalCommand('"pause"'), { action: "create", objective: "pause" });
});

test("E03 completeGoal rejects whitespace-only evidence", () => {
  const goal = createGoal("Ship it", 1000);
  assert.notEqual(completeGoal(goal, "   ", 1001).status, "complete");
});

// TODO(ticket 35): NaN usage fields propagate into tokensUsed.
test.skip("E04 recordGoalUsage keeps tokensUsed finite and non-negative for bad numbers", () => {
  const goal = createGoal("Tracked", 1000);
  const negative = recordGoalUsage(goal, { input: -10, output: 5, cacheRead: 0, cacheWrite: 0 }, 1, 1001);
  assert.ok(Number.isFinite(negative.tokensUsed));
  assert.ok(negative.tokensUsed >= 0, `tokensUsed ${negative.tokensUsed}`);
  const nan = recordGoalUsage(goal, { input: NaN, output: NaN, cacheRead: NaN, cacheWrite: NaN }, 1, 1002);
  assert.ok(Number.isFinite(nan.tokensUsed), `tokensUsed ${nan.tokensUsed}`);
});

test("E05 resumeGoal on an active goal is idempotent and complete goals cannot continue", () => {
  let goal = createGoal("Ship it", 1000);
  goal = recordGoalUsage(goal, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, 2, 1001);
  const resumed = resumeGoal(goal, 1002);
  assert.equal(resumed.status, "active");
  assert.equal(resumed.tokensUsed, 15);
  const done = completeGoal(goal, "verified", 1003);
  assert.equal(done.status, "complete");
  assert.equal(canContinueGoal(done), false);
});

test("E06 formatGoalStatus reports the pause reason", () => {
  let goal = createGoal("Blocked", 1000);
  goal = blockGoal(goal, "Need credentials", 1001);
  const status = formatGoalStatus(goal);
  assert.match(status, /paused/i);
  assert.match(status, /Need credentials/);
});

// ---------------------------------------------------------------------------
// loop-guard-core
// ---------------------------------------------------------------------------

test("E07 parseVerdict accepts stuck and needs_user statuses", () => {
  const stuck = parseVerdict('{"status":"stuck","confidence":0.7,"topic":"a","summary":"b","reason":"c"}');
  assert.ok(stuck);
  assert.equal(stuck.status, "stuck");
  const needsUser = parseVerdict('{"status":"needs_user","confidence":0.6,"topic":"a","summary":"b","reason":"c"}');
  assert.ok(needsUser);
  assert.equal(needsUser.status, "needs_user");
});

test("E08 parseVerdict clamps missing and negative confidence into 0..1", () => {
  const missing = parseVerdict('{"status":"looping"}');
  assert.ok(missing);
  assert.ok(Number.isFinite(missing.confidence));
  assert.ok(missing.confidence >= 0 && missing.confidence <= 1, `confidence ${missing.confidence}`);
  const negative = parseVerdict('{"status":"looping","confidence":-1,"topic":"a","summary":"b","reason":"c"}');
  assert.ok(negative);
  assert.equal(negative.confidence, 0);
});

test("E09 parseVerdict handles braces inside a string field", () => {
  const verdict = parseVerdict(
    '{"status":"looping","confidence":0.8,"topic":"a {b}","summary":"s","reason":"r"}',
  );
  assert.ok(verdict);
  assert.equal(verdict.topic, "a {b}");
});

test("E10 shouldRunReview allows a review at exactly cooldownSteps and with cooldown 0", () => {
  const state = createLoopGuardState();
  const signals = computeStaticSignals(extractSteps(loopMessages(12), 20));
  const cooling = { ...state, lastReviewStep: 12 };
  assert.equal(shouldRunReview(cooling, signals, LOOP_CONFIG, 1, 22).run, true);
  assert.equal(shouldRunReview(cooling, signals, { ...LOOP_CONFIG, cooldownSteps: 0 }, 1, 12).run, true);
});

test("E11 applyVerdict counts stuck as a nudge like looping", () => {
  let state = createLoopGuardState();
  state = applyVerdict(state, { status: "stuck", confidence: 0.8, topic: "t", summary: "s", reason: "r" }, 1, 10);
  assert.equal(state.warnings, 1);
  assert.equal(state.lastNudgeRound, 1);
});

// TODO(ticket 16): windowSteps 0 currently means "no limit".
test.skip("E12 extractSteps with windowSteps 0 returns no steps and classifyTool tolerates empty args", () => {
  assert.deepEqual(extractSteps(loopMessages(5), 0), []);
  assert.doesNotThrow(() => classifyTool("bash", {}));
  assert.equal(typeof classifyTool("bash", {}), "string");
});

test("E13 buildReviewPrompt with zero steps does not throw", () => {
  const signals = computeStaticSignals([]);
  assert.doesNotThrow(() => buildReviewPrompt("Fix image paste", [], signals));
});

// ---------------------------------------------------------------------------
// thinking-loop-core
// ---------------------------------------------------------------------------

test("E14 tokenizeWords keeps CJK words", () => {
  assert.deepEqual(tokenizeWords("修复 bug 修复"), ["修复", "bug", "修复"]);
});

test("E15 ngramRepeatRate with n=0 returns a finite value", () => {
  const rate = ngramRepeatRate(["a", "b", "a", "b"], 0);
  assert.ok(Number.isFinite(rate), `rate ${rate}`);
});

test("E16 topRepeatedNgram with n larger than the word count returns count 0 and empty phrase", () => {
  const top = topRepeatedNgram(["a", "b"], 4);
  assert.equal(top.count, 0);
  assert.equal(top.phrase, "");
});

test("E17 computeSampleStats on identical words stays within 0..1 and above threshold", () => {
  const words = tokenizeWords("check the font ".repeat(60));
  const stats = computeSampleStats(words, THINK_CONFIG);
  assert.ok(stats.loopLikelihood >= 0 && stats.loopLikelihood <= 1, `likelihood ${stats.loopLikelihood}`);
  assert.ok(stats.loopLikelihood >= THINK_CONFIG.threshold, `likelihood ${stats.loopLikelihood}`);
});

test("E18 appendThinking ignores an empty delta and fires each sample with cooldown 0", () => {
  const state = createThinkingLoopState();
  const empty = appendThinking(state, "", THINK_CONFIG);
  assert.equal(empty.sample, undefined);
  assert.equal(empty.fire, false);
  assert.equal(empty.state.words.length, 0);

  const config = { ...THINK_CONFIG, sustainedSamples: 1, cooldownSamples: 0 };
  let s = createThinkingLoopState();
  let fired = 0;
  for (let i = 0; i < 5; i++) {
    const r = appendThinking(s, LOOP_TEXT.slice(0, 900), config);
    s = r.state;
    if (r.fire) fired++;
  }
  assert.equal(fired, 5);
});

// ---------------------------------------------------------------------------
// metrics-calc
// ---------------------------------------------------------------------------

test("E19 computeSpeeds falls back to wall-clock when telemetry tokensPerSecond is 0", () => {
  const r = computeSpeeds({
    usage: { input: 800, output: 100, cacheRead: 0, cacheWrite: 0 },
    telemetry: { tokensPerSecond: 0, seconds: 5, prefillSeconds: 1, timeToFirstToken: 0.5 },
    wallMs: 3000,
    ttftMs: 1000,
  });
  assert.ok(Number.isFinite(r.tgSpeed));
  assert.ok(r.tgSpeed > 0, `tgSpeed ${r.tgSpeed}`);
});

test("E20 aggregateUsage defaults a missing reasoning field and formatPercent drops .0", () => {
  const total = aggregateUsage([{ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }]);
  assert.equal(total.reasoning, 0);
  assert.equal(total.turns, 1);
  assert.equal(formatPercent(0), "0%");
  assert.equal(cacheHitPercent(1000, 0, 0), 100);
});
