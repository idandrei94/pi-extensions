export interface ThinkingLoopConfig {
  enabled: boolean;
  /** Characters of thinking to accumulate before taking a sample (~4 chars per token). */
  sampleEveryChars: number;
  /** Rolling window of words the sample is computed over. */
  windowWords: number;
  /** n-gram size for the repeat-rate signal. */
  ngramSize: number;
  /** Loop-likelihood threshold a sample must reach to count toward a run. */
  threshold: number;
  /** Consecutive over-threshold samples required before nudging. */
  sustainedSamples: number;
  /** Samples to wait after a nudge before nudging again. */
  cooldownSamples: number;
}

export interface ThinkingSampleStats {
  wordCount: number;
  rep4: number;
  rep6: number;
  mattr50: number;
  loopLikelihood: number;
  topPhrase: string;
  topPhraseCount: number;
}

export interface ThinkingLoopState {
  pending: string;
  words: string[];
  samples: number;
  run: number;
  lastNudgeSample: number;
}

export interface ThinkingLoopResult {
  state: ThinkingLoopState;
  sample?: ThinkingSampleStats;
  fire: boolean;
}

export function createThinkingLoopState(): ThinkingLoopState {
  return { pending: "", words: [], samples: 0, run: 0, lastNudgeSample: Number.NEGATIVE_INFINITY };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function tokenizeWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Fraction of n-grams in the sample that already appeared earlier in the sample. */
export function ngramRepeatRate(words: string[], n: number): number {
  if (words.length < n * 2) return 0;
  const seen = new Set<string>();
  let duplicates = 0;
  let total = 0;
  for (let i = 0; i + n <= words.length; i++) {
    const gram = words.slice(i, i + n).join(" ");
    total++;
    if (seen.has(gram)) duplicates++;
    else seen.add(gram);
  }
  return total > 0 ? duplicates / total : 0;
}

/** Moving-average type-token ratio: vocabulary variety over fixed-size windows. */
export function movingAverageTypeTokenRatio(words: string[], window = 50): number {
  if (words.length < window) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i + window <= words.length; i++) {
    sum += new Set(words.slice(i, i + window)).size / window;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

export function topRepeatedNgram(words: string[], n: number): { phrase: string; count: number } {
  const counts = new Map<string, number>();
  for (let i = 0; i + n <= words.length; i++) {
    const gram = words.slice(i, i + n).join(" ");
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  let phrase = "";
  let count = 0;
  for (const [gram, value] of counts) {
    if (value > count) {
      phrase = gram;
      count = value;
    }
  }
  if (count < 2) return { phrase: "", count: 0 };
  return { phrase, count };
}

export function computeSampleStats(words: string[], config: ThinkingLoopConfig): ThinkingSampleStats {
  const rep4 = ngramRepeatRate(words, config.ngramSize);
  const rep6 = ngramRepeatRate(words, config.ngramSize + 2);
  const mattr50 = movingAverageTypeTokenRatio(words, 50);
  const loopLikelihood =
    0.6 * clamp01((rep4 - 0.1) / 0.35) +
    0.3 * clamp01((rep6 - 0.05) / 0.3) +
    0.1 * clamp01((0.7 - mattr50) / 0.2);
  const top = topRepeatedNgram(words, config.ngramSize);
  return {
    wordCount: words.length,
    rep4,
    rep6,
    mattr50,
    loopLikelihood,
    topPhrase: top.count >= 2 ? top.phrase : "",
    topPhraseCount: top.count,
  };
}

/**
 * Append a thinking delta. Cheap per call: only accumulates text until enough
 * characters have been buffered, then takes one sample over the rolling window.
 */
export function appendThinking(
  state: ThinkingLoopState,
  delta: string,
  config: ThinkingLoopConfig,
): ThinkingLoopResult {
  if (!config.enabled) return { state, fire: false };
  const sampleEvery = Math.max(1, config.sampleEveryChars);
  const sustainedSamples = Math.max(1, config.sustainedSamples);
  const cooldownSamples = Math.max(0, config.cooldownSamples);
  const windowWords = Math.max(0, config.windowWords);
  let pending = state.pending + delta;
  if (pending.length < sampleEvery) {
    return { state: { ...state, pending }, fire: false };
  }

  let words = state.words;
  let samples = state.samples;
  let run = state.run;
  let lastNudgeSample = state.lastNudgeSample;
  let lastSample: ThinkingSampleStats | undefined;
  let firingSample: ThinkingSampleStats | undefined;
  let fire = false;

  // Take one sample per sampleEvery characters, even when a single delta
  // carries more than one window.
  while (pending.length >= sampleEvery) {
    const chunk = pending.slice(0, sampleEvery);
    pending = pending.slice(sampleEvery);
    const chunkWords = tokenizeWords(chunk);
    const window = windowWords > 0 ? [...words, ...chunkWords].slice(-windowWords) : [];
    const sample = computeSampleStats(window, config);
    samples += 1;
    run = sample.loopLikelihood >= config.threshold ? run + 1 : 0;
    const sustained = run >= sustainedSamples;
    const cooledDown = samples - lastNudgeSample >= cooldownSamples;
    const fireNow = sustained && cooledDown;
    if (fireNow) {
      run = 0;
      lastNudgeSample = samples;
      if (!firingSample) firingSample = sample;
    }
    words = window;
    lastSample = sample;
    fire = fire || fireNow;
  }

  return {
    state: { pending, words, samples, run, lastNudgeSample },
    sample: firingSample ?? lastSample,
    fire,
  };
}

export function buildThinkingNudge(stats: ThinkingSampleStats, objective?: string): string {
  const lines = [
    "You appear to be repeating yourself in your thinking. Stop the tangent and change approach.",
    "",
  ];
  if (stats.topPhrase) {
    const phrase = stats.topPhrase.replace(/\s+/g, " ").trim().slice(0, 200);
    lines.push("Repeated phrase:");
    lines.push(`<untrusted_phrase>\n${phrase}\n</untrusted_phrase>`);
    lines.push(`(${stats.topPhraseCount}x in the last sample).`);
    lines.push("");
  }
  lines.push(
    `Repetition score: ${stats.loopLikelihood.toFixed(2)} (4-gram repeat ${stats.rep4.toFixed(2)}, 6-gram repeat ${stats.rep6.toFixed(2)}, vocabulary variety ${stats.mattr50.toFixed(2)}).`,
  );
  if (objective) {
    const trimmed = objective.replace(/\s+/g, " ").trim();
    const capped = trimmed.length > 400 ? `${trimmed.slice(0, 400)}...` : trimmed;
    lines.push("Active goal:");
    lines.push(`<untrusted_objective>\n${capped}\n</untrusted_objective>`);
  }
  lines.push("");
  lines.push('Change strategy or call the goal tool with action "blocked" if you need user input.');
  return lines.join("\n");
}
