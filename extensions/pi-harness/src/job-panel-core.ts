import { isActiveJobStatus, type JobRecord, type JobStatus } from "./job-registry.ts";
import { formatElapsed } from "./subagent-panel-core.ts";
import { sanitizeLine, sanitizeTerminalText } from "./terminal-text.ts";

export interface JobRow {
  id: string;
  glyph: string;
  label: string;
  stats: string;
  active: boolean;
}

export function statusGlyph(status: JobStatus): string {
  switch (status) {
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

export function jobLabel(record: JobRecord): string {
  if (record.label && record.label.trim()) return sanitizeLine(record.label.trim());
  return sanitizeLine(record.command.split("\n")[0].trim());
}

export function formatJobStats(record: JobRecord, now: number): string {
  const parts: string[] = [];
  if (record.status === "queued") parts.push("queued");
  const start = record.runningAt ?? record.startedAt;
  parts.push(formatElapsed(start, record.endedAt, now));
  if (record.exitCode !== undefined && record.exitCode !== null) parts.push(`exit ${record.exitCode}`);
  if (record.status === "timed_out") parts.push("timed out");
  if (record.status === "aborted") parts.push("aborted");
  return parts.join(" · ");
}

export function filterJobs(records: JobRecord[], activeOnly: boolean): JobRecord[] {
  if (!activeOnly) return records;
  return records.filter((record) => isActiveJobStatus(record.status));
}

export function buildJobRows(
  records: JobRecord[],
  options: { activeOnly: boolean; now: number },
): JobRow[] {
  return filterJobs(records, options.activeOnly).map((record) => ({
    id: record.id,
    glyph: statusGlyph(record.status),
    label: jobLabel(record),
    stats: formatJobStats(record, options.now),
    active: isActiveJobStatus(record.status),
  }));
}

export function buildJobDetailLines(record: JobRecord, maxOutputBytes?: number): string[] {
  const lines: string[] = [];
  const stdout = sanitizeTerminalText(record.stdout).trimEnd();
  const stderr = sanitizeTerminalText(record.stderr).trimEnd();
  if (stdout) for (const line of stdout.split("\n")) lines.push(line);
  if (stderr) {
    if (lines.length > 0) lines.push("");
    lines.push("[stderr]");
    for (const line of stderr.split("\n")) lines.push(line);
  }
  if (lines.length === 0) lines.push("(no output)");
  if (record.outputTruncated) {
    lines.push("");
    lines.push(`(output truncated${maxOutputBytes ? ` at ${maxOutputBytes} bytes` : ""})`);
  }
  return lines;
}
