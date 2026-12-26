/** Regex matching editor paste markers like `[paste #1 +20 lines]` or `[paste #2 1234 chars]`. */
export const PASTE_MARKER_REGEX = /\[paste #(\d+)( (\+\d+ lines|\d+ chars))?\]/g;

export interface PasteMarkerHit {
  id: number;
  /** Start offset of the marker in the text. */
  start: number;
  /** End offset of the marker in the text (exclusive). */
  end: number;
  marker: string;
}

export interface PasteExpansion {
  text: string;
  pastes: Map<number, string>;
  pasteCounter: number;
  cursorLine: number;
  cursorCol: number;
}

/** Find the valid paste marker that covers `offset`, if any. */
export function findMarkerAt(text: string, pastes: Map<number, string>, offset: number): PasteMarkerHit | null {
  for (const match of text.matchAll(PASTE_MARKER_REGEX)) {
    const id = Number.parseInt(match[1]!, 10);
    if (!pastes.has(id)) continue;
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (offset >= start && offset < end) return { id, start, end, marker: match[0] };
  }
  return null;
}

/** Expand one paste marker into its content, keeping the remaining markers valid. */
export function expandMarker(
  text: string,
  pastes: Map<number, string>,
  pasteCounter: number,
  hit: PasteMarkerHit,
): PasteExpansion | null {
  const content = pastes.get(hit.id);
  if (content === undefined) return null;

  // Keep remaining paste ids contiguous, matching the editor's backspace behavior.
  const remaining = new Map<number, string>();
  for (const [id, value] of pastes) {
    if (id === hit.id) continue;
    remaining.set(id > hit.id ? id - 1 : id, value);
  }

  // Renumber markers above the expanded id before inserting content so the
  // inserted content is never rewritten.
  const renumbered = text.replace(PASTE_MARKER_REGEX, (full, idGroup, suffixGroup) => {
    const id = Number.parseInt(idGroup, 10);
    if (id <= hit.id) return full;
    return `[paste #${id - 1}${suffixGroup ?? ""}]`;
  });

  // Renumbering can shift the target marker when a higher-id marker sits before
  // it, so locate it again by its unchanged text, nearest to the original spot.
  let targetStart = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = renumbered.indexOf(hit.marker); index !== -1; index = renumbered.indexOf(hit.marker, index + 1)) {
    const distance = Math.abs(index - hit.start);
    if (distance < bestDistance) {
      targetStart = index;
      bestDistance = distance;
    }
  }
  if (targetStart === -1) return null;

  // Neutralize marker-like text inside the inserted content so a later click
  // cannot treat it as a real marker.
  const safeContent = content.replace(/\[paste #/g, "[\u200bpaste #");
  const nextText = renumbered.slice(0, targetStart) + safeContent + renumbered.slice(targetStart + hit.marker.length);
  const cursorOffset = targetStart + safeContent.length;
  const normalizedPrefix = nextText
    .slice(0, cursorOffset)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, "    ");
  const beforeLines = normalizedPrefix.split("\n");
  const cursorLine = beforeLines.length - 1;
  const cursorCol = beforeLines[beforeLines.length - 1]!.length;

  return {
    text: nextText,
    pastes: remaining,
    pasteCounter: Math.max(0, pasteCounter - 1),
    cursorLine,
    cursorCol,
  };
}

/** Expand the paste marker at `offset` in the text. */
export function expandMarkerAt(
  text: string,
  pastes: Map<number, string>,
  pasteCounter: number,
  offset: number,
): PasteExpansion | null {
  const hit = findMarkerAt(text, pastes, offset);
  if (!hit) return null;
  return expandMarker(text, pastes, pasteCounter, hit);
}
