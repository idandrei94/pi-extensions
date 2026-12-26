import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addPendingImage,
  clearPendingImages,
  extractImagesFromText,
  pendingPreviewLines,
  syncPendingImages,
  tokenFor,
} from "../extensions/pi-harness/src/image-paste-core.ts";

test("pendingPreviewLines separates multiple previews", () => {
  clearPendingImages();
  addPendingImage({ data: "a", mimeType: "image/png", width: 1, height: 1, preview: ["p1"] });
  addPendingImage({ data: "b", mimeType: "image/png", width: 1, height: 1, preview: ["p2"] });
  const lines = pendingPreviewLines();
  assert.ok(lines.includes("p1"));
  assert.ok(lines.includes("p2"));
  assert.ok(lines.length >= 3, "previews are separated by a blank line");
  clearPendingImages();
});

test("extractImagesFromText attaches images in text order", () => {
  clearPendingImages();
  const first = addPendingImage({ data: "a", mimeType: "image/png", width: 1, height: 1, preview: [] });
  const second = addPendingImage({ data: "b", mimeType: "image/png", width: 1, height: 1, preview: [] });
  const text = `see ${tokenFor(second.id)} then ${tokenFor(first.id)}`;
  const result = extractImagesFromText(text);
  assert.deepEqual(result.images.map((i) => i.data), ["b", "a"]);
  clearPendingImages();
});

test("syncPendingImages does not cross-match image ids", () => {
  clearPendingImages();
  addPendingImage({ data: "a", mimeType: "image/png", width: 1, height: 1, preview: [] });
  syncPendingImages("no token");
  assert.equal(pendingPreviewLines().length, 0);
  clearPendingImages();
});
