import { test } from "node:test";
import assert from "node:assert/strict";
import { dropMiddleParts } from "../extensions/pi-harness/src/compaction-fit.ts";

const estimate = (s) => Math.ceil(s.length / 4);

test("dropMiddleParts keeps the first part and drops from the middle", () => {
  const parts = ["first request", "second", "third", "fourth", "fifth"];
  const { parts: kept, omitted } = dropMiddleParts([...parts], 8, estimate);
  assert.equal(kept[0], "first request");
  assert.equal(kept[kept.length - 1], "fifth");
  assert.ok(omitted > 0);
});

test("dropMiddleParts drops nothing when under budget", () => {
  const parts = ["a", "b"];
  const { parts: kept, omitted } = dropMiddleParts([...parts], 1000, estimate);
  assert.deepEqual(kept, ["a", "b"]);
  assert.equal(omitted, 0);
});
