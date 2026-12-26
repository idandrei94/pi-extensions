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
