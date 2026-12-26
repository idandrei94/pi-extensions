export interface PendingImage {
  id: number;
  data: string;
  mimeType: string;
  width: number;
  height: number;
  preview: string[];
}


const pending = new Map<number, PendingImage>();
// Images whose token left the editor are kept here so an undo can restore them.
const detached = new Map<number, PendingImage>();
let nextId = 1;

export const PREVIEW_COLS = 48;
export const PREVIEW_ROWS = 4;
export const PREVIEW_MAX_ROWS = 12;

/** Pick a row count that keeps the image aspect ratio, capped for a tiny preview. */
export function previewRowsFor(width: number, height: number, cols: number): number {
  if (width <= 0 || height <= 0) return PREVIEW_ROWS;
  const rows = Math.round((cols * height) / (2 * width));
  return Math.max(1, Math.min(PREVIEW_MAX_ROWS, rows));
}

export function tokenFor(id: number): string {
  return `[Image #${id}]`;
}

function hasToken(text: string, id: number): boolean {
  return new RegExp(`\\[Image #${id}\\](?!\\d)`).test(text);
}

export function pendingImageIds(): number[] {
  return [...pending.keys()];
}

export function clearPendingImages(): void {
  pending.clear();
  detached.clear();
}

export function syncPendingImages(text: string): void {
  for (const id of [...pending.keys()]) {
    if (!hasToken(text, id)) {
      detached.set(id, pending.get(id)!);
      pending.delete(id);
    }
  }
  for (const id of [...detached.keys()]) {
    if (hasToken(text, id)) {
      pending.set(id, detached.get(id)!);
      detached.delete(id);
    }
  }
}

export function pendingPreviewLines(): string[] {
  const lines: string[] = [];
  let first = true;
  for (const image of pending.values()) {
    if (!first) lines.push("");
    first = false;
    lines.push(...image.preview);
  }
  return lines;
}

export function extractImagesFromText(text: string): {
  text: string;
  images: { type: "image"; data: string; mimeType: string }[];
} {
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  let out = text;
  const seen = new Set<number>();
  const orderedIds: number[] = [];
  for (const match of text.matchAll(/\[Image #(\d+)\]/g)) {
    const id = Number.parseInt(match[1]!, 10);
    if (seen.has(id)) continue;
    if (!pending.has(id) && !detached.has(id)) continue;
    seen.add(id);
    orderedIds.push(id);
  }
  for (const id of orderedIds) {
    const image = pending.get(id) ?? detached.get(id)!;
    images.push({ type: "image", data: image.data, mimeType: image.mimeType });
    out = out.split(tokenFor(id)).join("");
  }
  return { text: out.trim(), images };
}

export function addPendingImage(image: {
  data: string;
  mimeType: string;
  width: number;
  height: number;
  preview: string[];
}): PendingImage {
  const id = nextId++;
  const entry: PendingImage = { id, ...image };
  pending.set(id, entry);
  return entry;
}

export function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  return null;
}

export function renderThumbnail(raw: Uint8Array, width: number, height: number, cols: number, rows: number): string[] {
  const targetW = cols;
  const targetH = rows * 2;
  const pixels: [number, number, number][] = [];
  for (let ty = 0; ty < targetH; ty++) {
    for (let tx = 0; tx < targetW; tx++) {
      const x0 = Math.floor((tx * width) / targetW);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / targetW));
      const y0 = Math.floor((ty * height) / targetH);
      const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / targetH));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1 && y < height; y++) {
        for (let x = x0; x < x1 && x < width; x++) {
          const i = (y * width + x) * 4;
          r += raw[i]; g += raw[i + 1]; b += raw[i + 2]; n++;
        }
      }
      pixels.push(n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0]);
    }
  }
  const lines: string[] = [];
  for (let row = 0; row < rows; row++) {
    let line = "";
    for (let col = 0; col < cols; col++) {
      const top = pixels[(row * 2) * cols + col];
      const bottom = pixels[(row * 2 + 1) * cols + col];
      line += `\x1b[38;2;${top[0]};${top[1]};${top[2]}m\x1b[48;2;${bottom[0]};${bottom[1]};${bottom[2]}m▀\x1b[0m`;
    }
    lines.push(line);
  }
  return lines;
}
