import { test } from "node:test";
import assert from "node:assert/strict";
import { truncateMessages } from "../extensions/pi-harness/src/btw-core.ts";

test("truncateMessages keeps the most recent messages within the budget", () => {
  const messages = [
    { role: "user", content: "a".repeat(100) },
    { role: "assistant", content: "b".repeat(100) },
    { role: "user", content: "c".repeat(100) },
  ];
  const kept = truncateMessages(messages, 250);
  assert.equal(kept.length, 2);
  assert.equal(kept[kept.length - 1].content, "c".repeat(100));
});

test("truncateMessages always keeps at least one message", () => {
  const messages = [{ role: "user", content: "x".repeat(1000) }];
  assert.equal(truncateMessages(messages, 10).length, 1);
});
