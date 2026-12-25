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
  const pending = state.pending + delta;
  if (pending.length < config.sampleEveryChars) {
    return { state: { ...state, pending }, fire: false };
  }

  const words = tokenizeWords(pending);
  // Keep a trailing partial word in the buffer so a token is never split.
  let carry = "";
  if (/[\p{L}\p{N}]$/u.test(pending) && words.length > 0) {
    carry = words.pop() as string;
  }

  const window = [...state.words, ...words].slice(-config.windowWords);
  const sample = computeSampleStats(window, config);
  const samples = state.samples + 1;
  const run = sample.loopLikelihood >= config.threshold ? state.run + 1 : 0;

  const sustained = run >= config.sustainedSamples;
  const cooledDown = samples - state.lastNudgeSample >= config.cooldownSamples;
  const fire = sustained && cooledDown;

  return {
    state: {
      pending: carry,
      words: window,
      samples,
      run: fire ? 0 : run,
      lastNudgeSample: fire ? samples : state.lastNudgeSample,
    },
    sample,
    fire,
  };
}

export function buildThinkingNudge(stats: ThinkingSampleStats, objective?: string): string {
  const lines = [
    "You appear to be repeating yourself in your thinking. Stop the tangent and change approach.",
    "",
  ];
  if (stats.topPhrase) {
    lines.push(`Repeated phrase: "${stats.topPhrase}" (${stats.topPhraseCount}x in the last sample).`);
    lines.push("");
  }
  lines.push(
    `Repetition score: ${stats.loopLikelihood.toFixed(2)} (4-gram repeat ${stats.rep4.toFixed(2)}, 6-gram repeat ${stats.rep6.toFixed(2)}, vocabulary variety ${stats.mattr50.toFixed(2)}).`,
  );
  if (objective) {
    const trimmed = objective.replace(/\s+/g, " ").trim();
    lines.push(`Active goal: ${trimmed.length > 400 ? `${trimmed.slice(0, 400)}...` : trimmed}`);
  }
  lines.push("");
  lines.push('Change strategy or call the goal tool with action "blocked" if you need user input.');
  return lines.join("\n");
}
