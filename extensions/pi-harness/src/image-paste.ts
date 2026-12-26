import { createRequire } from "node:module";
import { getNativeClipboard } from "@earendil-works/pi-tui";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  addPendingImage,
  clearPendingImages,
  detectImageMime,
  extractImagesFromText,
  pendingImageIds,
  pendingPreviewLines,
  PREVIEW_COLS,
  PREVIEW_ROWS,
  previewRowsFor,
  renderThumbnail,
  syncPendingImages,
  tokenFor,
  type PendingImage,
} from "./image-paste-core.ts";

export {
  addPendingImage,
  clearPendingImages,
  pendingImageIds,
  pendingPreviewLines,
  syncPendingImages,
  tokenFor,
  type PendingImage,
};

function loadPhoton(): any | undefined {
  try {
    const req = createRequire(process.argv[1] ?? import.meta.url);
    return req("@silvia-odwyer/photon-node");
  } catch {
    return undefined;
  }
}

export async function readClipboardImage(): Promise<{
  data: string;
  mimeType: string;
  width: number;
  height: number;
  preview: string[];
} | null> {
  const bytes = await getNativeClipboard()?.getImage();
  if (!bytes || bytes.length === 0) return null;
  const mime = detectImageMime(bytes);
  if (!mime) return null;
  const photon = loadPhoton();
  if (!photon) {
    if (mime === "image/bmp") return null;
    return { data: Buffer.from(bytes).toString("base64"), mimeType: mime, width: 0, height: 0, preview: [] };
  }
  let img: any;
  try {
    img = photon.PhotonImage.new_from_byteslice(bytes);
  } catch {
    return null;
  }
  try {
    const width = img.get_width();
    const height = img.get_height();
    let finalBytes = bytes;
    let finalMime = mime;
    if (mime === "image/bmp") {
      finalBytes = img.get_bytes();
      finalMime = "image/png";
    }
    const raw = img.get_raw_pixels();
    const preview = renderThumbnail(raw, width, height, PREVIEW_COLS, previewRowsFor(width, height, PREVIEW_COLS));
    const data = Buffer.from(finalBytes).toString("base64");
    return { data, mimeType: finalMime, width, height, preview };
  } finally {
    img.free();
  }
}

export function registerImagePaste(pi: ExtensionAPI): void {
  pi.on("input", async (event, ctx) => {
    if (!event.text) return { action: "continue" };
    const { text, images } = extractImagesFromText(event.text);
    if (images.length === 0) {
      if (ctx.hasUI && pendingImageIds().length === 0) ctx.ui.setWidget("image-preview", undefined);
      return { action: "continue" };
    }
    if (ctx.hasUI) ctx.ui.setWidget("image-preview", undefined);
    clearPendingImages();
    return { action: "transform", text, images: [...(event.images ?? []), ...images] };
  });
}
