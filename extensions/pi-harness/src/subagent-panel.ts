import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import type { HarnessConfig } from "./config.ts";
import { frameLines } from "./panel-frame.ts";
import {
  activeSubagentCount,
  getSubagent,
  isActiveSubagentStatus,
  listSubagents,
  onSubagentsChanged,
  type SubagentRecord,
} from "./subagent-registry.ts";
import {
  buildAgentRows,
  buildDetailLines,
  filterSubagents,
  formatAgentStats,
  statusGlyph,
} from "./subagent-panel-core.ts";
import { sanitizeLine } from "./terminal-text.ts";

const OVERLAY_OPTIONS = {
  anchor: "center" as const,
  width: "80%",
  maxHeight: "70%",
  margin: 1,
};

class SubagentPanelComponent implements Component {
  private readonly theme: any;
  private readonly tui: any;
  private readonly done: (result: any) => void;
  private mode: "list" | "detail" = "list";
  private activeOnly = true;
  private selected = 0;
  private detailId?: string;
  private scrollTop = 0;
  private cachedWidth?: number;
  private cachedLines?: string[];
  private readonly unsubscribe: () => void;
  private readonly tick: ReturnType<typeof setInterval>;

  constructor(options: { theme: any; tui: any; done: (result: any) => void }) {
    this.theme = options.theme;
    this.tui = options.tui;
    this.done = options.done;
    this.unsubscribe = onSubagentsChanged(() => {
      this.invalidate();
      this.tui?.requestRender?.();
    });
    this.tick = setInterval(() => {
      this.invalidate();
      this.tui?.requestRender?.();
    }, 1000);
  }

  dispose(): void {
    this.unsubscribe();
    clearInterval(this.tick);
  }

  invalidate(): void {
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }

  private visibleRows(chromeLines: number): number {
    const rows = this.tui?.terminal?.rows ?? 24;
    const maxHeight = Math.max(6, Math.min(Math.floor(rows * 0.7), rows - 2));
    // 2 border rows + 2 padding rows.
    return Math.max(1, maxHeight - chromeLines - 4);
  }

  private currentRecords(): SubagentRecord[] {
    return filterSubagents(listSubagents(), this.activeOnly);
  }

  render(width: number): string[] {
    if (this.cachedLines && this.cachedWidth === width) return this.cachedLines;
    const innerWidth = Math.max(1, width - 4);
    const lines = this.mode === "detail" ? this.renderDetail(innerWidth) : this.renderList(innerWidth);
    const padded = lines.map((line) => truncateToWidth(line, innerWidth, "...", true));
    this.cachedWidth = width;
    this.cachedLines = frameLines(padded, width, (text: string) => this.theme.fg("dim", text), { padding: 1 });
    return this.cachedLines;
  }

  private renderList(width: number): string[] {
    const theme = this.theme;
    const records = this.currentRecords();
    const total = listSubagents().length;
    const active = activeSubagentCount();
    const filterLabel = this.activeOnly ? "show all" : "show active";
    const lines: string[] = [
      truncateToWidth(`Subagents  ${active} active · ${total} total  [ctrl+a ${filterLabel}]`, width),
      theme.fg("dim", "─".repeat(Math.max(1, width))),
    ];
    if (records.length === 0) {
      lines.push(theme.fg("dim", this.activeOnly ? "No active subagents." : "No subagents."));
    } else {
      const now = Date.now();
      const rows = buildAgentRows(records, { activeOnly: this.activeOnly, now });
      if (this.selected >= rows.length) this.selected = rows.length - 1;
      if (this.selected < 0) this.selected = 0;
      const visible = this.visibleRows(4);
      const start = Math.max(0, Math.min(this.selected - Math.floor(visible / 2), rows.length - visible));
      const slice = rows.slice(start, start + visible);
      slice.forEach((row, index) => {
        const selected = start + index === this.selected;
        const prefix = selected ? "› " : "  ";
        const stats = row.stats ? `  ${theme.fg("dim", row.stats)}` : "";
        const line = `${prefix}${row.glyph} ${row.label}${stats}`;
        lines.push(truncateToWidth(selected ? theme.bold(line) : line, width));
      });
    }
    lines.push(theme.fg("dim", "─".repeat(Math.max(1, width))));
    lines.push(theme.fg("dim", "↑↓ select  enter open  x abort  ctrl+a filter  esc close"));
    return lines;
  }

  private renderDetail(width: number): string[] {
    const theme = this.theme;
    const record = this.detailId ? getSubagent(this.detailId) : undefined;
    if (!record) {
      this.mode = "list";
      this.detailId = undefined;
      return this.renderList(width);
    }
    const now = Date.now();
    const lines: string[] = [
      truncateToWidth(
        theme.bold(`${statusGlyph(record.status)} ${sanitizeLine(record.agent)}: ${sanitizeLine(record.task.split("\n")[0])}`),
        width,
      ),
      truncateToWidth(theme.fg("dim", formatAgentStats(record, now)), width),
      theme.fg("dim", "─".repeat(Math.max(1, width))),
    ];
    const body = buildDetailLines(record);
    const visible = this.visibleRows(5);
    const maxScroll = Math.max(0, body.length - visible);
    this.scrollTop = Math.max(0, Math.min(this.scrollTop, maxScroll));
    const slice = body.slice(this.scrollTop, this.scrollTop + visible);
    if (slice.length === 0) lines.push(theme.fg("dim", "(no activity yet)"));
    for (const line of slice) lines.push(truncateToWidth(line, width));
    lines.push(theme.fg("dim", "─".repeat(Math.max(1, width))));
    lines.push(theme.fg("dim", "↑↓ scroll  x abort  esc back"));
    return lines;
  }

  handleInput(data: string): void {
    if (this.mode === "detail") {
      if (matchesKey(data, "escape") || data === "q") {
        this.mode = "list";
        this.detailId = undefined;
        this.scrollTop = 0;
        this.invalidate();
        this.tui?.requestRender?.();
        return;
      }
      if (matchesKey(data, "up") || data === "k") {
        this.scrollTop = Math.max(0, this.scrollTop - 1);
        this.invalidate();
        this.tui?.requestRender?.();
        return;
      }
      if (matchesKey(data, "down") || data === "j") {
        this.scrollTop += 1;
        this.invalidate();
        this.tui?.requestRender?.();
        return;
      }
      if (data === "x") {
        this.abortSelected();
        return;
      }
      return;
    }
    if (matchesKey(data, "escape") || data === "q") {
      this.done(undefined);
      return;
    }
    if (matchesKey(data, "up") || data === "k") {
      this.selected = Math.max(0, this.selected - 1);
      this.invalidate();
      this.tui?.requestRender?.();
      return;
    }
    if (matchesKey(data, "down") || data === "j") {
      this.selected += 1;
      this.invalidate();
      this.tui?.requestRender?.();
      return;
    }
    if (matchesKey(data, "enter") || data === "\r" || data === "\n") {
      const record = this.currentRecords()[this.selected];
      if (record) {
        this.mode = "detail";
        this.detailId = record.id;
        this.scrollTop = 0;
        this.invalidate();
        this.tui?.requestRender?.();
      }
      return;
    }
    if (data === "x") {
      this.abortSelected();
      return;
    }
    if (matchesKey(data, "ctrl+a")) {
      this.activeOnly = !this.activeOnly;
      this.selected = 0;
      this.invalidate();
      this.tui?.requestRender?.();
      return;
    }
  }

  private abortSelected(): void {
    const record =
      this.mode === "detail" && this.detailId ? getSubagent(this.detailId) : this.currentRecords()[this.selected];
    if (!record || !isActiveSubagentStatus(record.status) || !record.abort) return;
    record.abort();
    this.invalidate();
    this.tui?.requestRender?.();
  }
}

async function openPanelTui(ctx: any): Promise<void> {
  let component: SubagentPanelComponent | undefined;
  await ctx.ui.custom(
    (tui: any, theme: any, _kb: any, done: (result: any) => void) => {
      component = new SubagentPanelComponent({
        theme,
        tui,
        done: (result) => {
          component?.dispose();
          done(result);
        },
      });
      return component;
    },
    { overlay: true, overlayOptions: OVERLAY_OPTIONS },
  );
}

async function openPanelRpc(ctx: any): Promise<void> {
  const records = listSubagents();
  if (records.length === 0) {
    ctx.ui.notify("No subagents.", "info");
    return;
  }
  const now = Date.now();
  const labels = records.map(
    (record, i) =>
      `${i + 1}. ${statusGlyph(record.status)} ${record.agent}: ${record.task} · ${formatAgentStats(record, now)}`,
  );
  const choice = await ctx.ui.select("Subagents", [...labels, "Close"]);
  if (!choice || choice === "Close") return;
  const index = labels.indexOf(choice);
  if (index < 0) return;
  const record = getSubagent(records[index].id);
  if (!record) return;
  const detail = buildDetailLines(record);
  ctx.ui.notify(
    `${record.agent}: ${record.task}\n${detail.length > 0 ? detail.join("\n") : "(no activity yet)"}`,
    "info",
  );
  if (isActiveSubagentStatus(record.status) && record.abort) {
    const ok = await ctx.ui.confirm("Abort subagent?", `${record.agent}: ${record.task}`);
    const current = getSubagent(record.id);
    if (ok && current && isActiveSubagentStatus(current.status)) current.abort?.();
  }
}

export function registerSubagentPanel(pi: ExtensionAPI, _config: HarnessConfig): void {
  let lastCtx: any;

  const updateStatus = () => {
    if (!lastCtx?.hasUI) return;
    const active = activeSubagentCount();
    lastCtx.ui.setStatus("subagents", active > 0 ? `⠖ ${active} agent${active > 1 ? "s" : ""}` : undefined);
  };

  pi.on("session_start", async (_event, ctx) => {
    lastCtx = ctx;
    updateStatus();
  });
  pi.on("agent_start", async (_event, ctx) => {
    lastCtx = ctx;
    updateStatus();
  });
  pi.on("tool_result", async (_event, ctx) => {
    lastCtx = ctx;
    updateStatus();
  });

  const unsubscribe = onSubagentsChanged(() => updateStatus());
  pi.on("session_shutdown", async () => {
    unsubscribe();
  });

  pi.registerCommand("agents", {
    description: "List and inspect subagents",
    handler: async (_args, ctx) => {
      lastCtx = ctx;
      if (ctx.mode === "tui" && ctx.hasUI) {
        await openPanelTui(ctx);
        return;
      }
      await openPanelRpc(ctx);
    },
  });
}
