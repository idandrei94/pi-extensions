import { test } from "node:test";
import assert from "node:assert/strict";
import { getImageDimensions } from "../extensions/pi-harness/src/image-dimensions.ts";
import { deepSeekRequestImageDimensions, deepSeekImageTokens } from "../extensions/pi-harness/src/image-grid.ts";

function jpegWithRst() {
  // SOI + RST0 (no length) + SOF0 with height 100, width 200
  const bytes = [0xff, 0xd8, 0xff, 0xd0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x64, 0x00, 0xc8];
  return Buffer.from(bytes);
}

test("JPEG parser skips standalone RST markers", () => {
  const dims = getImageDimensions(jpegWithRst(), "image/jpeg");
  assert.deepEqual(dims, { width: 200, height: 100 });
});

test("deepSeekRequestImageDimensions reports the same tokens as deepSeekImageTokens for small images", () => {
  const dims = deepSeekRequestImageDimensions(100, 100);
  assert.equal(dims.tokens, deepSeekImageTokens(100, 100));
});
