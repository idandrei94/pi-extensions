import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import type { HarnessConfig } from "./config.ts";
import { frameLines } from "./panel-frame.ts";
import {
  activeJobCount,
  getJob,
  isActiveJobStatus,
  listJobs,
  onJobsChanged,
  type JobRecord,
} from "./job-registry.ts";
import {
  buildJobDetailLines,
  buildJobRows,
  filterJobs,
  formatJobStats,
  jobLabel,
  statusGlyph,
} from "./job-panel-core.ts";

const OVERLAY_OPTIONS = {
  anchor: "center" as const,
  width: "80%",
  maxHeight: "70%",
  margin: 1,
};

class JobPanelComponent implements Component {
  private readonly theme: any;
  private readonly tui: any;
  private readonly done: (result: any) => void;
  private readonly maxOutputBytes: number;
  private mode: "list" | "detail" = "list";
  private activeOnly = true;
  private selected = 0;
  private detailId?: string;
  private scrollTop = 0;
  private cachedWidth?: number;
  private cachedLines?: string[];
  private readonly unsubscribe: () => void;
  private readonly tick: ReturnType<typeof setInterval>;

  constructor(options: { theme: any; tui: any; done: (result: any) => void; maxOutputBytes: number }) {
    this.theme = options.theme;
    this.tui = options.tui;
    this.done = options.done;
    this.maxOutputBytes = options.maxOutputBytes;
    this.unsubscribe = onJobsChanged(() => {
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

  private currentRecords(): JobRecord[] {
    return filterJobs(listJobs(), this.activeOnly);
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
    const total = listJobs().length;
    const active = activeJobCount();
    const filterLabel = this.activeOnly ? "show all" : "show active";
    const lines: string[] = [
      truncateToWidth(`Jobs  ${active} active · ${total} total  [ctrl+a ${filterLabel}]`, width),
      theme.fg("dim", "─".repeat(Math.max(1, width))),
    ];
    if (records.length === 0) {
      lines.push(theme.fg("dim", this.activeOnly ? "No active jobs." : "No jobs."));
    } else {
      const now = Date.now();
      const rows = buildJobRows(records, { activeOnly: this.activeOnly, now });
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
    lines.push(theme.fg("dim", "↑↓ select  enter output  x abort  ctrl+a filter  esc close"));
    return lines;
  }

  private renderDetail(width: number): string[] {
    const theme = this.theme;
    const record = this.detailId ? getJob(this.detailId) : undefined;
    if (!record) {
      this.mode = "list";
      this.detailId = undefined;
      return this.renderList(width);
    }
    const now = Date.now();
    const lines: string[] = [
      truncateToWidth(theme.bold(`${statusGlyph(record.status)} ${jobLabel(record)}`), width),
      truncateToWidth(theme.fg("dim", formatJobStats(record, now)), width),
      theme.fg("dim", "─".repeat(Math.max(1, width))),
    ];
    const body = buildJobDetailLines(record, this.maxOutputBytes);
    const visible = this.visibleRows(5);
    const maxScroll = Math.max(0, body.length - visible);
    this.scrollTop = Math.max(0, Math.min(this.scrollTop, maxScroll));
    const slice = body.slice(this.scrollTop, this.scrollTop + visible);
    if (slice.length === 0) lines.push(theme.fg("dim", "(no output)"));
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
      this.mode === "detail" && this.detailId ? getJob(this.detailId) : this.currentRecords()[this.selected];
    if (!record || !isActiveJobStatus(record.status) || !record.abort) return;
    record.abort();
    this.invalidate();
    this.tui?.requestRender?.();
  }
}

async function openPanelTui(ctx: any, maxOutputBytes: number): Promise<void> {
  let component: JobPanelComponent | undefined;
  await ctx.ui.custom(
    (tui: any, theme: any, _kb: any, done: (result: any) => void) => {
      component = new JobPanelComponent({
        theme,
        tui,
        done: (result) => {
          component?.dispose();
          done(result);
        },
        maxOutputBytes,
      });
      return component;
    },
    { overlay: true, overlayOptions: OVERLAY_OPTIONS },
  );
}

async function openPanelRpc(ctx: any, maxOutputBytes: number): Promise<void> {
  const records = listJobs();
  if (records.length === 0) {
    ctx.ui.notify("No jobs.", "info");
    return;
  }
  const now = Date.now();
  const labels = records.map(
    (record, i) => `${i + 1}. ${statusGlyph(record.status)} ${record.id} ${record.command} · ${formatJobStats(record, now)}`,
  );
  const choice = await ctx.ui.select("Jobs", [...labels, "Close"]);
  if (!choice || choice === "Close") return;
  const index = labels.indexOf(choice);
  if (index < 0) return;
  const record = getJob(records[index].id);
  if (!record) return;
  const detail = buildJobDetailLines(record, maxOutputBytes);
  ctx.ui.notify(
    `${record.id} (${record.status}) ${record.command}\n${detail.length > 0 ? detail.join("\n") : "(no output)"}`,
    "info",
  );
  if (isActiveJobStatus(record.status) && record.abort) {
    const ok = await ctx.ui.confirm("Abort job?", `${record.id}: ${record.command}`);
    const current = getJob(record.id);
    if (ok && current && isActiveJobStatus(current.status)) current.abort?.();
  }
}

export function registerJobPanel(pi: ExtensionAPI, config: HarnessConfig): void {
  let lastCtx: any;

  const updateStatus = () => {
    if (!lastCtx?.hasUI) return;
    const active = activeJobCount();
    lastCtx.ui.setStatus("jobs", active > 0 ? `⠖ ${active} job${active > 1 ? "s" : ""}` : undefined);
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

  const unsubscribe = onJobsChanged(() => updateStatus());
  pi.on("session_shutdown", async () => {
    unsubscribe();
  });

  pi.registerCommand("jobs", {
    description: "List and inspect background jobs",
    handler: async (_args, ctx) => {
      lastCtx = ctx;
      if (ctx.mode === "tui" && ctx.hasUI) {
        await openPanelTui(ctx, config.jobs.maxOutputBytes);
        return;
      }
      await openPanelRpc(ctx, config.jobs.maxOutputBytes);
    },
  });
}
