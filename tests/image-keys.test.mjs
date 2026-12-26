import { test } from "node:test";
import assert from "node:assert/strict";
import { messageKeyFor } from "../extensions/pi-harness/src/image-keys.ts";

test("messageKeyFor is stable across different array indices when timestamp is missing", () => {
  const message = { role: "user", content: [{ type: "image", data: "abc", mimeType: "image/png" }] };
  assert.equal(messageKeyFor(message, 3), messageKeyFor(message, 7));
});

test("messageKeyFor distinguishes different content without timestamps", () => {
  const a = { role: "user", content: [{ type: "image", data: "aaa", mimeType: "image/png" }] };
  const b = { role: "user", content: [{ type: "image", data: "bbb", mimeType: "image/png" }] };
  assert.notEqual(messageKeyFor(a, 0), messageKeyFor(b, 0));
});

test("messageKeyFor uses timestamp and toolCallId when present", () => {
  assert.equal(messageKeyFor({ role: "user", timestamp: 123, content: "x" }, 0), "user:123");
  assert.equal(messageKeyFor({ role: "toolResult", toolCallId: "c1", content: "x" }, 0), "toolResult:c1");
  assert.equal(messageKeyFor({ role: "custom", customType: "goal-state", timestamp: 5 }, 0), "custom:goal-state:5");
});
