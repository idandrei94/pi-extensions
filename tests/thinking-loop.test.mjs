import test from "node:test";
import assert from "node:assert/strict";
import {
  appendThinking,
  buildThinkingNudge,
  computeSampleStats,
  createThinkingLoopState,
  movingAverageTypeTokenRatio,
  ngramRepeatRate,
  tokenizeWords,
  topRepeatedNgram,
} from "../extensions/pi-harness/src/thinking-loop-core.ts";

const CONFIG = {
  enabled: true,
  sampleEveryChars: 800,
  windowWords: 400,
  ngramSize: 4,
  threshold: 0.5,
  sustainedSamples: 3,
  cooldownSamples: 20,
};

const LOOP_THINKING = `The instructions screen renders \`!\` correctly (e.g., "Ancient Empires II is a thrilling strategy game..."). So the \`!\` glyph works.

Wait, the skirmish objective text showed "castles?" — let me look again. The text was "Defeat the enemy commander and occupy all enemy castles?" — hmm, maybe it's actually "castles!" but the \`!\` looks like \`?\` in the screenshot due to the small size.

Actually, the SDL_RenderDebugText font renders \`!\` as a vertical line with a dot, which might look like \`?\` at small size. Let me not worry about it.

Actually, let me check the SDL3 debug font. The SDL3 debug font is a 8x8 font. Let me check if \`!\` is included.

Hmm, let me not go down this rabbit hole. The \`!\` renders fine in the instructions screen.

Wait, the instructions screen shows "!" correctly. So the \`!\` glyph works.

Let me check the skirmish objective text again. The text is "Defeat the enemy commander and occupy all enemy castles!" — the screenshot shows "castles?" — hmm, maybe it's the \`!\` rendered as \`?\`.

Actually, let me look at the screenshot more carefully. The text is "Defeat the enemy commander and occupy all enemy castles?" — the last character looks like \`?\`.

Hmm, let me check the SDL3 debug font. The SDL3 debug font is a 8x8 font. Let me check if \`!\` is included.

Actually, let me check the SDL3 source in the docker image. Let me search for the debug font.

Let me run a command to find the SDL3 source.

Actually, let me check the SDL3 debug font. The SDL3 debug font is in \`src/render/SDL_render.c\`. Let me search for it in the docker image.

Let me run a command.

Hmm, let me check the SDL3 source in the docker image.

Let me run a command to find the SDL3 source.

Actually, let me check the SDL3 debug font. The SDL3 debug font is a 8x8 font that includes ASCII 32-126. Let me check if \`!\` is included.

Let me check the SDL3 source in the docker image.

Let me run a command.

Actually, let me just check the SDL3 debug font by rendering a test string. Let me create a small test.

Hmm, this is a tangent. Let me not worry about it.

Let me update the ticket status and docs, and commit.

Actually, wait. Let me check the \`!\` rendering in the skirmish objective. The text is "Defeat the enemy commander and occupy all enemy castles!" — the screenshot shows "castles?" — hmm.

Let me check the SDL3 debug font. The SDL3 debug font is a 8x8 font. Let me check if \`!\` is included.

Let me check the SDL3 source in the docker image.

Let me run a command to find the SDL3 source.

Actually, let me check the SDL3 debug font. The SDL3 debug font is in \`src/render/SDL_render.c\`. Let me search for it in the docker image.

Let me run a command.

OK, let me stop looping. Let me just check the SDL3 debug font by rendering a test string.

Actually, let me check the port's instructions screen for \`!\` — it renders correctly. So the \`!\` glyph works.

Let me check the skirmish objective text again. The text is "Defeat the enemy commander and occupy all enemy castles!" — the screenshot shows "castles?" — hmm, maybe it's the \`!\` rendered as \`?\`.

Wait, let me look at the screenshot more carefully. The text is "Defeat the enemy commander and occupy all enemy castles?" — the last character looks like \`?\`.

Hmm, let me check the SDL3 debug font. The SDL3 debug font is a 8x8 font. Let me check if \`!\` is included.

Actually, let me check the SDL3 debug font. The SDL3 debug font is in \`src/render/SDL_render.c\`. Let me search for it in the docker image.

Let me run a command.

OK, let me stop looping. Let me just check the SDL3 debug font by rendering a test string.

Actually, let me check the port's instructions screen for \`!\` — it renders correctly. So the \`!\` glyph works.

Let me check the skirmish objective text again. The text is "Defeat the enemy commander and occupy all enemy castles!" — the screenshot shows "castles?" — hmm, maybe it's the \`!\` rendered as \`?\`.

Wait, let me look at the screenshot more carefully. The text is "Defeat the enemy commander and `;

test("tokenizeWords splits on punctuation, lowercases, and keeps unicode letters", () => {
  assert.deepEqual(tokenizeWords("Let me check the SDL3 debug font!"), [
    "let",
    "me",
    "check",
    "the",
    "sdl3",
    "debug",
    "font",
  ]);
  assert.deepEqual(tokenizeWords("café — naïve"), ["café", "naïve"]);
});

test("ngramRepeatRate is high for repeated phrases and low for varied text", () => {
  const repeated = tokenizeWords("let me check the sdl3 debug font ".repeat(6));
  const varied = tokenizeWords(
    "the map overview renders correctly and the objective panel shows the mission text with a title and body",
  );
  assert.ok(ngramRepeatRate(repeated, 4) > 0.5);
  assert.ok(ngramRepeatRate(varied, 4) < 0.1);
});

test("movingAverageTypeTokenRatio drops for repetitive vocabulary", () => {
  const repeated = tokenizeWords(Array.from({ length: 100 }, () => "check the font").join(" "));
  const varied = tokenizeWords(Array.from({ length: 100 }, (_, i) => `word${i}`).join(" "));
  assert.ok(movingAverageTypeTokenRatio(repeated, 50) < movingAverageTypeTokenRatio(varied, 50));
});

test("topRepeatedNgram finds the most repeated phrase", () => {
  const words = tokenizeWords("let me check the sdl3 debug font ".repeat(3));
  const top = topRepeatedNgram(words, 4);
  assert.equal(top.phrase, "let me check the");
  assert.equal(top.count, 3);
});

test("computeSampleStats scores the real loop thinking as looping", () => {
  const stats = computeSampleStats(tokenizeWords(LOOP_THINKING), CONFIG);
  assert.ok(stats.rep4 > 0.3, `rep4 ${stats.rep4}`);
  assert.ok(stats.loopLikelihood >= CONFIG.threshold, `likelihood ${stats.loopLikelihood}`);
  assert.ok(stats.topPhrase.length > 0);
});

test("computeSampleStats scores varied thinking as not looping", () => {
  const varied = Array.from({ length: 300 }, (_, i) => `token${i}`).join(" ");
  const stats = computeSampleStats(tokenizeWords(varied), CONFIG);
  assert.ok(stats.rep4 < 0.05, `rep4 ${stats.rep4}`);
  assert.ok(stats.loopLikelihood < CONFIG.threshold, `likelihood ${stats.loopLikelihood}`);
});

test("appendThinking samples only after enough characters accumulate", () => {
  const state = createThinkingLoopState();
  const first = appendThinking(state, "short", CONFIG);
  assert.equal(first.sample, undefined);
  assert.equal(first.fire, false);
  const second = appendThinking(first.state, "x".repeat(900), CONFIG);
  assert.ok(second.sample);
  assert.equal(second.state.samples, 1);
});

test("appendThinking fires after sustained over-threshold samples", () => {
  let state = createThinkingLoopState();
  let fired = 0;
  for (let i = 0; i < 10; i++) {
    const result = appendThinking(state, LOOP_THINKING.slice(0, 900), CONFIG);
    state = result.state;
    if (result.fire) fired++;
  }
  assert.ok(fired >= 1, `fired ${fired}`);
});

test("appendThinking does not fire on varied thinking", () => {
  let state = createThinkingLoopState();
  let fired = 0;
  for (let i = 0; i < 10; i++) {
    const chunk = `${Array.from({ length: 150 }, (_, j) => `w${i}_${j}`).join(" ")} `;
    const result = appendThinking(state, chunk, CONFIG);
    state = result.state;
    if (result.fire) fired++;
  }
  assert.equal(fired, 0);
});

test("appendThinking respects the cooldown between nudges", () => {
  let state = createThinkingLoopState();
  let fired = 0;
  for (let i = 0; i < 20; i++) {
    const result = appendThinking(state, LOOP_THINKING.slice(0, 900), CONFIG);
    state = result.state;
    if (result.fire) fired++;
  }
  assert.equal(fired, 1);
});

test("appendThinking does nothing when disabled", () => {
  const state = createThinkingLoopState();
  const result = appendThinking(state, LOOP_THINKING.repeat(4), { ...CONFIG, enabled: false });
  assert.equal(result.sample, undefined);
  assert.equal(result.fire, false);
  assert.equal(result.state.words.length, 0);
});

test("buildThinkingNudge includes the repeated phrase, score, and objective", () => {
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
  assert.match(text, /repeating yourself in your thinking/);
  assert.match(text, /<untrusted_phrase>\nlet me check the/);
  assert.match(text, /5x/);
  assert.match(text, /Repetition score: 0\.90/);
  assert.match(text, /<untrusted_objective>\nComplete the port/);
  assert.match(text, /action "blocked"/);
});
