import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import type { HarnessConfig } from "./config.ts";
import type { ImageTransform } from "./images.ts";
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

class AnalyticsPanel implements Component {
  private readonly box: Box;
  private readonly theme: any;

  constructor(theme: any) {
    this.theme = theme;
    this.box = new Box(1, 1, (text: string) => theme.bg("customMessageBg", text));
  }

  setLines(lines: string[]): void {
    this.box.clear();
    for (const line of lines) this.box.addChild(new Text(line, 0, 0));
    this.box.invalidate();
  }

  render(width: number): string[] {
    const innerWidth = Math.max(1, width - 2);
    const lines = this.box.render(innerWidth);
    const border = (text: string) => this.theme.fg("dim", text);
    const top = border("█".repeat(width));
    const bottom = border("█".repeat(width));
    const body = lines.map((line) => border("█") + line + border("█"));
    return [top, ...body, bottom];
  }

  invalidate(): void {
    this.box.invalidate();
  }

  handleInput(_data: string): void {
    // Non-capturing overlay: the editor keeps keyboard focus.
  }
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

function countImagesInContext(ctx: any, images?: ImageTransform): number {
  try {
    const messages = ctx.sessionManager.buildSessionProjection?.()?.messages ?? [];
    if (images) return images.effectiveImageCount(messages);
    return countImagesInMessages(messages);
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

function latestGoal(ctx: any): any {
  const entries = ctx.sessionManager?.getBranch?.() ?? ctx.sessionManager?.getEntries?.() ?? [];
  let goal: any;
  for (const entry of entries) {
    if (entry.type === "custom" && entry.customType === "goal-state") {
      const data = entry.data as any;
      goal = data?.goal ?? data;
    }
  }
  return goal;
}

const CONTEXT_BAR_WIDTH = 36;
const DEFAULT_COMPACTION_RESERVE_TOKENS = 16384;

/** Resolve the compaction reserve for the active model: model override, then global, then Pi default. */
function resolveReserveTokens(pi: ExtensionAPI, model: any): number {
  try {
    const settings = pi.getSettings?.() as any;
    const compaction = settings?.compaction;
    if (!compaction) return DEFAULT_COMPACTION_RESERVE_TOKENS;
    const key = model?.provider && model?.id ? `${model.provider}/${model.id}` : undefined;
    const override = key ? compaction.modelOverrides?.[key] : undefined;
    if (typeof override?.reserveTokens === "number") return override.reserveTokens;
    if (typeof compaction.reserveTokens === "number") return compaction.reserveTokens;
    return DEFAULT_COMPACTION_RESERVE_TOKENS;
  } catch {
    return DEFAULT_COMPACTION_RESERVE_TOKENS;
  }
}

/** Render a context fill bar with a marker at the compaction threshold. */
function renderContextBar(
  tokens: number,
  contextWindow: number,
  reserveTokens: number,
  width: number,
  color: (name: string, text: string) => string,
): string {
  const ratio = Math.min(1, Math.max(0, tokens / contextWindow));
  const filled = Math.min(width, Math.max(0, Math.round(ratio * width)));
  const markerRatio = Math.min(1, Math.max(0, (contextWindow - reserveTokens) / contextWindow));
  const marker = Math.min(width - 1, Math.max(0, Math.round(markerRatio * width)));
  let out = "";
  for (let i = 0; i < width; i++) {
    if (i === marker) out += color("warning", "│");
    else if (i < filled) out += color("accent", "█");
    else out += color("dim", "░");
  }
  return out;
}

export function registerMetrics(pi: ExtensionAPI, config: HarnessConfig, images?: ImageTransform) {
  let turnUsages: UsageLike[] = [];
  let totalPrefillSeconds = 0;
  let totalDecodeSeconds = 0;
  let speedInputTokens = 0;
  let speedOutputTokens = 0;
  let totalTtftMs = 0;
  let ttftSamples = 0;
  let lastTurn: TurnMetrics | undefined;
  let subagents: SubagentTotals = emptySubagentTotals();
  let currentTelemetry: TelemetryLike | undefined;
  let requestStartTime = 0;
  let firstTokenTime: number | undefined;
  let currentTurnIndex = 0;

  let panelComponent: AnalyticsPanel | undefined;
  let panelTui: any;
  let panelDone: (() => void) | undefined;
  let panelHandle: any;
  let panelTheme: any;
  let lastCtx: any;

  const resetTurnTracking = () => {
    currentTelemetry = undefined;
    requestStartTime = 0;
    firstTokenTime = undefined;
  };

  const totals = () => {
    const usage = aggregateUsage(turnUsages);
    const cacheHitPct = cacheHitPercent(usage.cacheRead, usage.input, usage.cacheWrite);
    // Only turns with real timing data contribute to the speed averages, so
    // historical turns loaded without telemetry do not inflate PP/TG.
    const ppSpeed = totalPrefillSeconds > 0 ? speedInputTokens / totalPrefillSeconds : 0;
    const tgSpeed = totalDecodeSeconds > 0 ? speedOutputTokens / totalDecodeSeconds : 0;
    return { usage, cacheHitPct, ppSpeed, tgSpeed };
  };

  const buildPanelLines = (ctx: any, theme: any): string[] => {
    const { usage, cacheHitPct, ppSpeed, tgSpeed } = totals();
    const context = ctx.getContextUsage?.();
    const contextText =
      context?.tokens != null
        ? `${formatTokens(context.tokens)} / ${formatTokens(context.contextWindow)} (${formatPercent(context.percent ?? 0)})`
        : "n/a";
    const imageCount = countImagesInContext(ctx, images);
    const model = ctx.model ? `${ctx.model.id} · ${ctx.thinkingLevel ?? "?"}` : "n/a";
    const avgTtft = ttftSamples > 0 ? totalTtftMs / ttftSamples : 0;
    const goal = latestGoal(ctx);

    const label = (text: string) => theme.fg("muted", text.padEnd(10));
    const value = (text: string) => theme.fg("text", text);
    const accent = (text: string) => theme.fg("accent", text);

    const lines: string[] = [];
    lines.push(theme.bold(accent("Analytics")));
    lines.push(label("Model") + value(model));
    lines.push(label("Context") + value(contextText));
    if (context?.tokens != null && context.contextWindow > 0) {
      const reserveTokens = resolveReserveTokens(pi, ctx.model);
      lines.push(
        " ".repeat(10) + renderContextBar(context.tokens, context.contextWindow, reserveTokens, CONTEXT_BAR_WIDTH, (name, text) => theme.fg(name, text)),
      );
    }
    lines.push(label("Images") + value(`${imageCount} / ${config.images.budget}`));
    lines.push(label("Turns") + value(String(usage.turns)));
    lines.push(
      label("Tokens") + value(`input ${formatTokens(usage.input)} · output ${formatTokens(usage.output)}`),
    );
    lines.push(
      label("Cache") +
        value(`read ${formatTokens(usage.cacheRead)} · write ${formatTokens(usage.cacheWrite)} · hit ${formatPercent(cacheHitPct)}`),
    );
    lines.push(
      label("Reasoning") + value(`${formatTokens(usage.reasoning)} · total ${formatTokens(usage.totalTokens)}`),
    );
    lines.push(label("Speed") + value(`PP ${formatSpeed(ppSpeed)} · TG ${formatSpeed(tgSpeed)}`));
    lines.push(label("TTFT") + value(avgTtft > 0 ? `${(avgTtft / 1000).toFixed(2)}s` : "n/a"));

    if (lastTurn) {
      const s = lastTurn.speed;
      lines.push(accent(`Last turn #${lastTurn.index}`));
      lines.push(`  ${label("input")}${value(formatTokens(lastTurn.usage.input))}`);
      lines.push(`  ${label("output")}${value(formatTokens(lastTurn.usage.output))}`);
      lines.push(
        `  ${label("cache")}${value(`read ${formatTokens(lastTurn.usage.cacheRead)} · hit ${formatPercent(s.cacheHitPct)}`)}`,
      );
      lines.push(
        `  ${label("speed")}${value(`PP ${formatSpeed(s.ppSpeed)} · TG ${formatSpeed(s.tgSpeed)}`)}`,
      );
      lines.push(
        `  ${label("timing")}${value(`TTFT ${s.ttftMs > 0 ? `${(s.ttftMs / 1000).toFixed(2)}s` : "n/a"} · wall ${s.wallMs > 0 ? `${(s.wallMs / 1000).toFixed(2)}s` : "n/a"}`)}`,
      );
    }

    if (subagents.runs > 0) {
      const su = subagents.usage;
      lines.push(accent("Subagents"));
      lines.push(`  ${value(`${subagents.runs} runs (${subagents.completed} ok, ${subagents.failed} fail)`)}`);
      lines.push(
        `  ${label("input")}${value(formatTokens(su.input))}`,
      );
      lines.push(
        `  ${label("output")}${value(formatTokens(su.output))}`,
      );
      lines.push(
        `  ${label("cache")}${value(`read ${formatTokens(su.cacheRead)} · hit ${formatPercent(cacheHitPercent(su.cacheRead, su.input, su.cacheWrite))}`)}`,
      );
    }

    if (goal) {
      lines.push(
        label("Goal") + value(`${goal.status} ${goal.rounds} rounds · ${formatTokens(goal.tokensUsed)} tok`),
      );
      if (goal.reason) lines.push(`  ${theme.fg("dim", truncateToWidth(String(goal.reason), 42))}`);
    } else {
      lines.push(label("Goal") + value("none"));
    }

    return lines.map((line) => truncateToWidth(line, 46));
  };

  const updateShortcutStatus = (ctx: any) => {
    if (!ctx.hasUI) return;
    let text = "ctrl+alt+a analytics";
    if (panelHandle) {
      if (panelHandle.isHidden()) text = "ctrl+alt+a show analytics";
      else if (panelHandle.getBounds?.()) text = "ctrl+alt+a hide analytics";
    }
    ctx.ui.setStatus("analytics", text);
  };

  const ensurePanel = (ctx: any) => {
    if (!config.metrics.enabled || ctx.mode !== "tui" || !ctx.hasUI) return;
    if (panelComponent) return;
    lastCtx = ctx;
    void ctx.ui.custom(
      (tui: any, theme: any, _kb: any, done: () => void) => {
        panelTui = tui;
        panelDone = done;
        panelTheme = theme;
        panelComponent = new AnalyticsPanel(theme);
        panelComponent.setLines(buildPanelLines(ctx, theme));
        return panelComponent;
      },
      {
        overlay: true,
        overlayOptions: {
          anchor: "top-right",
          width: 50,
          maxHeight: "80%",
          margin: { top: 1, right: 1 },
          nonCapturing: true,
          visible: (w: number, h: number) => w >= 130 && h >= 24,
        },
        onHandle: (handle: any) => {
          panelHandle = handle;
          updateShortcutStatus(ctx);
        },
      },
    );
  };

  const togglePanel = (ctx: any, forceHidden?: boolean): boolean => {
    if (ctx.mode !== "tui" || !ctx.hasUI) return false;
    ensurePanel(ctx);
    if (!panelHandle) {
      ctx.ui.notify("Analytics panel is not available in this terminal size.", "info");
      return false;
    }
    const hidden = forceHidden ?? !panelHandle.isHidden();
    panelHandle.setHidden(hidden);
    updateShortcutStatus(ctx);
    ctx.ui.notify(hidden ? "Analytics panel hidden." : "Analytics panel shown.", "info");
    return true;
  };

  const updatePanel = (ctx: any) => {
    if (!config.metrics.enabled) return;
    lastCtx = ctx;
    if (ctx.mode !== "tui" || !ctx.hasUI) return;
    ensurePanel(ctx);
    if (panelComponent && panelTheme) {
      panelComponent.setLines(buildPanelLines(ctx, panelTheme));
      panelComponent.invalidate();
      panelTui?.requestRender?.();
    }
    updateShortcutStatus(ctx);
  };

  const reconstruct = (ctx: any) => {
    turnUsages = [];
    totalPrefillSeconds = 0;
    totalDecodeSeconds = 0;
    speedInputTokens = 0;
    speedOutputTokens = 0;
    totalTtftMs = 0;
    ttftSamples = 0;
    lastTurn = undefined;
    subagents = emptySubagentTotals();
    const entries = ctx.sessionManager.getBranch?.() ?? ctx.sessionManager.getEntries?.() ?? [];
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
    if (ctx.hasUI) {
      // Clear the old footer status keys from earlier versions.
      ctx.ui.setStatus("metrics", undefined);
      ctx.ui.setStatus("metrics-turn", undefined);
    }
    updatePanel(ctx);
    if (ctx.mode === "tui" && ctx.hasUI) {
      ensurePanel(ctx);
      updateShortcutStatus(ctx);
    }
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setStatus("analytics", undefined);
    if (panelDone) {
      try {
        panelDone();
      } catch {}
    }
    panelDone = undefined;
    panelComponent = undefined;
    panelTui = undefined;
    panelHandle = undefined;
    panelTheme = undefined;
  });

  pi.on("session_tree", async (_event, ctx) => {
    reconstruct(ctx);
    updatePanel(ctx);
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
    if (speed.ppSpeed > 0 && usage.input > 0) {
      totalPrefillSeconds += usage.input / speed.ppSpeed;
      speedInputTokens += usage.input;
    }
    if (speed.tgSpeed > 0 && usage.output > 0) {
      totalDecodeSeconds += usage.output / speed.tgSpeed;
      speedOutputTokens += usage.output;
    }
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
    updatePanel(ctx);
  });

  pi.on("agent_settled", async (_event, ctx) => {
    updatePanel(ctx);
  });

  pi.on("session_compact", async (_event, ctx) => {
    updatePanel(ctx);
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
    if (lastCtx) updatePanel(lastCtx);
  });

  pi.events.on("goal:changed", () => {
    if (lastCtx) updatePanel(lastCtx);
  });

  pi.registerShortcut("ctrl+alt+a", {
    description: "Toggle analytics panel",
    handler: async (ctx) => {
      togglePanel(ctx);
    },
  });

  pi.registerCommand("metrics", {
    description: "Toggle the analytics panel (TUI) or show the metrics report (RPC)",
    handler: async (args, ctx) => {
      const command = args.trim().toLowerCase();
      if (ctx.mode === "tui" && ctx.hasUI) {
        if (command === "clear") togglePanel(ctx, true);
        else togglePanel(ctx);
        return;
      }

      if (command === "clear") {
        if (ctx.hasUI) ctx.ui.setWidget("metrics-report", undefined);
        return;
      }
      const { usage, cacheHitPct, ppSpeed, tgSpeed } = totals();
      const context = ctx.getContextUsage?.();
      const imageCount = countImagesInContext(ctx, images);
      const avgTtft = ttftSamples > 0 ? totalTtftMs / ttftSamples : 0;
      const lines: string[] = [
        "Session metrics",
        context?.tokens != null
          ? `Context: ${context.tokens.toLocaleString()} / ${context.contextWindow.toLocaleString()} tokens (${formatPercent(context.percent ?? 0)})`
          : "Context: unknown",
        `Images in context: ${imageCount} / ${config.images.budget}`,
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
