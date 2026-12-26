import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePointArg } from "../extensions/pi-harness/src/fork-core.ts";

const points = [
  { index: 1, entryId: "abc123", role: "user", preview: "a" },
  { index: 2, entryId: "abc456", role: "assistant", preview: "b" },
  { index: 3, entryId: "xyz789", role: "user", preview: "c" },
];

test("resolvePointArg selects by number and exact id", () => {
  assert.equal(resolvePointArg(points, "2").point.entryId, "abc456");
  assert.equal(resolvePointArg(points, "xyz789").point.entryId, "xyz789");
});

test("resolvePointArg reports ambiguous prefixes", () => {
  const result = resolvePointArg(points, "abc");
  assert.equal(result.point, undefined);
  assert.match(result.error, /Ambiguous/);
});

test("resolvePointArg resolves a unique prefix", () => {
  assert.equal(resolvePointArg(points, "xyz").point.entryId, "xyz789");
});

test("resolvePointArg reports no match", () => {
  assert.match(resolvePointArg(points, "zzz").error, /No fork point matches/);
});
