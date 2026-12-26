/**
 * Wrap inner lines in a solid block border, matching the analytics panel.
 * Callers render the inner content at `width - 2` so the framed lines are
 * exactly `width` columns wide.
 */
export function frameLines(
  lines: string[],
  width: number,
  border: (text: string) => string,
): string[] {
  const safeWidth = Math.max(1, width);
  const top = border("█".repeat(safeWidth));
  const bottom = border("█".repeat(safeWidth));
  const body = lines.map((line) => border("█") + line + border("█"));
  return [top, ...body, bottom];
}
