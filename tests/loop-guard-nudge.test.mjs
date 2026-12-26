import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNudgeMessage } from "../extensions/pi-harness/src/loop-guard-core.ts";
import { buildThinkingNudge } from "../extensions/pi-harness/src/thinking-loop-core.ts";

const verdict = {
  status: "looping",
  confidence: 0.9,
  topic: "how Pi handles ctrl+v",
  summary: "Read Pi and OpenCode keybinding code repeatedly; no edits.",
  reason: "same files",
  suggestedNudge: "Add instrumentation.",
};

test("buildNudgeMessage wraps untrusted text and drops suggestedNudge", () => {
  const text = buildNudgeMessage(verdict, "Fix image paste", 2);
  assert.match(text, /<untrusted_summary>/);
  assert.match(text, /<untrusted_topic>/);
  assert.match(text, /<untrusted_objective>/);
  assert.ok(!text.includes("Add instrumentation."));
});

test("buildNudgeMessage uses different wording for stuck", () => {
  const stuck = buildNudgeMessage({ ...verdict, status: "stuck" }, "Fix image paste", 1);
  const looping = buildNudgeMessage(verdict, "Fix image paste", 1);
  assert.notEqual(stuck.split("\n")[0], looping.split("\n")[0]);
  assert.match(stuck, /stuck/i);
});

test("buildThinkingNudge wraps untrusted phrase and objective", () => {
  const stats = {
    wordCount: 400,
    rep4: 0.43,
    rep6: 0.31,
    mattr50: 0.58,
    loopLikelihood: 0.9,
    topPhrase: "let me check the",
    topPhraseCount: 5,
  };
  const text = buildThinkingNudge(stats, "Complete the port");
  assert.match(text, /<untrusted_phrase>/);
  assert.match(text, /<untrusted_objective>/);
});
