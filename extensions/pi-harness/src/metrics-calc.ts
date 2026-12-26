export interface UsageLike {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning?: number;
  totalTokens?: number;
  turns?: number;
}

export interface TelemetryLike {
  tokensPerSecond?: number;
  seconds?: number;
  prefillSeconds?: number;
  timeToFirstToken?: number;
}

export interface SpeedInput {
  usage: UsageLike;
  telemetry?: TelemetryLike;
  wallMs?: number;
  ttftMs?: number;
}

export interface SpeedResult {
  cacheHitPct: number;
  ppSpeed: number;
  tgSpeed: number;
  ttftMs: number;
  decodeMs: number;
  wallMs: number;
}

export function cacheHitPercent(cacheRead: number, input: number, cacheWrite = 0): number {
  const prompt = cacheRead + input + cacheWrite;
  if (prompt <= 0) return 0;
  return (cacheRead / prompt) * 100;
}

function finitePositive(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function computeSpeeds(input: SpeedInput): SpeedResult {
  const { usage, telemetry } = input;
  const wallMs = finitePositive(input.wallMs) ?? 0;
  const telemetryTtftMs = finitePositive(telemetry?.timeToFirstToken)
    ? telemetry!.timeToFirstToken! * 1000
    : undefined;
  const ttftMs = telemetryTtftMs ?? finitePositive(input.ttftMs) ?? 0;

  const prefillSeconds = finitePositive(telemetry?.prefillSeconds);
  const ttftSeconds = finitePositive(telemetry?.timeToFirstToken);
  const totalSeconds = finitePositive(telemetry?.seconds);
  const telemetryTg = finitePositive(telemetry?.tokensPerSecond);

  let ppSpeed = 0;
  if (prefillSeconds) ppSpeed = usage.input / prefillSeconds;
  else if (ttftSeconds) ppSpeed = usage.input / ttftSeconds;
  else if (ttftMs > 0) ppSpeed = usage.input / (ttftMs / 1000);

  let decodeMs = 0;
  if (totalSeconds && prefillSeconds) decodeMs = Math.max(0, (totalSeconds - prefillSeconds) * 1000);
  else if (totalSeconds) decodeMs = Math.max(0, (totalSeconds - (ttftSeconds ?? 0)) * 1000);
  else if (wallMs > 0) decodeMs = Math.max(0, wallMs - ttftMs);

  let tgSpeed = 0;
  if (telemetryTg) tgSpeed = telemetryTg;
  else if (decodeMs > 0) tgSpeed = usage.output / (decodeMs / 1000);

  return {
    cacheHitPct: cacheHitPercent(usage.cacheRead, usage.input, usage.cacheWrite),
    ppSpeed: Number.isFinite(ppSpeed) ? ppSpeed : 0,
    tgSpeed: Number.isFinite(tgSpeed) ? tgSpeed : 0,
    ttftMs: ttftMs,
    decodeMs,
    wallMs,
  };
}

export function aggregateUsage(usages: UsageLike[]): UsageLike & { reasoning: number; turns: number } {
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 0, turns: 0 };
  for (const usage of usages) {
    total.input += usage.input || 0;
    total.output += usage.output || 0;
    total.cacheRead += usage.cacheRead || 0;
    total.cacheWrite += usage.cacheWrite || 0;
    total.reasoning += usage.reasoning || 0;
    total.totalTokens +=
      usage.totalTokens ||
      (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    total.turns += usage.turns ?? 1;
  }
  return total;
}

export interface SubagentTotalsLike {
  runs: number;
  completed: number;
  failed: number;
  usage: UsageLike & { reasoning: number; turns: number };
}

export interface SubagentUsageLike extends UsageLike {
  contextTokens?: number;
}

/** Fold one subagent run into the session totals. */
export function addSubagentUsage(
  totals: SubagentTotalsLike,
  usage: SubagentUsageLike,
  status?: string,
): SubagentTotalsLike {
  return {
    runs: totals.runs + 1,
    completed: totals.completed + (status === "completed" ? 1 : 0),
    failed: totals.failed + (status === "failed" || status === "aborted" ? 1 : 0),
    usage: aggregateUsage([
      totals.usage,
      {
        input: usage.input ?? 0,
        output: usage.output ?? 0,
        cacheRead: usage.cacheRead ?? 0,
        cacheWrite: usage.cacheWrite ?? 0,
        reasoning: usage.reasoning ?? 0,
        totalTokens: usage.totalTokens ?? usage.contextTokens ?? 0,
        turns: 1,
      },
    ]),
  };
}

export function formatTokens(count: number): string {
  if (!Number.isFinite(count)) return "0";
  const rounded = Math.round(count);
  if (rounded < 1000) return rounded.toString();
  if (rounded < 10_000) return `${(rounded / 1000).toFixed(1)}k`;
  if (rounded < 1_000_000) return `${Math.round(rounded / 1000)}k`;
  return `${(rounded / 1_000_000).toFixed(2)}M`;
}

export function formatSpeed(tokensPerSecond: number): string {
  if (!Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) return "n/a";
  if (tokensPerSecond >= 1000) return `${(tokensPerSecond / 1000).toFixed(1)}k t/s`;
  return `${tokensPerSecond.toFixed(1)} t/s`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "0.0%";
  const fixed = value.toFixed(1);
  return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}%`;
}
