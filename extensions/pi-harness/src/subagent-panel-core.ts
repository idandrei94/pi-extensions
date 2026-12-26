import { formatTokens } from "./metrics-calc.ts";
import { isActiveSubagentStatus, type SubagentRecord, type SubagentStatus } from "./subagent-registry.ts";
import { sanitizeLine } from "./terminal-text.ts";

export interface AgentRow {
  id: string;
  glyph: string;
  label: string;
  stats: string;
  active: boolean;
}

export function statusGlyph(status: SubagentStatus): string {
  switch (status) {
    case "pending":
      return "·";
    case "queued":
      return "⏳";
    case "running":
      return "●";
    case "completed":
      return "✓";
    case "failed":
      return "✕";
    case "aborted":
      return "■";
    case "timed_out":
      return "⏱";
    default:
      return "·";
  }
}

export function formatElapsed(startedAt: number, endedAt: number | undefined, now: number): string {
  const end = endedAt ?? now;
  const seconds = Math.max(0, Math.floor((end - startedAt) / 1000));
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function formatAgentStats(record: SubagentRecord, now: number): string {
  const parts: string[] = [];
  if (record.usage?.turns) parts.push(`${record.usage.turns} turn${record.usage.turns > 1 ? "s" : ""}`);
  const input = record.usage?.input ?? 0;
  const output = record.usage?.output ?? 0;
  if (input || output) parts.push(`↑${formatTokens(input)} ↓${formatTokens(output)}`);
  parts.push(formatElapsed(record.runningAt ?? record.startedAt, record.endedAt, now));
  if (record.model) parts.push(record.model);
  return parts.join(" · ");
}

export function filterSubagents(records: SubagentRecord[], activeOnly: boolean): SubagentRecord[] {
  if (!activeOnly) return records;
  return records.filter((record) => isActiveSubagentStatus(record.status));
}

export function buildAgentRows(
  records: SubagentRecord[],
  options: { activeOnly: boolean; now: number },
): AgentRow[] {
  return filterSubagents(records, options.activeOnly).map((record) => ({
    id: record.id,
    glyph: statusGlyph(record.status),
    label: sanitizeLine(`${record.agent}: ${record.task}`),
    stats: formatAgentStats(record, options.now),
    active: isActiveSubagentStatus(record.status),
  }));
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

export function summarizeArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const record = args as Record<string, unknown>;
  const keys = ["command", "path", "file_path", "pattern", "query", "url"];
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.replace(/\s+/g, " ").trim().slice(0, 80);
  }
  const first = Object.values(record).find((value) => typeof value === "string" && value.trim());
  return typeof first === "string" ? first.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

/** Compact activity: tool calls, tool results, and the final text (no thinking). */
export function buildDetailLines(record: SubagentRecord): string[] {
  const lines: string[] = [];
  const messages = Array.isArray(record.messages) ? record.messages : [];
  let finalText = "";
  for (const message of messages) {
    if (message?.role === "assistant") {
      const blocks = Array.isArray(message.content) ? message.content : [];
      const text = blocks
        .filter((block: any) => block?.type === "text")
        .map((block: any) => block.text ?? "")
        .join(" ")
        .trim();
      if (text) finalText = text;
      for (const block of blocks) {
        if (block?.type === "toolCall") {
          const summary = summarizeArgs(block.arguments);
          lines.push(`→ ${block.name}${summary ? `(${summary})` : ""}`);
        }
      }
    } else if (message?.role === "toolResult") {
      const snippet = contentText(message.content).replace(/\s+/g, " ").trim().slice(0, 120);
      const name = message.toolName ?? "tool";
      lines.push(`← ${name}${snippet ? `: ${snippet}` : ""}`);
    }
  }
  if (finalText) {
    lines.push("");
    lines.push("Final:");
    for (const line of finalText.split("\n")) lines.push(line);
  }
  return lines.map(sanitizeLine);
}
