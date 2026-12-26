import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { convertToLlm, copyToClipboard, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, matchesKey, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import {
  BTW_CHROME_LINES,
  buildBtwContext,
  clampScroll,
  extractAnswerText,
  questionPreview,
  renderBtwView,
  truncateMessages,
} from "./btw-core.ts";
import type { HarnessConfig } from "./config.ts";
import type { ImageTransform } from "./images.ts";
import { frameLines } from "./panel-frame.ts";
import { rewriteStrixfoldPayload } from "./payload.ts";
import { sanitizeLine } from "./terminal-text.ts";

const OVERLAY_OPTIONS = {
  anchor: "center" as const,
  width: "80%",
  maxHeight: "70%",
  margin: 1,
};

function activeToolDeclarations(pi: ExtensionAPI): Array<{ name: string; description: string; parameters: unknown }> {
  const active = new Set(pi.getActiveTools?.() ?? []);
  const all = pi.getAllTools?.() ?? [];
  return all
    .filter((tool) => active.has(tool.name))
    .map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }));
}

function overlayMaxHeight(rows: number): number {
  // The view renders at least 9 rows (4 chrome + 4 frame + 1 body).
  return Math.max(9, Math.min(Math.floor(rows * 0.7), rows - 2));
}

export class BtwAnswerView implements Component {
  private readonly question: string;
  private readonly answer: string;
  private readonly theme: any;
  private readonly tui: any;
  private readonly done: (result: string | undefined) => void;
  private readonly markdown: Markdown;
  private readonly maxHeight: number;
  private scrollTop = 0;
  private copied = false;
  private bodyLines: string[] = [];
  private cachedWidth?: number;
  private cachedLines?: string[];

  constructor(options: {
    question: string;
    answer: string;
    theme: any;
    tui: any;
    done: (result: string | undefined) => void;
  }) {
    this.question = options.question;
    this.answer = options.answer;
    this.theme = options.theme;
    this.tui = options.tui;
    this.done = options.done;
    this.markdown = new Markdown(options.answer, 1, 0, getMarkdownTheme());
    this.maxHeight = overlayMaxHeight(options.tui?.terminal?.rows ?? 24);
  }

  private visibleRows(): number {
    // 2 border rows + 2 padding rows.
    return Math.max(1, this.maxHeight - BTW_CHROME_LINES - 4);
  }

  private invalidateCache(): void {
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }

  private copy(): void {
    void copyToClipboard(this.answer)
      .then(() => {
        this.copied = true;
        this.invalidateCache();
        this.tui?.requestRender?.();
      })
      .catch(() => {
        this.copied = false;
        this.invalidateCache();
        this.tui?.requestRender?.();
      });
  }

  private scrollBy(delta: number): void {
    this.scrollTop = clampScroll(this.scrollTop + delta, this.bodyLines.length, this.visibleRows());
    this.invalidateCache();
    this.tui?.requestRender?.();
  }

  private scrollTo(target: number): void {
    this.scrollTop = clampScroll(target, this.bodyLines.length, this.visibleRows());
    this.invalidateCache();
    this.tui?.requestRender?.();
  }

  render(width: number): string[] {
    if (this.cachedLines && this.cachedWidth === width) return this.cachedLines;

    const innerWidth = Math.max(1, width - 4);
    this.bodyLines = this.markdown.render(innerWidth);
    const view = renderBtwView({
      width: innerWidth,
      visibleRows: this.visibleRows(),
      question: this.question,
      bodyLines: this.bodyLines,
      scrollTop: this.scrollTop,
      copied: this.copied,
      theme: this.theme,
      truncate: truncateToWidth,
    });
    this.scrollTop = view.scrollTop;
    const padded = view.lines.map((line) => truncateToWidth(line, innerWidth, "...", true));
    this.cachedWidth = width;
    this.cachedLines = frameLines(padded, width, (text: string) => this.theme.fg("dim", text), { padding: 1 });
    return this.cachedLines;
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape") || data === "q") {
      this.done(undefined);
      return;
    }
    if (data === "c") {
      this.copy();
      return;
    }
    if (matchesKey(data, "up") || data === "k") {
      this.scrollBy(-1);
    } else if (matchesKey(data, "down") || data === "j") {
      this.scrollBy(1);
    } else if (matchesKey(data, "pageup")) {
      this.scrollBy(-this.visibleRows());
    } else if (matchesKey(data, "pagedown") || matchesKey(data, "space")) {
      this.scrollBy(this.visibleRows());
    } else if (matchesKey(data, "home") || data === "g") {
      this.scrollTo(0);
    } else if (matchesKey(data, "end") || data === "G") {
      this.scrollTo(Number.MAX_SAFE_INTEGER);
    }
  }

  invalidate(): void {
    this.invalidateCache();
    this.markdown.invalidate();
  }
}

export function registerBtw(pi: ExtensionAPI, config: HarnessConfig, images?: ImageTransform) {
  let inFlight = false;
  pi.registerCommand("btw", {
    description: "Ask a side question about the conversation without adding it to the session",
    handler: async (args, ctx) => {
      if (inFlight) {
        ctx.ui.notify("/btw is already running.", "info");
        return;
      }
      inFlight = true;
      try {
        const isTui = ctx.mode === "tui" && ctx.hasUI;
        if (ctx.hasUI) ctx.ui.setWidget("btw-answer", undefined);

        let question = args.trim();
        if (!question) {
          if (!ctx.hasUI) {
            ctx.ui.notify("Usage: /btw <question>", "warning");
            return;
          }
          const input = await ctx.ui.input("/btw", "Ask anything");
          question = (input ?? "").trim();
        }
        if (!question) return;

        const model = ctx.model;
        if (!model || !ctx.modelRegistry?.complete) {
          ctx.ui.notify("No model available for /btw.", "error");
          return;
        }

        ctx.ui.setStatus("btw", "⋯ /btw");
        try {
        const projection = ctx.sessionManager.buildSessionProjection();
        // Apply the same image eviction and grid preprocessing the agent loop
        // applies in its `context` hook, so /btw sends the same prefix and stays
        // under the image budget. Clone first: the projection holds references to
        // the session's stored messages.
        const messages = structuredClone(projection.messages);
        if (images) await images.transform(messages);
        const llmMessages = truncateMessages(convertToLlm(messages), 400_000);
        const context = buildBtwContext({
          messages: llmMessages,
          systemPrompt: ctx.getSystemPrompt(),
          tools: activeToolDeclarations(pi),
          question,
        });

        // complete() bypasses the agent loop's before_provider_request hook, so apply
        // the StrixFold payload rewrite (wire model id, sampling, no tool_choice) here.
        const providerId = config.provider.id;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 120000);
        let response;
        try {
          response = await ctx.modelRegistry.complete(model, context, {
            maxTokens: Math.min(model.maxTokens ?? 4096, 4096),
            cacheRetention: "none",
            sessionId: ctx.sessionManager.getSessionId(),
            signal: controller.signal,
            onPayload: (payload: unknown) =>
              model?.provider === providerId
                ? rewriteStrixfoldPayload(payload, config.provider.wireModelId, config.provider.sampling)
                : payload,
          });
        } finally {
          clearTimeout(timeout);
        }

        if (response?.stopReason === "error" || response?.stopReason === "aborted") {
          ctx.ui.notify(`/btw failed: ${response.errorMessage ?? response.stopReason}`, "error");
          return;
        }

        const answer = extractAnswerText(response?.content);
        if (!answer) {
          ctx.ui.notify("/btw got no text back (the model may have tried to call a tool).", "warning");
          return;
        }

        if (isTui) {
          await ctx.ui.custom<string | undefined>(
            (tui: any, theme: any, _keybindings: any, done: (result: string | undefined) => void) =>
              new BtwAnswerView({ question, answer, theme, tui, done }),
            { overlay: true, overlayOptions: OVERLAY_OPTIONS },
          );
        } else if (ctx.hasUI) {
          // RPC mode: custom() returns undefined, so show the answer as a widget instead.
          ctx.ui.setWidget(
            "btw-answer",
            [`/btw ${questionPreview(question)}`, "", ...answer.split("\n").map(sanitizeLine)],
            { placement: "aboveEditor" },
          );
          ctx.ui.notify("/btw answer shown above editor.", "info");
        } else {
          ctx.ui.notify(sanitizeLine(answer), "info");
        }
        } catch (error) {
          ctx.ui.notify(`/btw failed: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
      } finally {
        ctx.ui.setStatus("btw", undefined);
        inFlight = false;
      }
    },
  });
}
