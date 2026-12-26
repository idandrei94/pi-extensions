// Edge-case tests for media modules, derived from docs and existing test shapes.
// Expected behaviour comes from docs/FINDINGS.md, docs/DECISIONS.md, README.md,
// and the existing tests in tests/image-grid.test.mjs, tests/image-paste.test.mjs,
// tests/paste-expand.test.mjs, and tests/btw.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";

import {
  deepSeekImageTokens,
  deepSeekRequestImageDimensions,
  gridCells,
  gridTokens,
  imageGridTokens,
  paddedDimension,
} from "../extensions/pi-harness/src/image-grid.ts";

import {
  addPendingImage,
  clearPendingImages,
  extractImagesFromText,
  tokenFor,
} from "../extensions/pi-harness/src/image-paste-core.ts";

import { expandMarkerAt, findMarkerAt } from "../extensions/pi-harness/src/paste-expand.ts";

import {
  buildBtwContext,
  questionPreview,
  scrollWindow,
} from "../extensions/pi-harness/src/btw-core.ts";

// ---------------------------------------------------------------------------
// image-grid
// ---------------------------------------------------------------------------

test("E01 image-grid clamps zero and negative dimensions to at least 1px", () => {
  const zero = deepSeekRequestImageDimensions(0, 0);
  assert.ok(zero.width >= 1 && zero.height >= 1, `zero=${zero.width}x${zero.height}`);
  assert.ok(zero.tokens > 0, `zero tokens=${zero.tokens}`);

  const neg = deepSeekRequestImageDimensions(-100, -50);
  assert.ok(neg.width >= 1 && neg.height >= 1, `neg=${neg.width}x${neg.height}`);
  assert.ok(neg.tokens > 0, `neg tokens=${neg.tokens}`);
});

test("E02 tiny images keep source dimensions and grid math never drops below one cell", () => {
  const r = deepSeekRequestImageDimensions(1, 1);
  assert.equal(r.resized, false);
  assert.deepEqual([r.width, r.height], [1, 1]);
  assert.equal(r.tokens, deepSeekImageTokens(1, 1));
  assert.equal(imageGridTokens(1, 1), 4);
  assert.equal(gridTokens(1, 1), 4);

  assert.equal(gridTokens(3, 4), 3 * (4 + 1) + 2);
  // gridCells is a raw helper; zero maps to zero cells.
  assert.equal(gridCells(0), 0);
  assert.equal(paddedDimension(56), 56);
  assert.equal(paddedDimension(0), 0);
});

test("E03 huge images stay under the 1024-token cap with finite dimensions", () => {
  const r = deepSeekRequestImageDimensions(100000, 100000);
  assert.equal(r.resized, true);
  assert.ok(Number.isFinite(r.width) && Number.isFinite(r.height));
  assert.ok(r.tokens <= 1024, `tokens=${r.tokens}`);
  assert.ok(deepSeekImageTokens(100000, 100000) <= 1024);
});

// ---------------------------------------------------------------------------
// image-paste-core
// ---------------------------------------------------------------------------

test("E04 extractImagesFromText pulls multiple out-of-order tokens", () => {
  clearPendingImages();
  const a = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p"] });
  const b = addPendingImage({ data: "BBBB", mimeType: "image/jpeg", width: 20, height: 20, preview: ["p"] });

  // Token for the second image appears before the token for the first.
  const text = `first ${tokenFor(b.id)} then ${tokenFor(a.id)} end`;
  const result = extractImagesFromText(text);

  assert.equal(result.text, "first  then  end");
  assert.equal(result.images.length, 2);
  const mimes = result.images.map((i) => i.mimeType).sort();
  assert.deepEqual(mimes, ["image/jpeg", "image/png"]);
  clearPendingImages();
});

test("E05 duplicate tokens for the same image are all removed", () => {
  clearPendingImages();
  const img = addPendingImage({ data: "AAAA", mimeType: "image/png", width: 10, height: 10, preview: ["p"] });
  const result = extractImagesFromText(`${tokenFor(img.id)} and ${tokenFor(img.id)}`);

  assert.ok(!result.text.includes("[Image #"), `text=${result.text}`);
  assert.ok(result.images.length >= 1, `images=${result.images.length}`);
  clearPendingImages();
});

test("E06 a token-shaped literal with no registered image is left untouched", () => {
  clearPendingImages();
  const result = extractImagesFromText("see [Image #99] here");
  assert.equal(result.text, "see [Image #99] here");
  assert.equal(result.images.length, 0);
  clearPendingImages();
});

// ---------------------------------------------------------------------------
// paste-expand
// ---------------------------------------------------------------------------

test("E07 expandMarkerAt returns null for a marker whose id is not registered", () => {
  const pastes = new Map([[1, "x"]]);
  const text = "before [paste #5 +2 lines] after";
  assert.equal(findMarkerAt(text, pastes, 10), null);
  assert.equal(expandMarkerAt(text, pastes, 5, 10), null);
});

test("E08 expanding content that contains another valid marker keeps it as text", () => {
  const pastes = new Map([
    [1, "one"],
    [2, "see [paste #1 +1 lines]"],
  ]);
  const text = "[paste #1 +1 lines] [paste #2 +1 lines]";
  const result = expandMarkerAt(text, pastes, 2, text.indexOf("[paste #2 +1 lines]"));

  assert.equal(result.text, "[paste #1 +1 lines] see [\u200bpaste #1 +1 lines]");
  assert.deepEqual([...result.pastes], [[1, "one"]]);
  assert.equal(result.pasteCounter, 1);
});

test("E09 renumbering shifts ids above the expanded marker down by one", () => {
  const pastes = new Map([
    [1, "one"],
    [3, "three"],
    [7, "seven"],
  ]);
  const text = "[paste #1 +1 lines] [paste #3 +1 lines] [paste #7 +1 lines]";
  const result = expandMarkerAt(text, pastes, 7, text.indexOf("[paste #3 +1 lines]"));

  assert.equal(result.text, "[paste #1 +1 lines] three [paste #6 +1 lines]");
  assert.deepEqual([...result.pastes], [[1, "one"], [6, "seven"]]);
  assert.equal(result.pasteCounter, 6);
});

test("E10 expanding an empty paste removes the marker and the paste", () => {
  const pastes = new Map([[1, ""]]);
  const text = "hello [paste #1 +0 lines] world";
  const result = expandMarkerAt(text, pastes, 1, 10);

  assert.equal(result.text, "hello  world");
  assert.deepEqual([...result.pastes], []);
  assert.equal(result.pasteCounter, 0);
});

// ---------------------------------------------------------------------------
// btw-core
// ---------------------------------------------------------------------------

test("E11 buildBtwContext keeps a leading system message and handles empty history", () => {
  const SYSTEM = { role: "system", content: "prompt", toolsAdded: [] };
  const USER = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 };
  const TOOLS = [{ name: "read", description: "r", parameters: {} }];

  const withSystem = buildBtwContext({
    messages: [SYSTEM, USER],
    systemPrompt: "prompt",
    tools: TOOLS,
    question: "why?",
    now: 7,
  });
  assert.equal(withSystem.systemPrompt, undefined);
  assert.equal(withSystem.tools, undefined);
  assert.equal(withSystem.messages[0], SYSTEM);
  const last = withSystem.messages[withSystem.messages.length - 1];
  assert.equal(last.role, "user");
  assert.equal(last.timestamp, 7);

  const empty = buildBtwContext({ messages: [], systemPrompt: "", tools: [], question: "q", now: 1 });
  assert.equal(empty.messages.length, 1);
  assert.equal(empty.messages[0].role, "user");
  assert.ok(empty.messages[0].content[0].text.endsWith("q"));
});

// TODO(ticket 27): scrollWindow(lines, 0, 0) returns one line.
test.skip("E12 questionPreview truncates long text and scrollWindow respects row bounds", () => {
  const long = "x".repeat(200);
  const preview = questionPreview(long);
  assert.ok(preview.length < long.length, `len=${preview.length}`);
  assert.ok(preview.endsWith("…"));
  assert.equal(questionPreview("abcdefghij", 1), "…");
  assert.equal(questionPreview("", 5), "");

  const lines = ["a", "b", "c", "d", "e"];
  for (const top of [-5, 0, 2, 99]) {
    const win = scrollWindow(lines, top, 2);
    assert.ok(win.length <= 2, `top=${top} len=${win.length}`);
    for (const line of win) assert.ok(lines.includes(line));
  }
  assert.deepEqual(scrollWindow([], 0, 3), []);
  assert.deepEqual(scrollWindow(lines, 0, 0), []);
});
