export type GoalStatus = "active" | "paused" | "complete" | "dropped";

export interface GoalState {
  id: string;
  objective: string;
  status: GoalStatus;
  reason?: string;
  rounds: number;
  stalls: number;
  tokensUsed: number;
  timeUsedSeconds: number;
  createdAt: number;
  updatedAt: number;
  lastReason?: string;
}

export interface GoalUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export type GoalCommand =
  | { action: "show" }
  | { action: "pause" }
  | { action: "resume" }
  | { action: "clear" }
  | { action: "complete" }
  | { action: "create"; objective: string };

function nextTimestamp(state: GoalState, now: number): number {
  return Math.max(now, state.updatedAt + 1);
}

export function createGoal(
  objective: string,
  now: number,
  options: { id?: string } = {},
): GoalState {
  return {
    id: options.id ?? `goal-${now}-${Math.random().toString(36).slice(2, 10)}`,
    objective: objective.trim(),
    status: "active",
    rounds: 0,
    stalls: 0,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function pauseGoal(state: GoalState, reason: string, now: number): GoalState {
  if (state.status !== "active") return state;
  return { ...state, status: "paused", reason, updatedAt: nextTimestamp(state, now) };
}

export function resumeGoal(state: GoalState, now: number): GoalState {
  if (state.status !== "paused" && state.status !== "complete") return state;
  return {
    ...state,
    status: "active",
    reason: undefined,
    stalls: 0,
    lastReason: undefined,
    updatedAt: nextTimestamp(state, now),
  };
}

export function completeGoal(state: GoalState, reason: string | undefined, now: number): GoalState {
  // ADR-012: complete only after verifying the objective with evidence.
  const evidence = reason?.trim();
  if (!evidence) return state;
  return {
    ...state,
    status: "complete",
    reason: evidence,
    updatedAt: nextTimestamp(state, now),
  };
}

export function blockGoal(state: GoalState, reason: string, now: number): GoalState {
  return {
    ...state,
    status: "paused",
    reason: reason.trim() || "Goal blocked; user input is needed.",
    updatedAt: nextTimestamp(state, now),
  };
}

function nonNegative(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function goalTokenCost(usage: GoalUsage): number {
  // Cache reads are cheap and excluded, matching oh-my-pi's goal accounting.
  return nonNegative(usage.input) + nonNegative(usage.cacheWrite) + nonNegative(usage.output);
}

export function recordGoalUsage(
  state: GoalState,
  usage: GoalUsage,
  elapsedSeconds: number,
  now: number,
): GoalState {
  const baseTokens = Number.isFinite(state.tokensUsed) ? state.tokensUsed : 0;
  const tokensUsed = baseTokens + goalTokenCost(usage);
  const baseTime = Number.isFinite(state.timeUsedSeconds) ? state.timeUsedSeconds : 0;
  const timeUsedSeconds = baseTime + Math.max(0, Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0);
  return {
    ...state,
    tokensUsed,
    timeUsedSeconds,
    updatedAt: nextTimestamp(state, now),
  };
}

export function normalizeGoalState(state: GoalState): GoalState {
  const base: GoalState = {
    ...state,
    rounds: Number.isFinite(state.rounds) ? state.rounds : 0,
    stalls: Number.isFinite(state.stalls) ? state.stalls : 0,
    tokensUsed: Number.isFinite(state.tokensUsed) ? state.tokensUsed : 0,
    timeUsedSeconds: Number.isFinite(state.timeUsedSeconds) ? state.timeUsedSeconds : 0,
  };
  // Old sessions may persist removed statuses. Treat them as paused so status,
  // footer and /goal resume all behave sensibly.
  const status = base.status as string;
  if (status === "budget-limited" || status === "dropped") {
    return {
      ...base,
      status: "paused",
      reason: status === "budget-limited"
        ? "Legacy token-budget state; use /goal resume to continue."
        : "Legacy dropped state; use /goal resume to continue.",
    };
  }
  return base;
}

export function canContinueGoal(state: GoalState | undefined): boolean {
  return !!state && state.status === "active";
}

export function advanceGoalRound(state: GoalState, now: number): GoalState {
  return { ...state, rounds: state.rounds + 1, updatedAt: nextTimestamp(state, now) };
}

function normalizeReason(reason: string | undefined): string {
  return (reason ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function recordGoalActivity(
  state: GoalState,
  sawToolActivity: boolean,
  reason: string | undefined,
  maxStalls: number,
  now: number,
): GoalState {
  const stalled = !sawToolActivity || (reason !== undefined && normalizeReason(reason) === normalizeReason(state.lastReason));
  const stalls = stalled ? state.stalls + 1 : 0;
  const next: GoalState = { ...state, stalls, lastReason: reason ?? state.lastReason, updatedAt: nextTimestamp(state, now) };
  if (stalls >= Math.max(1, maxStalls)) {
    return {
      ...next,
      status: "paused",
      reason: `Not making progress: ${reason?.trim() || "no new tool activity"}`,
    };
  }
  return next;
}

export function unquote(text: string): string {
  const pairs: Record<string, string> = { '"': '"', "'": "'", "\u201c": "\u201d", "\u2018": "\u2019" };
  const open = text[0];
  const close = pairs[open ?? ""];
  if (!close || text.length < 2 || text[text.length - 1] !== close) return text;
  const inner = text.slice(1, -1);
  // Same closing quote inside means this is not a single quoted string.
  if (open === close && inner.includes(close)) return text;
  return inner.trim();
}

export function parseGoalCommand(rawArgs: string): GoalCommand {
  const trimmed = rawArgs.trim();
  const wasQuoted = trimmed.length >= 2 && /^["'\u201c\u2018]/.test(trimmed) && /["'\u201d\u2019]$/.test(trimmed);
  const text = unquote(trimmed);
  if (text === "") return { action: "show" };
  if (!wasQuoted) {
    const control = text.toLowerCase();
    if (control === "pause") return { action: "pause" };
    if (control === "resume") return { action: "resume" };
    if (control === "clear" || control === "drop") return { action: "clear" };
    if (control === "complete") return { action: "complete" };
  }
  return { action: "create", objective: text };
}

export function formatGoalStatus(state: GoalState | undefined): string {
  if (!state) return "No goal set.";
  const label =
    state.status === "active"
      ? "Goal active"
      : state.status === "paused"
        ? "Goal paused"
        : state.status === "complete"
          ? "Goal complete"
          : "Goal dropped";
  const lines = [
    `${label}: ${state.objective}`,
    `rounds ${state.rounds}, stalls ${state.stalls}, tokens ${state.tokensUsed}, time ${Math.round(state.timeUsedSeconds)}s`,
  ];
  if (state.reason) lines.push(`reason: ${state.reason}`);
  return lines.join("\n");
}

export function goalFooterText(state: GoalState | undefined): string | undefined {
  if (!state) return undefined;
  const roundsText = state.rounds === 1 ? "1 round" : `${state.rounds} rounds`;
  if (state.status === "active") return `goal ${roundsText} ${state.tokensUsed}`;
  if (state.status === "paused") return `goal paused (${roundsText})`;
  if (state.status === "complete") return "goal complete";
  return undefined;
}
