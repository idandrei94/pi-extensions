import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";
import {
  applyVerdict,
  buildNeedsUserNudge,
  buildNudgeMessage,
  buildReviewPrompt,
  computeStaticSignals,
  createLoopGuardState,
  extractSteps,
  isActionableVerdict,
  markReviewAttempt,
  parseVerdict,
  shouldRunReview,
  type LoopGuardState,
  type LoopVerdict,
  type StepRecord,
} from "./loop-guard-core.ts";
import {
  appendThinking,
  buildThinkingNudge,
  createThinkingLoopState,
  type ThinkingLoopState,
} from "./thinking-loop-core.ts";
import { rewriteStrixfoldPayload } from "./payload.ts";

export interface GoalView {
  objective: string;
  rounds: number;
  status: string;
}

export interface LoopGuardController {
  /** Awaited by the goal module at the end of a round. */
  checkRoundEnd(ctx: any): Promise<{ suppressContinuation: boolean }>;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

export function registerLoopGuard(
  pi: ExtensionAPI,
  config: HarnessConfig,
  getGoal: () => GoalView | undefined,
): LoopGuardController {
  const cfg = config.loopGuard;
  let state: LoopGuardState = createLoopGuardState();
  let thinkingState: ThinkingLoopState = createThinkingLoopState();
  let stepCounter = 0;
  let reviewInFlight = false;
  let reviewToken = 0;
  let reviewAbort: AbortController | undefined;

  const activeGoal = (): GoalView | undefined => {
    const goal = getGoal();
    return goal && goal.status === "active" ? goal : undefined;
  };

  const recentSteps = (ctx: any): StepRecord[] => {
    const branch = ctx.sessionManager?.getBranch?.() ?? ctx.sessionManager?.getEntries?.() ?? [];
    const recent = branch.slice(-200);
    const messages = recent.filter((entry: any) => entry?.type === "message").map((entry: any) => entry.message);
    return extractSteps(messages, cfg.windowSteps);
  };

  const modelForReview = (ctx: any): any | undefined => {
    const registry = ctx.modelRegistry;
    if (!registry) return undefined;
    const wanted = cfg.llmModel;
    const slash = wanted.indexOf("/");
    const providerId = slash > 0 ? wanted.slice(0, slash) : "";
    const modelId = slash > 0 ? wanted.slice(slash + 1) : wanted;
    if (providerId && typeof registry.find === "function") {
      const found = registry.find(providerId, modelId);
      if (found) return found;
    }
    if (typeof registry.getAll === "function") {
      const all = registry.getAll();
      const found = all.find((model: any) => model?.id === modelId);
      if (found) return found;
    }
    return ctx.model;
  };

  const runReview = async (
    ctx: any,
    objective: string,
    steps: StepRecord[],
    signals: ReturnType<typeof computeStaticSignals>,
  ): Promise<LoopVerdict | null> => {
    const model = modelForReview(ctx);
    if (!model || !ctx.modelRegistry?.complete) return null;
    const { systemPrompt, userPrompt } = buildReviewPrompt(objective, steps, signals);
    const controller = new AbortController();
    reviewAbort = controller;
    const timeout = setTimeout(() => controller.abort(), cfg.llmTimeoutMs);
    try {
      const response = await ctx.modelRegistry.complete(
        model,
        {
          systemPrompt,
          messages: [{ role: "user", content: [{ type: "text", text: userPrompt }], timestamp: Date.now() }],
        },
        {
          maxTokens: cfg.llmMaxTokens,
          signal: controller.signal,
          cacheRetention: "none",
          sessionId: `loop-guard-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          onPayload: (payload: unknown) =>
            rewriteStrixfoldPayload(payload, config.provider.wireModelId, config.provider.sampling),
        },
      );
      if (response?.stopReason === "error" || response?.stopReason === "aborted") return null;
      return parseVerdict(contentText(response?.content));
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      if (reviewAbort === controller) reviewAbort = undefined;
    }
  };

  const sendNudge = (ctx: any, text: string): void => {
    if (!ctx.isIdle()) {
      pi.sendUserMessage(text, { deliverAs: "steer" });
    } else {
      pi.sendUserMessage(text);
    }
  };

  const handleVerdict = (ctx: any, verdict: LoopVerdict, objective: string, round: number, step: number): void => {
    state = applyVerdict(state, verdict, round, step);
    if (!isActionableVerdict(verdict)) return;
    if (verdict.status === "progressing") return;
    if (verdict.status === "looping" || verdict.status === "stuck") {
      sendNudge(ctx, buildNudgeMessage(verdict, objective, state.warnings));
      return;
    }
    sendNudge(ctx, buildNeedsUserNudge());
  };

  // Mid-generation check on streaming thinking. Catches loops inside a single
  // turn, even when no tool calls or rounds are involved.
  pi.on("message_update", async (event, ctx) => {
    const goal = activeGoal();
    if (!goal) return;
    const delta = event.assistantMessageEvent;
    if (delta?.type !== "thinking_delta") return;
    const result = appendThinking(thinkingState, delta.delta ?? "", cfg.thinkingLoop);
    thinkingState = result.state;
    if (!result.fire || !result.sample) return;
    sendNudge(ctx, buildThinkingNudge(result.sample, goal.objective));
  });

  // Mid-round check on each assistant step that made tool calls.
  pi.on("message_end", async (event, ctx) => {
    const goal = activeGoal();
    if (!goal) return;
    const message = event.message as any;
    if (message?.role !== "assistant") return;
    const blocks = Array.isArray(message.content) ? message.content : [];
    if (!blocks.some((block: any) => block?.type === "toolCall")) return;

    stepCounter++;
    if (reviewInFlight) return;

    const steps = recentSteps(ctx);
    const signals = computeStaticSignals(steps);
    const decision = shouldRunReview(state, signals, cfg, goal.rounds, stepCounter);
    if (!decision.run) return;

    reviewInFlight = true;
    const token = ++reviewToken;
    const round = goal.rounds;
    const step = stepCounter;
    state = markReviewAttempt(state, step, round, decision.reason);
    void runReview(ctx, goal.objective, steps, signals)
      .then((verdict) => {
        if (!verdict) return;
        const currentGoal = activeGoal();
        if (!currentGoal) return;
        handleVerdict(ctx, verdict, currentGoal.objective, currentGoal.rounds, step);
      })
      .catch(() => {})
      .finally(() => {
        if (reviewToken === token) reviewInFlight = false;
      });
  });

  const checkRoundEnd = async (ctx: any): Promise<{ suppressContinuation: boolean }> => {
    const goal = activeGoal();
    if (!goal) return { suppressContinuation: false };
    if (reviewInFlight) return { suppressContinuation: false };

    const steps = recentSteps(ctx);
    const signals = computeStaticSignals(steps);
    const decision = shouldRunReview(state, signals, cfg, goal.rounds, stepCounter);
    if (!decision.run) return { suppressContinuation: false };

    reviewInFlight = true;
    const token = ++reviewToken;
    state = markReviewAttempt(state, stepCounter, goal.rounds, decision.reason);
    let verdict: LoopVerdict | null = null;
    try {
      verdict = await runReview(ctx, goal.objective, steps, signals);
    } finally {
      if (reviewToken === token) reviewInFlight = false;
    }
    if (!verdict) return { suppressContinuation: false };

    const currentGoal = activeGoal();
    if (!currentGoal) return { suppressContinuation: false };

    if (verdict.status === "progressing" || !isActionableVerdict(verdict)) {
      state = applyVerdict(state, verdict, currentGoal.rounds, stepCounter);
      return { suppressContinuation: false };
    }

    // A nudge already went out mid-round; let the normal continuation run.
    if (state.lastNudgeRound === currentGoal.rounds) {
      state = { ...state, lastVerdict: verdict.status };
      return { suppressContinuation: false };
    }

    state = applyVerdict(state, verdict, currentGoal.rounds, stepCounter);
    if (verdict.status === "looping" || verdict.status === "stuck") {
      pi.sendUserMessage(buildNudgeMessage(verdict, currentGoal.objective, state.warnings));
    } else {
      pi.sendUserMessage(buildNeedsUserNudge());
    }
    return { suppressContinuation: true };
  };

  const reset = () => {
    state = createLoopGuardState();
    thinkingState = createThinkingLoopState();
    stepCounter = 0;
    reviewToken++;
    reviewInFlight = false;
    reviewAbort?.abort();
    reviewAbort = undefined;
  };

  pi.on("agent_start", async () => {
    thinkingState = createThinkingLoopState();
  });
  pi.on("session_start", async () => reset());
  pi.on("session_tree", async () => reset());
  pi.on("session_shutdown", async () => {
    reviewAbort?.abort();
    reviewAbort = undefined;
  });

  return { checkRoundEnd };
}
