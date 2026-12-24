import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface ForkPoint {
  index: number;
  entryId: string;
  role: "user" | "assistant";
  preview: string;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => {
      if (block?.type === "text" && typeof block.text === "string") return block.text;
      if (block?.type === "image") return "[image]";
      if (block?.type === "toolCall") return `${block.name}(...)`;
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

function preview(text: string, max = 80): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function collectForkPoints(ctx: any): ForkPoint[] {
  const branch = ctx.sessionManager.getBranch?.() ?? ctx.sessionManager.getEntries?.() ?? [];
  const points: ForkPoint[] = [];
  for (const entry of branch) {
    if (entry.type !== "message") continue;
    const role = entry.message?.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = extractText(entry.message.content);
    if (role === "assistant" && !text.trim()) continue;
    points.push({
      index: points.length + 1,
      entryId: entry.id,
      role,
      preview: preview(text || "(empty)"),
    });
  }
  return points;
}

function labelFor(point: ForkPoint): string {
  return `${point.index}. ${point.role}: ${point.preview}`;
}

export function registerFork(pi: ExtensionAPI) {
  pi.registerCommand("fork-at", {
    description: "Fork the session from any user message or assistant turn",
    handler: async (args, ctx) => {
      const points = collectForkPoints(ctx);
      if (points.length === 0) {
        ctx.ui.notify("Nothing to fork from yet.", "warning");
        return;
      }

      let point: ForkPoint | undefined;
      const arg = args.trim();
      if (arg) {
        const numeric = Number(arg);
        if (Number.isInteger(numeric) && numeric >= 1 && numeric <= points.length) {
          point = points[numeric - 1];
        } else {
          point = points.find((p) => p.entryId === arg || p.entryId.startsWith(arg));
        }
        if (!point) {
          ctx.ui.notify(`No fork point matches "${arg}". Use /fork-at without arguments to pick one.`, "error");
          return;
        }
      } else {
        const labels = points.map(labelFor);
        const selected = await ctx.ui.select("Fork from which point?", labels);
        if (!selected) return;
        point = points[labels.indexOf(selected)];
      }
      if (!point) return;

      let position: "before" | "at" = "at";
      if (point.role === "user") {
        const choice = await ctx.ui.select("Fork position", [
          "Fork before this message (edit prompt)",
          "Fork at this message (keep it)",
        ]);
        if (!choice) return;
        position = choice.startsWith("Fork before") ? "before" : "at";
      }

      try {
        const result = await ctx.fork(point.entryId, {
          position,
          withSession: async (newCtx: any) => {
            newCtx.ui.notify(`Forked from ${point!.role} #${point!.index}`, "info");
          },
        });
        if (result.cancelled) ctx.ui.notify("Fork cancelled.", "info");
      } catch (error) {
        ctx.ui.notify(`Fork failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  pi.registerCommand("rewind", {
    description: "Rewind the session tree to a user message or assistant turn",
    handler: async (args, ctx) => {
      const points = collectForkPoints(ctx);
      if (points.length === 0) {
        ctx.ui.notify("Nothing to rewind to yet.", "warning");
        return;
      }
      let point: ForkPoint | undefined;
      const arg = args.trim();
      if (arg) {
        const numeric = Number(arg);
        if (Number.isInteger(numeric) && numeric >= 1 && numeric <= points.length) {
          point = points[numeric - 1];
        } else {
          point = points.find((p) => p.entryId === arg || p.entryId.startsWith(arg));
        }
        if (!point) {
          ctx.ui.notify(`No rewind point matches "${arg}".`, "error");
          return;
        }
      } else {
        const labels = points.map(labelFor);
        const selected = await ctx.ui.select("Rewind to which point?", labels);
        if (!selected) return;
        point = points[labels.indexOf(selected)];
      }
      if (!point) return;

      try {
        await ctx.waitForIdle();
        const result = await ctx.navigateTree(point.entryId, { summarize: false });
        if (result.cancelled) {
          ctx.ui.notify("Rewind cancelled.", "info");
          return;
        }
        if (point.role === "user") {
          const entry = ctx.sessionManager.getEntry(point.entryId);
          const text = entry?.type === "message" ? extractText(entry.message.content) : "";
          if (text) ctx.ui.setEditorText(text);
        }
        ctx.ui.notify(`Rewound to ${point.role} #${point.index}`, "info");
      } catch (error) {
        ctx.ui.notify(`Rewind failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
}
