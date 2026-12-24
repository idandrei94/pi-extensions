import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";
import {
  aggregateUsage,
  cacheHitPercent,
  computeSpeeds,
  formatPercent,
  formatSpeed,
  formatTokens,
  type SpeedResult,
  type TelemetryLike,
  type UsageLike,
} from "./metrics-calc.ts";

interface TurnMetrics {
  index: number;
  usage: UsageLike & { reasoning?: number };
  speed: SpeedResult;
  model?: string;
  timestamp: number;
}

interface SubagentTotals {
  runs: number;
  completed: number;
  failed: number;
  usage: UsageLike & { reasoning: number; turns: number };
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function extractTelemetry(data: unknown): TelemetryLike | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, any>;
  const tf =
    (record.tensorfold && typeof record.tensorfold === "object" ? record.tensorfold : undefined) ??
    (record.choices?.[0]?.tensorfold && typeof record.choices[0].tensorfold === "object"
      ? record.choices[0].tensorfold
      : undefined);
  if (!tf) return undefined;
  return {
    tokensPerSecond: numberOrUndefined(tf.tokens_per_second),
    seconds: numberOrUndefined(tf.seconds),
    prefillSeconds: numberOrUndefined(tf.prefill_seconds),
    timeToFirstToken: numberOrUndefined(tf.time_to_first_token),
  };
}

function countImagesInMessages(messages: any[]): number {
  let count = 0;
  for (const message of messages) {
    const content = message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === "image") count++;
    }
  }
  return count;
}

function countImagesInContext(ctx: any): number {
  try {
    const entries = ctx.sessionManager.buildContextEntries?.() ?? [];
    let count = 0;
    for (const entry of entries) {
      if (Array.isArray(entry.messages)) count += countImagesInMessages(entry.messages);
      else if (entry.message) count += countImagesInMessages([entry.message]);
    }
    return count;
  } catch {
    return 0;
  }
}

function usageFromMessage(message: any): UsageLike & { reasoning?: number } {
  const u = message?.usage ?? {};
  return {
    input: u.input ?? 0,
    output: u.output ?? 0,
    cacheRead: u.cacheRead ?? 0,
    cacheWrite: u.cacheWrite ?? 0,
    reasoning: u.reasoning ?? 0,
    totalTokens: u.totalTokens ?? (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0),
  };
}

function emptySubagentTotals(): SubagentTotals {
  return {
    runs: 0,
    completed: 0,
    failed: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 0, turns: 0 },
  };
}

export function registerMetrics(pi: ExtensionAPI, config: HarnessConfig) {
  let turnUsages: UsageLike[] = [];
  let totalPrefillSeconds = 0;
  let totalDecodeSeconds = 0;
  let totalTtftMs = 0;
  let ttftSamples = 0;
  let lastTurn: TurnMetrics | undefined;
  let subagents: SubagentTotals = emptySubagentTotals();
  let currentTelemetry: TelemetryLike | undefined;
  let requestStartTime = 0;
  let firstTokenTime: number | undefined;
  let currentTurnIndex = 0;

  const resetTurnTracking = () => {
    currentTelemetry = undefined;
    requestStartTime = 0;
    firstTokenTime = undefined;
  };

  const totals = () => {
    const usage = aggregateUsage(turnUsages);
    const cacheHitPct = cacheHitPercent(usage.cacheRead, usage.input, usage.cacheWrite);
    const ppSpeed = totalPrefillSeconds > 0 ? usage.input / totalPrefillSeconds : 0;
    const tgSpeed = totalDecodeSeconds > 0 ? usage.output / totalDecodeSeconds : 0;
    return { usage, cacheHitPct, ppSpeed, tgSpeed };
  };

  const footerText = (ctx: any): string => {
    const { usage, cacheHitPct, ppSpeed, tgSpeed } = totals();
    const context = ctx.getContextUsage?.();
    const ctxPart = context?.tokens != null
      ? `ctx ${formatTokens(context.tokens)}/${formatTokens(context.contextWindow)} ${formatPercent(context.percent ?? 0)}`
      : "ctx n/a";
    const images = countImagesInContext(ctx);
    return [
      ctxPart,
      `cache ${formatPercent(cacheHitPct)}`,
      `PP ${formatSpeed(ppSpeed)}`,
      `TG ${formatSpeed(tgSpeed)}`,
      `↑${formatTokens(usage.input)} ↓${formatTokens(usage.output)} R${formatTokens(usage.cacheRead)}`,
      `img ${images}/${config.images.budget}`,
      subagents.runs > 0 ? `sub ${subagents.runs}` : undefined,
    ]
      .filter(Boolean)
      .join(" | ");
  };

  const turnFooterText = (): string | undefined => {
    if (!lastTurn) return undefined;
    return [
      `turn ${lastTurn.index}`,
      `↑${formatTokens(lastTurn.usage.input)} ↓${formatTokens(lastTurn.usage.output)} R${formatTokens(lastTurn.usage.cacheRead)}`,
      `cache ${formatPercent(lastTurn.speed.cacheHitPct)}`,
      `PP ${formatSpeed(lastTurn.speed.ppSpeed)}`,
      `TG ${formatSpeed(lastTurn.speed.tgSpeed)}`,
      lastTurn.speed.ttftMs > 0 ? `TTFT ${(lastTurn.speed.ttftMs / 1000).toFixed(2)}s` : undefined,
    ]
      .filter(Boolean)
      .join(" | ");
  };

  const updateFooter = (ctx: any) => {
    if (!config.metrics.enabled || !ctx.hasUI) return;
    ctx.ui.setStatus("metrics", footerText(ctx));
    ctx.ui.setStatus("metrics-turn", turnFooterText());
  };

  const reconstruct = (ctx: any) => {
    turnUsages = [];
    totalPrefillSeconds = 0;
    totalDecodeSeconds = 0;
    totalTtftMs = 0;
    ttftSamples = 0;
    lastTurn = undefined;
    subagents = emptySubagentTotals();
    const entries = ctx.sessionManager.getEntries?.() ?? [];
    let turnCounter = 0;
    for (const entry of entries) {
      if (entry.type === "message" && entry.message?.role === "assistant") {
        const usage = usageFromMessage(entry.message);
        if (usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0) {
          turnUsages.push(usage);
          turnCounter++;
          lastTurn = {
            index: turnCounter,
            usage,
            speed: computeSpeeds({ usage }),
            model: entry.message.model,
            timestamp: entry.message.timestamp ?? 0,
          };
        }
      } else if (entry.type === "usage" && entry.kind === "subagent" && entry.usage) {
        subagents.runs++;
        subagents.usage = aggregateUsage([
          subagents.usage,
          {
            input: entry.usage.input ?? 0,
            output: entry.usage.output ?? 0,
            cacheRead: entry.usage.cacheRead ?? 0,
            cacheWrite: entry.usage.cacheWrite ?? 0,
            reasoning: entry.usage.reasoning ?? 0,
            totalTokens: entry.usage.totalTokens ?? 0,
          },
        ]);
      }
    }
  };

  pi.on("session_start", async (_event, ctx) => {
    reconstruct(ctx);
    updateFooter(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    reconstruct(ctx);
    updateFooter(ctx);
  });

  pi.on("before_provider_request", async () => {
    resetTurnTracking();
    requestStartTime = Date.now();
  });

  pi.on("provider_stream_event", async (event) => {
    const telemetry = extractTelemetry(event.data);
    if (telemetry) currentTelemetry = telemetry;
  });

  pi.on("turn_start", async (event) => {
    currentTurnIndex = event.turnIndex;
  });

  pi.on("message_update", async (event) => {
    if (firstTokenTime !== undefined) return;
    const type = event.assistantMessageEvent?.type;
    if (type === "text_delta" || type === "thinking_delta" || type === "toolcall_delta") {
      firstTokenTime = Date.now();
    }
  });

  pi.on("message_end", async (event, ctx) => {
    if (event.message.role !== "assistant") return;
    const usage = usageFromMessage(event.message);
    if (usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0) return;
    const now = Date.now();
    const wallMs = requestStartTime > 0 ? now - requestStartTime : 0;
    const ttftMs = firstTokenTime !== undefined && requestStartTime > 0 ? firstTokenTime - requestStartTime : undefined;
    const speed = computeSpeeds({ usage, telemetry: currentTelemetry, wallMs, ttftMs });

    turnUsages.push(usage);
    if (speed.ppSpeed > 0 && usage.input > 0) totalPrefillSeconds += usage.input / speed.ppSpeed;
    if (speed.tgSpeed > 0 && usage.output > 0) totalDecodeSeconds += usage.output / speed.tgSpeed;
    if (speed.ttftMs > 0) {
      totalTtftMs += speed.ttftMs;
      ttftSamples++;
    }
    lastTurn = {
      index: currentTurnIndex || turnUsages.length,
      usage,
      speed,
      model: (event.message as any).model,
      timestamp: now,
    };
    resetTurnTracking();
    updateFooter(ctx);
  });

  pi.on("agent_settled", async (_event, ctx) => {
    updateFooter(ctx);
  });

  pi.on("session_compact", async (_event, ctx) => {
    updateFooter(ctx);
  });

  pi.events.on("subagents:usage", (record: any) => {
    if (!record?.usage) return;
    subagents.runs++;
    if (record.status === "completed") subagents.completed++;
    else if (record.status === "failed" || record.status === "aborted") subagents.failed++;
    const usage = record.usage;
    subagents.usage = aggregateUsage([
      subagents.usage,
      {
        input: usage.input ?? 0,
        output: usage.output ?? 0,
        cacheRead: usage.cacheRead ?? 0,
        cacheWrite: usage.cacheWrite ?? 0,
        reasoning: usage.reasoning ?? 0,
        totalTokens: usage.contextTokens ?? 0,
      },
    ]);
  });

  pi.registerCommand("metrics", {
    description: "Show session/turn usage, cache hit %, PP/TG speeds, images, and subagent usage",
    handler: async (args, ctx) => {
      if (args.trim().toLowerCase() === "clear") {
        if (ctx.hasUI) ctx.ui.setWidget("metrics-report", undefined);
        return;
      }
      const { usage, cacheHitPct, ppSpeed, tgSpeed } = totals();
      const context = ctx.getContextUsage?.();
      const images = countImagesInContext(ctx);
      const avgTtft = ttftSamples > 0 ? totalTtftMs / ttftSamples : 0;
      const lines: string[] = [
        "Session metrics",
        context?.tokens != null
          ? `Context: ${context.tokens.toLocaleString()} / ${context.contextWindow.toLocaleString()} tokens (${formatPercent(context.percent ?? 0)})`
          : "Context: unknown",
        `Images in context: ${images} / ${config.images.budget}`,
        `Turns: ${usage.turns}`,
        `Tokens: input ${usage.input.toLocaleString()} | output ${usage.output.toLocaleString()} | cacheRead ${usage.cacheRead.toLocaleString()} | cacheWrite ${usage.cacheWrite.toLocaleString()} | reasoning ${usage.reasoning.toLocaleString()} | total ${usage.totalTokens.toLocaleString()}`,
        `Cache hit: ${formatPercent(cacheHitPct)}`,
        `Overall PP: ${formatSpeed(ppSpeed)} (uncached input / prefill)`,
        `Overall TG: ${formatSpeed(tgSpeed)} (output / decode)`,
        avgTtft > 0 ? `Avg TTFT: ${(avgTtft / 1000).toFixed(2)}s` : "Avg TTFT: n/a",
      ];
      if (lastTurn) {
        const s = lastTurn.speed;
        lines.push(
          `Last turn (#${lastTurn.index}): input ${lastTurn.usage.input.toLocaleString()} | output ${lastTurn.usage.output.toLocaleString()} | cacheRead ${lastTurn.usage.cacheRead.toLocaleString()} | cache hit ${formatPercent(s.cacheHitPct)} | PP ${formatSpeed(s.ppSpeed)} | TG ${formatSpeed(s.tgSpeed)} | TTFT ${s.ttftMs > 0 ? (s.ttftMs / 1000).toFixed(2) + "s" : "n/a"} | wall ${s.wallMs > 0 ? (s.wallMs / 1000).toFixed(2) + "s" : "n/a"}`,
        );
      }
      if (subagents.runs > 0) {
        const su = subagents.usage;
        lines.push(
          `Subagents: ${subagents.runs} runs (${subagents.completed} completed, ${subagents.failed} failed), turns ${su.turns}, input ${su.input.toLocaleString()}, output ${su.output.toLocaleString()}, cacheRead ${su.cacheRead.toLocaleString()}, cache hit ${formatPercent(cacheHitPercent(su.cacheRead, su.input, su.cacheWrite))}`,
        );
      }
      const report = lines.join("\n");
      if (ctx.hasUI) {
        ctx.ui.setWidget("metrics-report", lines, { placement: "aboveEditor" });
        ctx.ui.notify("Metrics report shown above editor. Use /metrics clear to hide.", "info");
      } else {
        ctx.ui.notify(report, "info");
      }
    },
  });
}
