import test from "node:test";
import assert from "node:assert/strict";
import { frameLines } from "../extensions/pi-harness/src/panel-frame.ts";

test("frameLines wraps inner lines in a solid block border", () => {
  const lines = frameLines(["ab", "cd"], 4, (text) => text);
  assert.deepEqual(lines, ["████", "█ab█", "█cd█", "████"]);
});

test("frameLines applies the border color function to each segment", () => {
  const lines = frameLines(["ab"], 4, (text) => `[${text}]`);
  assert.deepEqual(lines, ["[████]", "[█]ab[█]", "[████]"]);
});

test("frameLines handles an empty body", () => {
  assert.deepEqual(frameLines([], 3, (text) => text), ["███", "███"]);
});

test("frameLines adds a row and column of padding when asked", () => {
  const lines = frameLines(["ab", "cd"], 6, (text) => text, { padding: 1 });
  assert.deepEqual(lines, ["██████", "█    █", "█ ab █", "█ cd █", "█    █", "██████"]);
});

test("frameLines padding keeps the border color function on each segment", () => {
  const lines = frameLines(["ab"], 6, (text) => `[${text}]`, { padding: 1 });
  assert.deepEqual(lines, ["[██████]", "[█    █]", "[█] ab [█]", "[█    █]", "[██████]"]);
});

test("frameLines handles width 1 and clamps padding", () => {
  assert.deepEqual(frameLines(["a"], 1, (text) => text), ["█", "█a█", "█"]);
  const padded = frameLines(["ab"], 4, (text) => text, { padding: 99 });
  assert.equal(padded[0], "████");
  assert.equal(padded[1], "█  █");
});
