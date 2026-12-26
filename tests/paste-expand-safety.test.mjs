import { test } from "node:test";
import assert from "node:assert/strict";
import { expandMarkerAt, PASTE_MARKER_REGEX } from "../extensions/pi-harness/src/paste-expand.ts";

test("inserted content cannot be re-expanded as a marker", () => {
  const pastes = new Map([[1, "see [paste #2 +3 lines] here"]]);
  const text = "[paste #1 +1 lines]";
  const result = expandMarkerAt(text, pastes, 2, 0);
  assert.ok(result);
  const matches = [...result.text.matchAll(PASTE_MARKER_REGEX)];
  assert.equal(matches.length, 0);
});

test("cursor position accounts for tab and CRLF normalization", () => {
  const pastes = new Map([[1, "a\tb\r\nc"]]);
  const text = "[paste #1 +1 lines]";
  const result = expandMarkerAt(text, pastes, 2, 0);
  assert.ok(result);
  // "a\tb\r\nc" normalizes to "a    b\nc": cursor is on line 1, col 1.
  assert.equal(result.cursorLine, 1);
  assert.equal(result.cursorCol, 1);
});

test("renumbering also updates literal markers above the expanded id", () => {
  const pastes = new Map([[1, "one"]]);
  const text = "[paste #1 +1 lines] and [paste #5 +1 lines]";
  const result = expandMarkerAt(text, pastes, 2, 0);
  assert.ok(result);
  assert.match(result.text, /\[paste #4 \+1 lines\]/);
});
