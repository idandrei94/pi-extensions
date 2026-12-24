export type GoalStatus = "active" | "paused" | "complete" | "budget-limited" | "dropped";

export interface GoalState {
  id: string;
  objective: string;
  status: GoalStatus;
  reason?: string;
  rounds: number;
  maxRounds: number;
  stalls: number;
  tokenBudget?: number;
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
  | { action: "budget"; budget?: number }
  | { action: "create"; objective: string };

function nextTimestamp(state: GoalState, now: number): number {
  return Math.max(now, state.updatedAt + 1);
}

export function createGoal(
  objective: string,
  now: number,
  options: { maxRounds?: number; tokenBudget?: number; id?: string } = {},
): GoalState {
  const maxRounds = Math.max(1, Math.floor(options.maxRounds ?? 50));
  return {
    id: options.id ?? `goal-${now}-${Math.random().toString(36).slice(2, 10)}`,
    objective: objective.trim(),
    status: "active",
    rounds: 0,
    maxRounds,
    stalls: 0,
    tokenBudget: options.tokenBudget,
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
  if (state.status !== "paused" && state.status !== "budget-limited" && state.status !== "complete") return state;
  if (state.tokenBudget !== undefined && state.tokensUsed >= state.tokenBudget) {
    return {
      ...state,
      status: "budget-limited",
      reason: `Token budget exhausted (${state.tokensUsed}/${state.tokenBudget}); raise it with /goal budget <N>.`,
      updatedAt: nextTimestamp(state, now),
    };
  }
  return {
    ...state,
    status: "active",
    reason: undefined,
    rounds: 1,
    stalls: 0,
    lastReason: undefined,
    updatedAt: nextTimestamp(state, now),
  };
}

export function completeGoal(state: GoalState, reason: string | undefined, now: number): GoalState {
  return {
    ...state,
    status: "complete",
    reason: reason?.trim() || "Goal completed.",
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

export function setGoalBudget(state: GoalState, budget: number | undefined, now: number): GoalState {
  const next: GoalState = {
    ...state,
    tokenBudget: budget,
    updatedAt: nextTimestamp(state, now),
  };
  if (budget !== undefined && state.tokensUsed >= budget) {
    next.status = "budget-limited";
    next.reason = `Token budget exhausted (${state.tokensUsed}/${budget}).`;
  } else if (state.status === "budget-limited" && (budget === undefined || state.tokensUsed < budget)) {
    next.status = "active";
    next.reason = undefined;
  }
  return next;
}

export function goalTokenCost(usage: GoalUsage): number {
  // Cache reads are cheap and excluded, matching oh-my-pi's goal accounting.
  return Math.max(0, usage.input) + Math.max(0, usage.cacheWrite) + Math.max(0, usage.output);
}

export function recordGoalUsage(
  state: GoalState,
  usage: GoalUsage,
  elapsedSeconds: number,
  now: number,
): GoalState {
  const tokensUsed = state.tokensUsed + goalTokenCost(usage);
  const timeUsedSeconds = state.timeUsedSeconds + Math.max(0, elapsedSeconds);
  const next: GoalState = {
    ...state,
    tokensUsed,
    timeUsedSeconds,
    updatedAt: nextTimestamp(state, now),
  };
  if (state.status === "active" && state.tokenBudget !== undefined && tokensUsed >= state.tokenBudget) {
    next.status = "budget-limited";
    next.reason = `Token budget exhausted (${tokensUsed}/${state.tokenBudget}).`;
  }
  return next;
}

export function canContinueGoal(state: GoalState | undefined): boolean {
  if (!state || state.status !== "active") return false;
  if (state.rounds >= state.maxRounds) return false;
  if (state.tokenBudget !== undefined && state.tokensUsed >= state.tokenBudget) return false;
  return true;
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
  const quoted = /^(["'\u201c\u2018])([\s\S]*)(["'\u201d\u2019])$/.exec(text);
  if (!quoted) return text;
  const pairs: Record<string, string> = { '"': '"', "'": "'", "\u201c": "\u201d", "\u2018": "\u2019" };
  return pairs[quoted[1] ?? ""] === quoted[3] ? (quoted[2] ?? "").trim() : text;
}

export function parseGoalCommand(rawArgs: string): GoalCommand {
  const text = unquote(rawArgs.trim());
  const control = text.toLowerCase();
  if (text === "") return { action: "show" };
  if (control === "pause") return { action: "pause" };
  if (control === "resume") return { action: "resume" };
  if (control === "clear" || control === "drop") return { action: "clear" };
  if (control === "complete") return { action: "complete" };
  if (control === "budget" || control.startsWith("budget ")) {
    const value = text.slice(6).trim().toLowerCase();
    if (value === "" || value === "off" || value === "none") return { action: "budget", budget: undefined };
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return { action: "budget", budget: Number.NaN };
    return { action: "budget", budget: Math.floor(parsed) };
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
          : state.status === "budget-limited"
            ? "Goal budget-limited"
            : "Goal dropped";
  const budget = state.tokenBudget !== undefined ? ` / ${state.tokenBudget}` : "";
  const lines = [
    `${label}: ${state.objective}`,
    `rounds ${state.rounds}/${state.maxRounds}, stalls ${state.stalls}, tokens ${state.tokensUsed}${budget}, time ${Math.round(state.timeUsedSeconds)}s`,
  ];
  if (state.reason) lines.push(`reason: ${state.reason}`);
  return lines.join("\n");
}

export function goalFooterText(state: GoalState | undefined): string | undefined {
  if (!state) return undefined;
  if (state.status === "active") {
    const budget = state.tokenBudget !== undefined ? `/${state.tokenBudget}` : "";
    return `goal ${state.rounds}/${state.maxRounds} ${state.tokensUsed}${budget}`;
  }
  if (state.status === "paused") return `goal paused (${state.rounds}/${state.maxRounds})`;
  if (state.status === "complete") return "goal complete";
  if (state.status === "budget-limited") return "goal budget-limited";
  return undefined;
}
