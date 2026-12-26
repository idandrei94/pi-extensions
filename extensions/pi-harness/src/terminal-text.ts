/**
 * Terminal text sanitizing. Untrusted text (commands, task prompts, tool output,
 * model answers, settings values) must never reach the terminal raw: ANSI
 * escape sequences can clear the screen, set the title, or hide the cursor, and
 * lone carriage returns overwrite the frame.
 */

const ANSI_PATTERN =
  /(?:\x1b\[[0-?]*[ -/]*[@-~])|(?:\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))|(?:\x1b[ -/]*[@-~])|(?:\x9b[0-?]*[ -/]*[@-~])/g;

const CONTROL_PATTERN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

export interface SanitizeOptions {
  /** Keep `\n` in the output. Default: true. */
  keepNewlines?: boolean;
}

/** Remove ANSI escape sequences (CSI, OSC, and other ESC sequences). */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

/**
 * Remove ANSI sequences and C0/C1 control characters. Tabs and lone carriage
 * returns become spaces. Newlines are kept unless `keepNewlines` is false.
 */
export function sanitizeTerminalText(text: string, options: SanitizeOptions = {}): string {
  const keepNewlines = options.keepNewlines ?? true;
  let out = stripAnsi(text).replace(/\r\n/g, "\n").replace(/\r/g, keepNewlines ? "\n" : " ");
  out = out.replace(/\t/g, " ");
  if (!keepNewlines) out = out.replace(/\n/g, " ");
  return out.replace(CONTROL_PATTERN, "");
}

/** Single-line sanitize: no newlines, no tabs, no control characters. */
export function sanitizeLine(text: string): string {
  return sanitizeTerminalText(text, { keepNewlines: false });
}
