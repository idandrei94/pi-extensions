/**
 * Pure logic for `/btw`: one-shot side answers from the session context.
 *
 * Mirrors opencode's `session.generate` / `/btw`: send the session's system
 * prompt, history and tool declarations, append the question, run no tool loop,
 * and never mutate the session.
 */

import { sanitizeLine } from "./terminal-text.ts";

export const BTW_INSTRUCTIONS = [
  "The user is asking a quick side question about the conversation so far.",
  "Answer directly and concisely in markdown from what you already know.",
  "Do not call any tools and do not take any actions.",
].join(" ");

export interface BtwUserMessage {
  role: "user";
  content: Array<{ type: "text"; text: string }>;
  timestamp: number;
}

export interface BtwContextInput {
  /** LLM-shaped messages from the session projection (already converted). */
  messages: any[];
  /** Current chained system prompt. Ignored when the projection already starts with a system message. */
  systemPrompt?: string;
  /** Active tool declarations. Ignored when the projection already starts with a system message. */
  tools?: any[];
  question: string;
  now?: number;
}

export interface BtwContext {
  systemPrompt?: string;
  messages: any[];
  tools?: any[];
}

export function buildBtwUserMessage(question: string, now: number = Date.now()): BtwUserMessage {
  return {
    role: "user",
    content: [{ type: "text", text: `${BTW_INSTRUCTIONS}\n\n${question}` }],
    timestamp: now,
  };
}

/** Keep the most recent messages within a character budget (always at least one). */
export function truncateMessages(messages: any[], maxChars: number): any[] {
  let total = 0;
  const kept: any[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    const size = JSON.stringify(msg?.content ?? "").length;
    if (kept.length > 0 && total + size > maxChars) break;
    total += size;
    kept.push(msg);
  }
  return kept.reverse();
}

/**
 * Build the request context the way Pi's agent does: a projection that already
 * starts with a system message (compaction checkpoint or section patch) carries
 * the prompt and tool declarations itself, so do not prepend another one.
 */
export function buildBtwContext(input: BtwContextInput): BtwContext {
  const messages = [...input.messages, buildBtwUserMessage(input.question, input.now)];
  if (messages[0]?.role === "system") return { messages };
  return {
    systemPrompt: input.systemPrompt ?? "",
    messages,
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
  };
}

/** Text blocks of an assistant message, ignoring thinking and tool calls. */
export function extractAnswerText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n")
    .trim();
}

/** Keep a scroll offset inside the body. */
export function clampScroll(scrollTop: number, totalLines: number, visibleRows: number): number {
  const rows = Math.max(1, visibleRows);
  const max = Math.max(0, totalLines - rows);
  if (!Number.isFinite(scrollTop)) return 0;
  return Math.max(0, Math.min(Math.trunc(scrollTop), max));
}

/** Visible slice of the answer body. */
export function scrollWindow(lines: string[], scrollTop: number, visibleRows: number): string[] {
  const rows = Math.max(1, visibleRows);
  const top = clampScroll(scrollTop, lines.length, rows);
  return lines.slice(top, top + rows);
}

/** One-line preview of the question for the overlay header. */
export function questionPreview(question: string, max = 80): string {
  const line = sanitizeLine(question).replace(/\s+/g, " ").trim();
  const limit = Math.max(1, max);
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

/** Chrome lines around the answer body: header, top rule, bottom rule, footer. */
export const BTW_CHROME_LINES = 4;

export interface BtwViewTheme {
  fg(token: string, text: string): string;
  bold(text: string): string;
}

export interface BtwViewInput {
  width: number;
  visibleRows: number;
  question: string;
  bodyLines: string[];
  scrollTop: number;
  copied: boolean;
  theme: BtwViewTheme;
  truncate: (text: string, width: number) => string;
}

export interface BtwViewOutput {
  lines: string[];
  scrollTop: number;
}

/** Lay out the `/btw` overlay: header, rules, a window of the answer body, and a footer. */
export function renderBtwView(input: BtwViewInput): BtwViewOutput {
  const { width, theme, truncate } = input;
  const rows = Math.max(1, input.visibleRows);
  const top = clampScroll(input.scrollTop, input.bodyLines.length, rows);
  const rule = theme.fg("dim", "─".repeat(width));
  const header = truncate(
    ` ${theme.fg("accent", theme.bold("/btw"))} ${theme.fg("muted", questionPreview(input.question, Math.max(10, width - 9)))}`,
    width,
  );
  const body = scrollWindow(input.bodyLines, top, rows).map((line) => truncate(sanitizeLine(line), width));
  while (body.length < rows) body.push("");
  const total = input.bodyLines.length;
  const position = total > rows ? `${top + 1}–${Math.min(total, top + rows)} of ${total} · ` : "";
  const hints = input.copied
    ? theme.fg("success", "✓ copied") + theme.fg("dim", " · esc close")
    : theme.fg("dim", `${position}esc close · c copy · j/k ↑/↓ · PgUp/PgDn · g/G`);
  const footer = truncate(` ${hints}`, width);
  return { lines: [header, rule, ...body, rule, footer], scrollTop: top };
}
