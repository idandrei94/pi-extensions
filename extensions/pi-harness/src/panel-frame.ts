/**
 * Wrap inner lines in a solid block border, matching the analytics panel.
 * Callers render the inner content at `width - 2 - 2 * padding` so the framed
 * lines are exactly `width` columns wide.
 */
export interface FrameOptions {
  /** Blank rows and space columns between the border and the content. */
  padding?: number;
}

export function frameLines(
  lines: string[],
  width: number,
  border: (text: string) => string,
  options: FrameOptions = {},
): string[] {
  const safeWidth = Math.max(1, width);
  const maxPad = Math.max(0, Math.floor((safeWidth - 2) / 2));
  const pad = Math.min(Math.max(0, Math.trunc(options.padding ?? 0)), maxPad);
  const borderRow = border("█".repeat(safeWidth));
  const blankRow = border("█" + " ".repeat(Math.max(0, safeWidth - 2)) + "█");
  const gutter = " ".repeat(pad);
  const body: string[] = [];
  const canPad = pad > 0 && safeWidth >= 2;
  if (canPad) body.push(blankRow);
  for (const line of lines) body.push(border("█") + gutter + line + gutter + border("█"));
  if (canPad) body.push(blankRow);
  return [borderRow, ...body, borderRow];
}
