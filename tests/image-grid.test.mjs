import test from "node:test";
import assert from "node:assert/strict";
import {
  deepSeekImageTokens,
  deepSeekRequestImageDimensions,
  imageGridTokens,
  gridTokens,
  gridCells,
  paddedDimension,
} from "../extensions/pi-harness/src/image-grid.ts";
import { isImageLimitError, withOverflowHint, stripOverflowHint } from "../extensions/pi-harness/src/image-error.ts";

test("grid tokens follow DeepSeek's rows*(cols+1)+2 rule", () => {
  assert.equal(gridTokens(1, 1), 4);
  assert.equal(gridTokens(2, 3), 10);
  assert.equal(gridCells(42), 1);
  assert.equal(paddedDimension(43), 56);
  assert.equal(gridCells(56), 2);
});

test("small images keep source dimensions and are never enlarged", () => {
  const result = deepSeekRequestImageDimensions(100, 100);
  assert.equal(result.resized, false);
  assert.deepEqual([result.width, result.height], [100, 100]);
  assert.equal(result.tokens, deepSeekImageTokens(100, 100));
});

test("large images are resized to fit the 1024-token cap", () => {
  const result = deepSeekRequestImageDimensions(2000, 2000);
  assert.equal(result.resized, true);
  assert.ok(result.width < 2000 && result.height < 2000);
  assert.ok(result.tokens <= 1024, `tokens=${result.tokens}`);
  assert.ok(Math.abs(result.width - result.height) <= 2);
});

test("wide images keep their aspect ratio and fit the cap", () => {
  const result = deepSeekRequestImageDimensions(4000, 1000);
  assert.equal(result.resized, true);
  assert.ok(result.tokens <= 1024);
  assert.ok(result.width > result.height * 3);
});

test("deepSeekImageTokens caps at 1024 and converges", () => {
  assert.ok(deepSeekImageTokens(2000, 2000) <= 1024);
  assert.ok(deepSeekImageTokens(4000, 1000) <= 1024);
  assert.ok(deepSeekImageTokens(544, 544) <= 1024);
});

test("image limit error detection matches StrixFold's message", () => {
  const msg =
    "image input: the request carries 33 images (its earlier turns' included), more than the 32 this server takes in one request (--vision-max-images)";
  assert.equal(isImageLimitError(msg), true);
  assert.equal(isImageLimitError("prompt is too long"), false);
  assert.equal(isImageLimitError(undefined), false);
});

test("overflow hint is idempotent and removable", () => {
  const original = "image input: too many images";
  const hinted = withOverflowHint(original);
  assert.match(hinted, /exceeds the context window/);
  assert.equal(withOverflowHint(hinted), hinted);
  assert.equal(stripOverflowHint(hinted), original);
});
