import test from "node:test";
import assert from "node:assert/strict";
import { expandMarkerAt, findMarkerAt } from "../extensions/pi-harness/src/paste-expand.ts";

test("finds the marker that covers the click offset", () => {
  const pastes = new Map([[1, "a\nb\nc"]]);
  const text = "hello [paste #1 +3 lines] world";
  const hit = findMarkerAt(text, pastes, 10);
  assert.deepEqual(hit, { id: 1, start: 6, end: 25, marker: "[paste #1 +3 lines]" });
  assert.equal(findMarkerAt(text, pastes, 5), null);
  assert.equal(findMarkerAt(text, pastes, 25), null);
});

test("ignores marker-shaped text whose id is not a real paste", () => {
  const pastes = new Map([[1, "x"]]);
  const text = "[paste #9 +2 lines] [paste #1 +1 lines]";
  assert.equal(findMarkerAt(text, pastes, 3), null);
  assert.equal(findMarkerAt(text, pastes, 25)?.id, 1);
});

test("expands a marker into its content and places the cursor after it", () => {
  const pastes = new Map([[1, "a\nb\nc"]]);
  const text = "hello [paste #1 +3 lines] world";
  const result = expandMarkerAt(text, pastes, 1, 10);
  assert.equal(result.text, "hello a\nb\nc world");
  assert.deepEqual([...result.pastes], []);
  assert.equal(result.pasteCounter, 0);
  assert.deepEqual([result.cursorLine, result.cursorCol], [2, 1]);
});

test("expands a chars marker", () => {
  const pastes = new Map([[1, "x".repeat(1200)]]);
  const text = "see [paste #1 1200 chars]";
  const result = expandMarkerAt(text, pastes, 1, 6);
  assert.equal(result.text, `see ${"x".repeat(1200)}`);
  assert.deepEqual([result.cursorLine, result.cursorCol], [0, 4 + 1200]);
});

test("renumbers remaining markers and pastes after an expansion", () => {
  const pastes = new Map([
    [1, "one"],
    [2, "two"],
    [3, "three"],
  ]);
  const text = "[paste #1 +1 lines] [paste #2 +1 lines] [paste #3 +1 lines]";
  const result = expandMarkerAt(text, pastes, 3, 2);
  assert.equal(result.text, "one [paste #1 +1 lines] [paste #2 +1 lines]");
  assert.deepEqual([...result.pastes], [
    [1, "two"],
    [2, "three"],
  ]);
  assert.equal(result.pasteCounter, 2);
});

test("finds the target marker even when renumbering shifts it", () => {
  // A higher-id marker before the target changes length when renumbered.
  const pastes = new Map([
    [1, "one"],
    [10, "ten"],
  ]);
  const text = "[paste #10 +1 lines] [paste #1 +1 lines]";
  const result = expandMarkerAt(text, pastes, 10, text.indexOf("[paste #1 +1 lines]"));
  assert.equal(result.text, "[paste #9 +1 lines] one");
  assert.deepEqual([...result.pastes], [[9, "ten"]]);
  assert.equal(result.pasteCounter, 9);
});

test("does not rewrite literal marker text inside expanded content", () => {
  const pastes = new Map([
    [1, "literal [paste #2 +9 lines] text"],
    [2, "two"],
  ]);
  const text = "[paste #1 +1 lines] [paste #2 +1 lines]";
  const result = expandMarkerAt(text, pastes, 2, 2);
  assert.equal(result.text, "literal [\u200bpaste #2 +9 lines] text [paste #1 +1 lines]");
  assert.deepEqual([...result.pastes], [[1, "two"]]);
});

test("returns null when the offset is not on a valid marker", () => {
  const pastes = new Map([[1, "a"]]);
  assert.equal(expandMarkerAt("plain text", pastes, 1, 3), null);
  assert.equal(expandMarkerAt("[paste #1 +1 lines]", pastes, 1, 50), null);
});
