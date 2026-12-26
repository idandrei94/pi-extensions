import test from "node:test";
import assert from "node:assert/strict";
import {
  addPendingImage,
  clearPendingImages,
  detectImageMime,
  extractImagesFromText,
  pendingImageIds,
  pendingPreviewLines,
  previewRowsFor,
  renderThumbnail,
  syncPendingImages,
  tokenFor,
} from "../extensions/pi-harness/src/image-paste-core.ts";

test("pending images get tokens and can be extracted from text", () => {
  clearPendingImages();
  const img = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p1"] });
  assert.equal(tokenFor(img.id), "[Image #1]");
  const result = extractImagesFromText(`look at ${tokenFor(img.id)} please`);
  assert.equal(result.text, "look at  please");
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].mimeType, "image/png");
  clearPendingImages();
});

test("syncPendingImages drops images whose token left the text", () => {
  clearPendingImages();
  const img = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p1"] });
  syncPendingImages(`keep ${tokenFor(img.id)}`);
  assert.deepEqual(pendingImageIds(), [img.id]);
  syncPendingImages("token removed");
  assert.deepEqual(pendingImageIds(), []);
  clearPendingImages();
});

test("pendingPreviewLines separates previews with a blank line", () => {
  clearPendingImages();
  addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["a", "b"] });
  addPendingImage({ data: "BBBB", mimeType: "image/png", width: 10, height: 10, preview: ["c"] });
  assert.deepEqual(pendingPreviewLines(), ["a", "b", "", "c"]);
  clearPendingImages();
});

test("detectImageMime recognizes common formats", () => {
  assert.equal(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectImageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), "image/gif");
  assert.equal(detectImageMime(new Uint8Array([0x42, 0x4d, 0x00, 0x00])), "image/bmp");
  assert.equal(detectImageMime(new Uint8Array([1, 2, 3, 4])), null);
});

test("renderThumbnail produces half-block lines", () => {
  const raw = new Uint8Array(4 * 4 * 4).fill(255);
  const lines = renderThumbnail(raw, 4, 4, 2, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes("▀"));
  assert.ok(lines[0].includes("\x1b[38;2;255;255;255m"));
});

test("previewRowsFor keeps aspect ratio and caps rows", () => {
  assert.equal(previewRowsFor(322, 104, 48), 8);
  assert.equal(previewRowsFor(100, 400, 48), 12);
  assert.equal(previewRowsFor(0, 0, 48), 4);
});
