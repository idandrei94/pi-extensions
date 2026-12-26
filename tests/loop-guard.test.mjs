import test from "node:test";
import assert from "node:assert/strict";
import {
  applyVerdict,
  buildNudgeMessage,
  buildReviewPrompt,
  computeStaticSignals,
  createLoopGuardState,
  extractSteps,
  parseVerdict,
  shouldRunReview,
} from "../extensions/pi-harness/src/loop-guard-core.ts";

const CONFIG = {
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
        "Hmm, so the keybinding matching should work. Let me check how the terminal handles bracketed paste.",
        [{ id, name: "bash", arguments: { command: `cd D:/projects/ai/omp/pi && sed -n '${100 + i},${120 + i}p' packages/tui/src/keys.ts` } }],
      ),
    );
    messages.push(toolResultMessage(id, "bash", "export function matchesKey(data: string, keyId: KeyId): boolean { ... }"));
  }
  return messages;
}

function progressMessages(count) {
  const messages = [];
  for (let i = 0; i < count; i++) {
    const id = `call-${i}`;
    const isEdit = i % 2 === 0;
    messages.push(
      assistantMessage(
        `Applying fix ${i}.`,
        `Different step ${i}: implement the change and verify it.`,
        [
          isEdit
            ? { id, name: "edit", arguments: { path: `src/file-${i}.ts` } }
            : { id, name: "bash", arguments: { command: `node --test tests/file-${i}.test.mjs` } },
        ],
      ),
    );
    messages.push(toolResultMessage(id, isEdit ? "edit" : "bash", isEdit ? "Successfully replaced" : "pass 12 fail 0"));
  }
  return messages;
}

test("extractSteps pairs tool results and classifies tools", () => {
  const messages = [
    assistantMessage("check", "think", [{ id: "c1", name: "bash", arguments: { command: "grep -n foo packages/tui/src/keys.ts" } }]),
    toolResultMessage("c1", "bash", "some output"),
    assistantMessage("fix", "think", [{ id: "c2", name: "edit", arguments: { path: "src/a.ts" } }]),
    toolResultMessage("c2", "edit", "ok"),
  ];
  const steps = extractSteps(messages, 20);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].tools[0].kind, "read");
  assert.equal(steps[0].tools[0].target, "packages/tui/src/keys.ts");
  assert.equal(steps[0].tools[0].resultSnippet, "some output");
  assert.equal(steps[1].tools[0].kind, "edit");
  assert.equal(steps[1].tools[0].target, "src/a.ts");
});

test("a repeated read-only loop scores higher than a progressing sequence", () => {
  const loopSignals = computeStaticSignals(extractSteps(loopMessages(12), 20));
  const progressSignals = computeStaticSignals(extractSteps(progressMessages(12), 20));
  assert.ok(loopSignals.suspicion >= CONFIG.staticThreshold, `loop suspicion ${loopSignals.suspicion}`);
  assert.ok(progressSignals.suspicion < CONFIG.staticThreshold, `progress suspicion ${progressSignals.suspicion}`);
  assert.ok(loopSignals.suspicion > progressSignals.suspicion);
  assert.equal(loopSignals.hasProgress, false);
  assert.equal(progressSignals.hasProgress, true);
});

test("shouldRunReview respects minSteps, cooldown, threshold, and backstop", () => {
  const state = createLoopGuardState();
  const signals = computeStaticSignals(extractSteps(loopMessages(12), 20));

  assert.equal(shouldRunReview(state, { ...signals, stepCount: 2 }, CONFIG, 1, 2).run, false);

  const first = shouldRunReview(state, signals, CONFIG, 1, 12);
  assert.deepEqual(first, { run: true, reason: "suspicion" });

  const cooling = { ...state, lastReviewStep: 12 };
  assert.equal(shouldRunReview(cooling, signals, CONFIG, 1, 15).run, false);

  const low = { ...signals, suspicion: 0.1 };
  assert.equal(shouldRunReview(state, low, CONFIG, 1, 12).run, false);
  assert.deepEqual(shouldRunReview(state, low, CONFIG, 3, 12), { run: true, reason: "backstop" });
  assert.equal(shouldRunReview({ ...state, lastBackstopRound: 3 }, low, CONFIG, 3, 12).run, false);
});

test("parseVerdict accepts a valid JSON verdict and rejects junk", () => {
  const verdict = parseVerdict(
    'Here is the result: {"status":"looping","confidence":0.8,"topic":"ctrl+v paste","summary":"Read the same files 12 times.","reason":"no new evidence","suggested_nudge":"Try instrumentation."}',
  );
  assert.equal(verdict.status, "looping");
  assert.equal(verdict.confidence, 0.8);
  assert.equal(verdict.topic, "ctrl+v paste");
  assert.equal(verdict.suggestedNudge, "Try instrumentation.");
  assert.equal(parseVerdict("not json"), null);
  assert.equal(parseVerdict('{"status":"unknown"}'), null);
});

test("buildNudgeMessage includes the summary, topic, objective, and nudge count", () => {
  const verdict = {
    status: "looping",
    confidence: 0.9,
    topic: "how Pi handles ctrl+v",
    summary: "Read Pi and OpenCode keybinding code repeatedly; no edits.",
    reason: "same files",
    suggestedNudge: "Add instrumentation.",
  };
  const text = buildNudgeMessage(verdict, "Fix image paste", 2);
  assert.match(text, /getting stuck in a thinking loop/);
  assert.match(text, /<untrusted_summary>\nRead Pi and OpenCode keybinding code repeatedly/);
  assert.match(text, /<untrusted_topic>\nhow Pi handles ctrl\+v/);
  assert.match(text, /<untrusted_objective>\nFix image paste/);
  assert.match(text, /Nudge #2/);
  assert.ok(!text.includes("Add instrumentation."));
});

test("applyVerdict counts nudges and resets on progress", () => {
  let state = createLoopGuardState();
  const looping = { status: "looping", confidence: 0.8, topic: "t", summary: "s", reason: "r" };
  state = applyVerdict(state, looping, 1, 10);
  assert.equal(state.warnings, 1);
  assert.equal(state.lastNudgeRound, 1);
  state = applyVerdict(state, looping, 2, 20);
  assert.equal(state.warnings, 2);
  state = applyVerdict(state, { ...looping, status: "progressing" }, 3, 30);
  assert.equal(state.warnings, 0);
});

test("buildReviewPrompt includes the objective, signals, and steps", () => {
  const steps = extractSteps(loopMessages(6), 20);
  const signals = computeStaticSignals(steps);
  const { systemPrompt, userPrompt } = buildReviewPrompt("Fix image paste", steps, signals);
  assert.match(systemPrompt, /Return ONLY a JSON object/);
  assert.match(userPrompt, /Goal objective:\nFix image paste/);
  assert.match(userPrompt, /Static signals:/);
  assert.match(userPrompt, /Last 6 steps:/);
  assert.match(userPrompt, /Step 1:/);
});
