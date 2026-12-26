// Regression tests derived from the code-review findings and docs only.
// Each test encodes the EXPECTED behavior from the finding/spec.
// A failing test means the finding is real at this seam.
//
// Integration findings that need the Pi runtime (settings-menu, subagents,
// compaction, metrics, images, goal, loop-guard, btw, fork, question, provider,
// searsearch, config) are listed at the bottom and are not unit-tested here.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import tls from "node:tls";

import {
  advanceGoalRound,
  completeGoal,
  createGoal,
  goalFooterText,
  normalizeGoalState,
  parseGoalCommand,
  recordGoalActivity,
  recordGoalUsage,
  resumeGoal,
} from "../extensions/pi-harness/src/goal-state.ts";

import {
  formatSkillBlock,
  parseFrontmatterName,
  parseSkillReferences,
  resolveGoalSkills,
  stripFrontmatter,
} from "../extensions/pi-harness/src/goal-skills-core.ts";

import {
  buildNeedsUserNudge,
  classifyTool,
  computeStaticSignals,
  createLoopGuardState,
  extractSteps,
  jaccardSimilarity,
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
  deepSeekImageTokens,
  deepSeekRequestImageDimensions,
  imageGridTokens,
} from "../extensions/pi-harness/src/image-grid.ts";
import { isImageLimitError } from "../extensions/pi-harness/src/image-error.ts";

import {
  addPendingImage,
  clearPendingImages,
  detectImageMime,
  extractImagesFromText,
  syncPendingImages,
  tokenFor,
} from "../extensions/pi-harness/src/image-paste-core.ts";

import { expandMarkerAt, findMarkerAt } from "../extensions/pi-harness/src/paste-expand.ts";

import {
  aggregateUsage,
  cacheHitPercent,
  computeSpeeds,
  formatPercent,
  formatTokens,
} from "../extensions/pi-harness/src/metrics-calc.ts";

import { isStrixfoldCatalogModel, rewriteStrixfoldPayload } from "../extensions/pi-harness/src/payload.ts";

import {
  addHistoryEntry,
  extractGoalObjective,
  extractHistoryFromSession,
} from "../extensions/pi-harness/src/prompt-history.ts";

import {
  buildSearchUrl,
  formatSearxngResults,
  resolveCaPath,
  resolveSearxngBaseUrl,
} from "../extensions/pi-harness/src/searsearch-core.ts";

import { Semaphore } from "../extensions/pi-harness/src/semaphore.ts";
import { wrapSubmit } from "../extensions/pi-harness/src/submit-intercept.ts";

import {
  buildBtwContext,
  clampScroll,
  questionPreview,
  renderBtwView,
} from "../extensions/pi-harness/src/btw-core.ts";

import { trustPrivateCa } from "../extensions/pi-harness/src/ca.ts";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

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
const VARIED_TEXT = Array.from({ length: 800 }, (_, i) => `word${i}`).join(" ") + " ";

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

const BTW_THEME = { fg: (_token, text) => text, bold: (text) => text };
const btwTruncate = (text, width) => text.slice(0, width);

// ---------------------------------------------------------------------------
// goal-state.ts
// ---------------------------------------------------------------------------

test("F01 parseGoalCommand treats 'clear the cache' as an objective", () => {
  assert.deepEqual(parseGoalCommand("clear the cache"), { action: "create", objective: "clear the cache" });
});

test("F02 parseGoalCommand trims whitespace around control words", () => {
  assert.deepEqual(parseGoalCommand("  pause  "), { action: "pause" });
  assert.deepEqual(parseGoalCommand("  resume  "), { action: "resume" });
  assert.deepEqual(parseGoalCommand("  clear  "), { action: "clear" });
});

test("F03 parseGoalCommand handles an unclosed quote", () => {
  const cmd = parseGoalCommand('"Ship the release');
  assert.equal(cmd.action, "create");
  assert.ok(typeof cmd.objective === "string" && cmd.objective.includes("Ship the release"));
});

test("F04 resumeGoal resumes a complete goal and resets stalls/reason", () => {
  let goal = createGoal("Ship it", 1000);
  goal = advanceGoalRound(goal, 1001);
  goal = recordGoalUsage(goal, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, 3, 1002);
  goal = completeGoal(goal, "verified", 1003);
  const resumed = resumeGoal(goal, 1004);
  assert.equal(resumed.status, "active");
  assert.equal(resumed.rounds, 1);
  assert.equal(resumed.tokensUsed, 15);
  assert.equal(resumed.stalls, 0);
});

test("F05 completeGoal without evidence does not mark the goal complete", () => {
  const goal = createGoal("Ship it", 1000);
  assert.notEqual(completeGoal(goal, undefined, 1001).status, "complete");
  assert.notEqual(completeGoal(goal, "", 1001).status, "complete");
});

test("F06 recordGoalUsage tolerates missing usage fields", () => {
  const goal = createGoal("Tracked", 1000);
  const next = recordGoalUsage(goal, {}, 1, 1001);
  assert.equal(next.tokensUsed, 0);
  assert.ok(Number.isFinite(next.tokensUsed));
});

test("F07 goalFooterText uses singular round for one round", () => {
  let goal = createGoal("One round", 1000);
  goal = advanceGoalRound(goal, 1001);
  assert.match(goalFooterText(goal), /\b1 round\b/);
});

test("F08 normalizeGoalState migrates legacy budget-limited to paused", () => {
  const legacy = { ...createGoal("Legacy", 1000), status: "budget-limited" };
  assert.equal(normalizeGoalState(legacy).status, "paused");
});

test("F09 recordGoalActivity pauses on the first stall when maxStalls is 1", () => {
  const goal = createGoal("Stalling", 1000);
  assert.equal(recordGoalActivity(goal, false, undefined, 1, 1001).status, "paused");
});

// ---------------------------------------------------------------------------
// goal-skills-core.ts
// ---------------------------------------------------------------------------

test("F10 parseSkillReferences handles empty, punctuation, and newline variants", () => {
  assert.deepEqual(parseSkillReferences("/skill:"), []);
  assert.deepEqual(parseSkillReferences("/skill:tdd?"), ["tdd"]);
  assert.deepEqual(parseSkillReferences("/skill:tdd\nnext"), ["tdd"]);
  assert.deepEqual(parseSkillReferences("/skill:tdd-2"), ["tdd-2"]);
  assert.deepEqual(parseSkillReferences("`/skill:tdd`"), ["tdd"]);
});

test("F11 stripFrontmatter keeps a horizontal rule in the body", () => {
  assert.equal(stripFrontmatter("---\nname: x\n---\nBody\n---\nMore"), "Body\n---\nMore");
});

test("F12 parseFrontmatterName ignores indented nested name keys", () => {
  const content = "---\ndescription: x\n  name: nested\n---\nbody";
  assert.equal(parseFrontmatterName(content, "fallback"), "fallback");
});

test("F13 parseFrontmatterName falls back on an empty name", () => {
  assert.equal(parseFrontmatterName("---\nname:\n---\nbody", "fallback"), "fallback");
});

test("F14 formatSkillBlock escapes quotes in name and location attributes", () => {
  const skill = { name: 'a"b', filePath: '/x"y/SKILL.md', baseDir: '/x"y' };
  const block = formatSkillBlock(skill, "body");
  assert.match(block, /^<skill name="[^"]*" location="[^"]*">/);
});

test("F15 resolveGoalSkills prefers the user-level skill when names collide", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-dup-"));
  try {
    const agentDir = join(root, "agent");
    const cwd = join(root, "work");
    mkdirSync(join(agentDir, "skills", "dup"), { recursive: true });
    mkdirSync(join(cwd, ".pi", "skills", "dup"), { recursive: true });
    writeFileSync(join(agentDir, "skills", "dup", "SKILL.md"), "---\nname: dup\n---\nuser\n");
    writeFileSync(join(cwd, ".pi", "skills", "dup", "SKILL.md"), "---\nname: dup\n---\nproject\n");
    const { skills } = resolveGoalSkills(["dup"], {
      agentDir,
      cwd,
      projectTrusted: true,
      homeDir: join(root, "home"),
    });
    assert.equal(skills.length, 1);
    assert.ok(skills[0].filePath.startsWith(join(agentDir, "skills")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("F16 resolveGoalSkills reports a directory without SKILL.md as missing", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-empty-"));
  try {
    const agentDir = join(root, "agent");
    mkdirSync(join(agentDir, "skills", "empty"), { recursive: true });
    const { skills, missing } = resolveGoalSkills(["empty"], {
      agentDir,
      cwd: join(root, "work"),
      projectTrusted: false,
      homeDir: join(root, "home"),
    });
    assert.deepEqual(skills, []);
    assert.deepEqual(missing, ["empty"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("F17 resolveGoalSkills resolves a skill with disable-model-invocation", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-dmi-"));
  try {
    const agentDir = join(root, "agent");
    mkdirSync(join(agentDir, "skills", "dmi"), { recursive: true });
    writeFileSync(
      join(agentDir, "skills", "dmi", "SKILL.md"),
      "---\nname: dmi\ndisable-model-invocation: true\n---\nbody\n",
    );
    const { skills, missing } = resolveGoalSkills(["dmi"], {
      agentDir,
      cwd: join(root, "work"),
      projectTrusted: false,
      homeDir: join(root, "home"),
    });
    assert.equal(skills.length, 1);
    assert.deepEqual(missing, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("F18 resolveGoalSkills with no names returns empty results", () => {
  const { skills, missing } = resolveGoalSkills([], {
    agentDir: "/agent",
    cwd: "/work",
    projectTrusted: false,
    homeDir: "/home",
  });
  assert.deepEqual(skills, []);
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------------------
// loop-guard-core.ts
// ---------------------------------------------------------------------------

test("F19 classifyTool does not treat 'docker run --rm' as a write", () => {
  assert.notEqual(classifyTool("bash", { command: "docker run --rm alpine echo hi" }), "write");
});

test("F20 parseVerdict parses the first JSON object when prose contains a second brace", () => {
  const text = '{"status":"looping","confidence":0.8,"topic":"a","summary":"b","reason":"c"} trailing }';
  const verdict = parseVerdict(text);
  assert.ok(verdict);
  assert.equal(verdict.status, "looping");
});

test("F21 parseVerdict parses code-fenced JSON", () => {
  const text = '```json\n{"status":"looping","confidence":0.8,"topic":"a","summary":"b","reason":"c"}\n```';
  const verdict = parseVerdict(text);
  assert.ok(verdict);
  assert.equal(verdict.status, "looping");
});

test("F22 parseVerdict clamps confidence and accepts string confidence", () => {
  const high = parseVerdict('{"status":"looping","confidence":2,"topic":"a","summary":"b","reason":"c"}');
  assert.ok(high);
  assert.equal(high.confidence, 1);
  const str = parseVerdict('{"status":"looping","confidence":"0.8","topic":"a","summary":"b","reason":"c"}');
  assert.ok(str);
  assert.equal(str.confidence, 0.8);
});

test("F23 parseVerdict fills defaults for missing optional fields", () => {
  const verdict = parseVerdict('{"status":"looping","confidence":0.8}');
  assert.ok(verdict);
  assert.equal(verdict.status, "looping");
  assert.equal(typeof verdict.topic, "string");
  assert.equal(typeof verdict.summary, "string");
});

test("F24 jaccardSimilarity distinguishes non-ASCII words", () => {
  assert.ok(jaccardSimilarity("café", "cafè") < 1);
});

test("F25 computeStaticSignals on an empty list returns a finite score", () => {
  const signals = computeStaticSignals([]);
  assert.equal(signals.stepCount, 0);
  assert.ok(Number.isFinite(signals.suspicion));
});

test("F26 shouldRunReview disables the backstop when backstopRounds is 0", () => {
  const state = createLoopGuardState();
  const low = { ...computeStaticSignals(extractSteps(loopMessages(12), 20)), suspicion: 0.1 };
  assert.equal(shouldRunReview(state, low, { ...LOOP_CONFIG, backstopRounds: 0 }, 1, 12).run, false);
});

test("F27 shouldRunReview returns false when disabled", () => {
  const state = createLoopGuardState();
  const signals = computeStaticSignals(extractSteps(loopMessages(12), 20));
  assert.equal(shouldRunReview(state, signals, { ...LOOP_CONFIG, enabled: false }, 1, 12).run, false);
});

test("F28 shouldRunReview uses strict 'above' for the static threshold", () => {
  const state = createLoopGuardState();
  const signals = { ...computeStaticSignals(extractSteps(loopMessages(12), 20)), suspicion: 0.5 };
  assert.equal(shouldRunReview(state, signals, LOOP_CONFIG, 1, 12).run, false);
});

test("F29 shouldRunReview runs at exactly minSteps", () => {
  const state = createLoopGuardState();
  const signals = { ...computeStaticSignals(extractSteps(loopMessages(12), 20)), stepCount: 5 };
  assert.equal(shouldRunReview(state, signals, LOOP_CONFIG, 1, 5).run, true);
});

test("F30 extractSteps ignores an assistant message with no tool calls", () => {
  assert.deepEqual(extractSteps([assistantMessage("just text", "think", [])], 20), []);
});

test("F31 extractSteps keeps parallel tool calls in one step", () => {
  const messages = [
    assistantMessage("parallel", "think", [
      { id: "c1", name: "bash", arguments: { command: "grep -n a file.ts" } },
      { id: "c2", name: "bash", arguments: { command: "grep -n b file.ts" } },
    ]),
    toolResultMessage("c1", "bash", "one"),
    toolResultMessage("c2", "bash", "two"),
  ];
  const steps = extractSteps(messages, 20);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tools.length, 2);
});

test("F32 extractSteps ignores an orphan tool result", () => {
  assert.deepEqual(extractSteps([toolResultMessage("orphan", "bash", "out")], 20), []);
});

test("F33 extractSteps handles a tool call with no result", () => {
  const messages = [assistantMessage("call", "think", [{ id: "c1", name: "bash", arguments: { command: "ls" } }])];
  const steps = extractSteps(messages, 20);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tools[0].resultSnippet, "");
});

test("F34 buildNeedsUserNudge tells the model to call goal blocked", () => {
  assert.match(buildNeedsUserNudge(), /blocked/);
});

// ---------------------------------------------------------------------------
// thinking-loop-core.ts
// ---------------------------------------------------------------------------

test("F35 tokenizeWords returns [] for empty input", () => {
  assert.deepEqual(tokenizeWords(""), []);
});

test("F36 ngramRepeatRate returns 0 when there are fewer words than n", () => {
  assert.equal(ngramRepeatRate(["a", "b"], 4), 0);
});

test("F37 topRepeatedNgram returns count 0 when there are no repeats", () => {
  assert.equal(topRepeatedNgram(tokenizeWords("a b c d e f"), 4).count, 0);
});

test("F38 computeSampleStats on empty words returns a finite likelihood", () => {
  assert.ok(Number.isFinite(computeSampleStats([], THINK_CONFIG).loopLikelihood));
});

test("F39 computeSampleStats does not bias short samples above threshold", () => {
  assert.ok(computeSampleStats(tokenizeWords("a b c"), THINK_CONFIG).loopLikelihood < THINK_CONFIG.threshold);
});

test("F40 appendThinking keeps the word buffer bounded by windowWords", () => {
  let state = createThinkingLoopState();
  for (let i = 0; i < 50; i++) state = appendThinking(state, LOOP_TEXT, THINK_CONFIG).state;
  assert.ok(state.words.length <= THINK_CONFIG.windowWords, `words ${state.words.length}`);
});

test("F41 appendThinking treats windowWords 0 as an empty window", () => {
  const state = createThinkingLoopState();
  const result = appendThinking(state, LOOP_TEXT, { ...THINK_CONFIG, windowWords: 0 });
  assert.equal(result.state.words.length, 0);
});

test("F42 appendThinking does not mutate the input state", () => {
  const state = createThinkingLoopState();
  appendThinking(state, LOOP_TEXT, THINK_CONFIG);
  assert.equal(state.words.length, 0);
  assert.equal(state.samples, 0);
});

test("F43 appendThinking fires on the third consecutive over-threshold sample", () => {
  let state = createThinkingLoopState();
  const chunk = LOOP_TEXT.slice(0, 900);
  const r1 = appendThinking(state, chunk, THINK_CONFIG);
  state = r1.state;
  const r2 = appendThinking(state, chunk, THINK_CONFIG);
  state = r2.state;
  const r3 = appendThinking(state, chunk, THINK_CONFIG);
  assert.equal(r1.fire, false);
  assert.equal(r2.fire, false);
  assert.equal(r3.fire, true);
});

test("F44 appendThinking resets the consecutive counter on a below-threshold sample", () => {
  const config = { ...THINK_CONFIG, windowWords: 100 };
  let state = createThinkingLoopState();
  const loopChunk = LOOP_TEXT.slice(0, 900);
  const seq = [loopChunk, loopChunk, VARIED_TEXT, loopChunk, loopChunk, loopChunk];
  const fires = [];
  seq.forEach((chunk, i) => {
    const r = appendThinking(state, chunk, config);
    state = r.state;
    if (r.fire) fires.push(i);
  });
  assert.deepEqual(fires, [5]);
});

test("F45 appendThinking fires twice over 30 samples with cooldown 20", () => {
  let state = createThinkingLoopState();
  let fired = 0;
  for (let i = 0; i < 30; i++) {
    const r = appendThinking(state, LOOP_TEXT.slice(0, 900), THINK_CONFIG);
    state = r.state;
    if (r.fire) fired++;
  }
  assert.equal(fired, 2);
});

test("F46 appendThinking samples every sampleEveryChars even in one large delta", () => {
  const state = createThinkingLoopState();
  const result = appendThinking(state, "x".repeat(1600), THINK_CONFIG);
  assert.equal(result.state.samples, 2);
});

test("F47 appendThinking fires on the first over-threshold sample when sustainedSamples is 1", () => {
  const state = createThinkingLoopState();
  const result = appendThinking(state, LOOP_TEXT.slice(0, 900), { ...THINK_CONFIG, sustainedSamples: 1 });
  assert.equal(result.fire, true);
});

// ---------------------------------------------------------------------------
// image-grid.ts / image-error.ts
// ---------------------------------------------------------------------------

test("F48 deepSeekRequestImageDimensions handles zero dimensions", () => {
  const r = deepSeekRequestImageDimensions(0, 0);
  assert.ok(Number.isFinite(r.width) && Number.isFinite(r.height));
});

test("F49 deepSeekRequestImageDimensions handles one zero dimension", () => {
  const r = deepSeekRequestImageDimensions(0, 100);
  assert.ok(Number.isFinite(r.width) && Number.isFinite(r.height));
});

test("F50 deepSeekRequestImageDimensions handles extreme aspect ratios", () => {
  const r = deepSeekRequestImageDimensions(100000, 1);
  assert.ok(r.width >= 1 && r.height >= 1);
  assert.ok(r.tokens <= 1024);
});

test("F51 deepSeekRequestImageDimensions stays finite for a tiny token cap", () => {
  const r = deepSeekRequestImageDimensions(100, 100, { maxTokens: 3 });
  assert.ok(Number.isFinite(r.width) && Number.isFinite(r.height));
});

test("F52 deepSeekImageTokens handles zero dimensions", () => {
  assert.ok(Number.isFinite(deepSeekImageTokens(0, 0)));
});

test("F53 imageGridTokens handles zero dimensions", () => {
  assert.ok(Number.isFinite(imageGridTokens(0, 0)));
});

test("F54 isImageLimitError matches a different image count", () => {
  const msg =
    "image input: the request carries 40 images (its earlier turns' included), more than the 32 this server takes in one request (--vision-max-images)";
  assert.equal(isImageLimitError(msg), true);
});

test("F55 isImageLimitError rejects non-string input", () => {
  assert.equal(isImageLimitError(400), false);
});

// ---------------------------------------------------------------------------
// image-paste-core.ts
// ---------------------------------------------------------------------------

test("F56 detectImageMime recognizes webp", () => {
  const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(detectImageMime(bytes), "image/webp");
});

test("F57 detectImageMime returns null for empty input", () => {
  assert.equal(detectImageMime(new Uint8Array()), null);
});

test("F58 detectImageMime recognizes a 2-byte BMP header", () => {
  assert.equal(detectImageMime(new Uint8Array([0x42, 0x4d])), "image/bmp");
});

test("F59 extractImagesFromText leaves an unknown token as text", () => {
  clearPendingImages();
  const result = extractImagesFromText("see [Image #99] here");
  assert.equal(result.images.length, 0);
  assert.equal(result.text, "see [Image #99] here");
});

test("F60 extractImagesFromText does not double-count a duplicated token", () => {
  clearPendingImages();
  const img = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p"] });
  const result = extractImagesFromText(`${tokenFor(img.id)} and ${tokenFor(img.id)}`);
  assert.equal(result.images.length, 1);
  clearPendingImages();
});

test("F61 syncPendingImages keeps an image recoverable after its token returns", () => {
  clearPendingImages();
  const img = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p"] });
  syncPendingImages("token removed");
  syncPendingImages(`keep ${tokenFor(img.id)}`);
  const result = extractImagesFromText(`keep ${tokenFor(img.id)}`);
  assert.equal(result.images.length, 1);
  clearPendingImages();
});

// ---------------------------------------------------------------------------
// paste-expand.ts
// ---------------------------------------------------------------------------

test("F62 findMarkerAt hits a marker at offset 0", () => {
  const pastes = new Map([[1, "a\nb"]]);
  const hit = findMarkerAt("[paste #1 +2 lines] x", pastes, 0);
  assert.ok(hit);
  assert.equal(hit.id, 1);
});

test("F63 findMarkerAt returns null for a negative offset", () => {
  const pastes = new Map([[1, "a"]]);
  assert.equal(findMarkerAt("[paste #1 +1 lines]", pastes, -1), null);
});

test("F64 expandMarkerAt accepts a marker with no size suffix", () => {
  const pastes = new Map([[1, "abc"]]);
  const result = expandMarkerAt("[paste #1]", pastes, 1, 2);
  assert.ok(result);
  assert.equal(result.text, "abc");
});

test("F65 expandMarkerAt expands empty paste content", () => {
  const pastes = new Map([[1, ""]]);
  const result = expandMarkerAt("x [paste #1 0 chars] y", pastes, 1, 4);
  assert.ok(result);
  assert.equal(result.text, "x  y");
});

test("F66 expandMarkerAt computes cursor position for CRLF content", () => {
  const pastes = new Map([[1, "a\r\nb"]]);
  const result = expandMarkerAt("[paste #1 +2 lines]", pastes, 1, 2);
  assert.ok(result);
  assert.deepEqual([result.cursorLine, result.cursorCol], [1, 1]);
});

// ---------------------------------------------------------------------------
// metrics-calc.ts
// ---------------------------------------------------------------------------

test("F67 cacheHitPercent includes cacheWrite in the denominator", () => {
  assert.equal(cacheHitPercent(0, 0, 100), 0);
  assert.ok(Math.abs(cacheHitPercent(900, 100, 100) - (900 / 1100) * 100) < 0.01);
});

test("F68 computeSpeeds returns finite values for all-zero input", () => {
  const r = computeSpeeds({
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    wallMs: 0,
    ttftMs: 0,
  });
  assert.ok(Number.isFinite(r.ppSpeed));
  assert.ok(Number.isFinite(r.tgSpeed));
});

test("F69 computeSpeeds does not produce an absurd TG speed when ttft exceeds wall time", () => {
  const r = computeSpeeds({
    usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 },
    wallMs: 1000,
    ttftMs: 1500,
  });
  assert.ok(Number.isFinite(r.tgSpeed));
  assert.ok(r.tgSpeed < 1000, `tgSpeed ${r.tgSpeed}`);
});

test("F70 aggregateUsage of an empty list is zeroed", () => {
  const total = aggregateUsage([]);
  assert.equal(total.input, 0);
  assert.equal(total.output, 0);
  assert.equal(total.turns, 0);
});

test("F71 formatTokens handles 0 and 1000", () => {
  assert.equal(formatTokens(0), "0");
  assert.match(formatTokens(1000), /^1(\.0)?k$/);
});

test("F72 formatPercent handles 100", () => {
  assert.equal(formatPercent(100), "100%");
});

// ---------------------------------------------------------------------------
// payload.ts
// ---------------------------------------------------------------------------

test("F73 rewriteStrixfoldPayload is idempotent on the wire id", () => {
  const payload = { model: "ds41-flash", messages: [], temperature: 0.6, top_k: 40 };
  const next = rewriteStrixfoldPayload(payload);
  assert.equal(next.model, "ds41-flash");
  assert.equal(next.temperature, 0.6);
  assert.equal(next.top_k, 40);
});

test("F74 rewriteStrixfoldPayload does not mutate its input", () => {
  const payload = { model: "deepseek-v4.1-flash", messages: [], temperature: 1, top_k: 10 };
  rewriteStrixfoldPayload(payload);
  assert.equal(payload.model, "deepseek-v4.1-flash");
  assert.equal(payload.temperature, 1);
  assert.equal(payload.top_k, 10);
});

test("F75 rewriteStrixfoldPayload handles a payload without messages", () => {
  const next = rewriteStrixfoldPayload({ model: "deepseek-v4.1-flash" });
  assert.equal(next.model, "ds41-flash");
});

test("F76 rewriteStrixfoldPayload removes an undefined tool_choice key", () => {
  const next = rewriteStrixfoldPayload({ model: "deepseek-v4.1-flash", messages: [], tool_choice: undefined });
  assert.equal("tool_choice" in next, false);
});

test("F77 isStrixfoldCatalogModel rejects undefined", () => {
  assert.equal(isStrixfoldCatalogModel(undefined), false);
});

// ---------------------------------------------------------------------------
// prompt-history.ts
// ---------------------------------------------------------------------------

test("F78 addHistoryEntry trims before deduping", () => {
  assert.deepEqual(addHistoryEntry(["first"], "  first  "), ["first"]);
});

test("F79 addHistoryEntry with limit 0 returns empty", () => {
  assert.deepEqual(addHistoryEntry([], "x", 0), []);
});

test("F80 addHistoryEntry ignores empty text", () => {
  assert.deepEqual(addHistoryEntry([], ""), []);
});

test("F81 extractHistoryFromSession handles an empty branch", () => {
  assert.deepEqual(extractHistoryFromSession([]), []);
});

test("F82 extractHistoryFromSession handles string user content", () => {
  const branch = [{ type: "message", message: { role: "user", content: "hello" } }];
  assert.deepEqual(extractHistoryFromSession(branch), ["hello"]);
});

test("F83 extractHistoryFromSession excludes internal loop-guard nudges", () => {
  const nudge = "You are getting stuck in a thinking loop. Topic you are looping on: x. Active goal: y";
  const branch = [{ type: "message", message: { role: "user", content: [{ type: "text", text: nudge }] } }];
  assert.deepEqual(extractHistoryFromSession(branch), []);
});

test("F84 extractGoalObjective decodes entities from the objective tag", () => {
  assert.equal(extractGoalObjective("<untrusted_objective>\nFix &lt;bug&gt;\n</untrusted_objective>"), "Fix <bug>");
});

// ---------------------------------------------------------------------------
// searsearch-core.ts
// ---------------------------------------------------------------------------

test("F85 buildSearchUrl omits undefined optional params", () => {
  const url = new URL(buildSearchUrl("https://x.test", { query: "q" }, 1));
  assert.equal(url.searchParams.has("categories"), false);
  assert.equal(url.searchParams.has("language"), false);
  assert.equal(url.searchParams.has("time_range"), false);
});

test("F86 buildSearchUrl handles a trailing slash in the base url", () => {
  const url = new URL(buildSearchUrl("https://x.test/", { query: "q" }, 1));
  assert.equal(url.pathname, "/search");
});

test("F87 buildSearchUrl encodes special and unicode query characters", () => {
  const url = new URL(buildSearchUrl("https://x.test", { query: "a&b=c café" }, 1));
  assert.equal(url.searchParams.get("q"), "a&b=c café");
});

test("F88 formatSearxngResults handles an empty page list", () => {
  assert.equal(formatSearxngResults("q", [], 5), "No results found.");
});

test("F89 formatSearxngResults handles a page with no results key", () => {
  assert.equal(formatSearxngResults("q", [{}], 5), "No results found.");
});

test("F90 resolveSearxngBaseUrl falls back on a blank env value", () => {
  assert.equal(resolveSearxngBaseUrl({ SEARXNG_URL: "  " }), "https://searxng.danslab.home.net");
});

test("F91 resolveCaPath skips a non-existent env candidate and falls back to an existing file", () => {
  const root = mkdtempSync(join(tmpdir(), "ca-path-"));
  try {
    mkdirSync(join(root, "bin"), { recursive: true });
    const caFile = `${root}/bin/mkcert-rootCA.pem`;
    writeFileSync(caFile, "cert");
    const result = resolveCaPath({ NODE_EXTRA_CA_CERTS: "C:/does-not-exist.pem" }, root);
    assert.equal(result, caFile);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// semaphore.ts
// ---------------------------------------------------------------------------

test("F92 semaphore releases the slot when a task rejects", async () => {
  const sem = new Semaphore(1);
  await assert.rejects(sem.run(async () => {
    throw new Error("boom");
  }));
  assert.equal(sem.stats.active, 0);
  assert.equal(await sem.run(async () => "ok"), "ok");
});

test("F93 semaphore rejects a pre-aborted acquire", async () => {
  const sem = new Semaphore(1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sem.acquire(controller.signal), /Aborted/);
  assert.equal(sem.stats.active, 0);
});

test("F94 semaphore with max 0 can still be aborted", async () => {
  const sem = new Semaphore(0);
  const controller = new AbortController();
  const waiting = sem.acquire(controller.signal);
  controller.abort();
  await assert.rejects(waiting, /Aborted/);
  assert.equal(sem.stats.queued, 0);
});

test("F95 double release does not corrupt the active count", async () => {
  const sem = new Semaphore(1);
  const release = await sem.acquire();
  release();
  release();
  assert.equal(sem.stats.active, 0);
});

// ---------------------------------------------------------------------------
// submit-intercept.ts
// ---------------------------------------------------------------------------

test("F96 /harness-settings opens the menu", () => {
  const calls = [];
  const submit = wrapSubmit(
    (t) => calls.push(`builtin:${t}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("/harness-settings");
  assert.deepEqual(calls, ["clear", "open"]);
});

test("F97 /settings with arguments goes to the built-in handler", () => {
  const calls = [];
  const submit = wrapSubmit(
    (t) => calls.push(`builtin:${t}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("/settings foo");
  assert.deepEqual(calls, ["builtin:/settings foo"]);
});

test("F98 leading whitespace prevents interception", () => {
  const calls = [];
  const submit = wrapSubmit(
    (t) => calls.push(`builtin:${t}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit(" /settings");
  assert.deepEqual(calls, ["builtin: /settings"]);
});

test("F99 uppercase /SETTINGS goes to the built-in handler", () => {
  const calls = [];
  const submit = wrapSubmit(
    (t) => calls.push(`builtin:${t}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("/SETTINGS");
  assert.deepEqual(calls, ["builtin:/SETTINGS"]);
});

test("F100 wrapSubmit records history for non-intercepted submits", () => {
  const calls = [];
  const submit = wrapSubmit(
    (t) => calls.push(`builtin:${t}`),
    () => calls.push("open"),
    () => calls.push("clear"),
    (t) => calls.push(`hist:${t}`),
  );
  submit("hello");
  assert.ok(calls.includes("hist:hello"));
});

// ---------------------------------------------------------------------------
// btw-core.ts
// ---------------------------------------------------------------------------

test("F101 renderBtwView handles zero width and zero visible rows", () => {
  assert.doesNotThrow(() =>
    renderBtwView({
      width: 0,
      visibleRows: 0,
      question: "q",
      bodyLines: [],
      scrollTop: 0,
      copied: false,
      theme: BTW_THEME,
      truncate: btwTruncate,
    }),
  );
});

test("F102 clampScroll with zero visible rows returns 0", () => {
  assert.equal(clampScroll(0, 10, 0), 0);
});

test("F103 questionPreview handles an empty question", () => {
  assert.equal(questionPreview("", 5), "");
});

test("F104 buildBtwContext keeps a single system message after compaction", () => {
  const system = { role: "system", content: "prompt", toolsAdded: [] };
  const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 };
  const context = buildBtwContext({
    messages: [system, user],
    systemPrompt: "prompt",
    tools: [],
    question: "q",
    now: 2,
  });
  assert.equal(context.messages.filter((m) => m.role === "system").length, 1);
});

// ---------------------------------------------------------------------------
// ca.ts
// ---------------------------------------------------------------------------

test("F105 trustPrivateCa retries after an initial missing CA file", () => {
  const root = mkdtempSync(join(tmpdir(), "ca-retry-"));
  const saved = {
    USERPROFILE: process.env.USERPROFILE,
    HOME: process.env.HOME,
    NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
    CURL_CA_BUNDLE: process.env.CURL_CA_BUNDLE,
    SSL_CERT_FILE: process.env.SSL_CERT_FILE,
  };
  process.env.USERPROFILE = root;
  process.env.HOME = root;
  delete process.env.CURL_CA_BUNDLE;
  delete process.env.SSL_CERT_FILE;
  try {
    const caFile = join(root, "ca.pem");
    process.env.NODE_EXTRA_CA_CERTS = join(root, "missing.pem");
    assert.equal(trustPrivateCa(), undefined);
    writeFileSync(caFile, tls.rootCertificates[0]);
    process.env.NODE_EXTRA_CA_CERTS = caFile;
    assert.equal(trustPrivateCa(), caFile);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// scripts/install.mjs (CLI seam)
// ---------------------------------------------------------------------------

test("F106 installer does not write outside the skills dir for a traversal skill name", () => {
  const base = mkdtempSync(join(tmpdir(), "install-traversal-"));
  try {
    const agentDir = join(base, "agent");
    const src = join(base, "skills-src");
    mkdirSync(join(src, "evil"), { recursive: true });
    writeFileSync(join(src, "evil", "SKILL.md"), "---\nname: ../../evil\n---\nbody\n");
    execFileSync(
      process.execPath,
      ["scripts/install.mjs", "--agent-dir", agentDir, "--skills-source", src],
      { cwd: process.cwd(), stdio: "pipe" },
    );
    assert.equal(existsSync(join(base, "evil")), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("F107 installer preserves existing user settings", () => {
  const base = mkdtempSync(join(tmpdir(), "install-settings-"));
  try {
    const agentDir = join(base, "agent");
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({ theme: "custom", harness: { subagents: { maxConcurrency: 3 } } }),
    );
    execFileSync(process.execPath, ["scripts/install.mjs", "--agent-dir", agentDir], {
      cwd: process.cwd(),
      stdio: "pipe",
    });
    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    assert.equal(settings.theme, "custom");
    assert.equal(settings.harness.subagents.maxConcurrency, 3);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Not unit-testable at documented seams (need the Pi runtime / mock harness):
//   Covered by tests/mock-review-findings.mjs:
//     - settings-menu.ts: settings.json wipe on parse error, missing thinkingLoop keys
//     - subagents.ts: cwd escape, confirmProjectAgents param
//     - compaction.ts: split-turn objective drop
//     - loop-guard.ts: review payload rewrite
//     - config.ts: unvalidated settings (evictionStepPercent)
//   Still untested (need more harness work or a TUI test):
//     - settings-menu.ts: non-atomic write, clipboard unhandled rejection,
//       history pollution (TUI-only)
//     - subagents.ts: abort orphans, no timeout, unbounded output, blocking frontmatter unused
//     - compaction.ts: previousSummary budget, huge user message truncation
//     - metrics.ts: abandoned-branch double count, subagent counts on reconstruct
//     - images.ts: unguarded dimension solver, GIF no-op, eviction key mismatch
//     - goal.ts: session_tree continuation, timer races, persist per message,
//       goal tool pause abort, session_compact dead branch
//     - loop-guard.ts: concurrent reviews, failed-review cooldown
//     - btw.ts: no timeout/abort
//     - fork.ts: rewind clobbers editor
//     - question.ts: abort signal ignored
//     - searsearch.ts: unbounded body
//     - config.ts: prototype pollution
//     - image-error-state.ts: dead started flag
// ---------------------------------------------------------------------------
