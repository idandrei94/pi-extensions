import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendThinking,
  createThinkingLoopState,
} from "../extensions/pi-harness/src/thinking-loop-core.ts";

test("appendThinking does not hang when sampleEveryChars is 0", () => {
  const config = {
    enabled: true,
    sampleEveryChars: 0,
    windowWords: 100,
    ngramSize: 4,
    threshold: 0.5,
    sustainedSamples: 3,
    cooldownSamples: 20,
  };
  const result = appendThinking(createThinkingLoopState(), "hello world", config);
  assert.equal(typeof result.fire, "boolean");
});

test("appendThinking keeps fire when the first of two windows fires", () => {
  const config = {
    enabled: true,
    sampleEveryChars: 10,
    windowWords: 100,
    ngramSize: 2,
    threshold: 0.1,
    sustainedSamples: 1,
    cooldownSamples: 0,
  };
  const delta = "aaaa aaaa " + "b c d e f ";
  const result = appendThinking(createThinkingLoopState(), delta, config);
  assert.equal(result.fire, true);
  assert.ok(result.sample);
  assert.ok(result.sample.loopLikelihood >= 0.1);
});
