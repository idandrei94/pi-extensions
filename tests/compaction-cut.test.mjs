import { test } from "node:test";
import assert from "node:assert/strict";
import { planImageErrorCut } from "../extensions/pi-harness/src/compaction-cut.ts";

function entry(id, message) {
  return { id, type: "message", message };
}

test("trigger in the kept range moves the cut and collects dropped messages", () => {
  const triggerMessage = { role: "user", content: [{ type: "image" }] };
  const entries = [
    entry("e1", { role: "user", content: "old" }),
    entry("e2", { role: "assistant", content: "old reply" }),
    entry("e3", { role: "user", content: "kept before trigger" }),
    entry("e4", triggerMessage),
    entry("e5", { role: "assistant", stopReason: "error" }),
    entry("e6", { role: "user", content: "after" }),
  ];
  const plan = planImageErrorCut(entries, "e3", {
    triggerIndex: 3,
    errorAssistantEntryId: "e5",
    triggerMessage,
  });
  assert.equal(plan.firstKeptEntryId, "e6");
  assert.deepEqual(plan.droppedMessages.map((m) => m.content), ["kept before trigger"]);
  assert.ok(!plan.droppedMessages.includes(triggerMessage));
});

test("trigger in the summarized range leaves the cut alone", () => {
  const triggerMessage = { role: "user", content: [{ type: "image" }] };
  const entries = [
    entry("e1", { role: "user", content: "old" }),
    entry("e2", triggerMessage),
    entry("e3", { role: "assistant", stopReason: "error" }),
    entry("e4", { role: "user", content: "kept" }),
  ];
  const plan = planImageErrorCut(entries, "e4", {
    triggerIndex: 1,
    errorAssistantEntryId: "e3",
    triggerMessage,
  });
  assert.equal(plan.firstKeptEntryId, "e4");
  assert.deepEqual(plan.droppedMessages, []);
});

test("whole context kept: dropped messages are collected for summarization", () => {
  const triggerMessage = { role: "user", content: [{ type: "image" }] };
  const entries = [
    entry("e1", { role: "user", content: "first" }),
    entry("e2", triggerMessage),
    entry("e3", { role: "assistant", stopReason: "error" }),
    entry("e4", { role: "user", content: "last" }),
  ];
  const plan = planImageErrorCut(entries, "e1", {
    triggerIndex: 1,
    errorAssistantEntryId: "e3",
    triggerMessage,
  });
  assert.equal(plan.firstKeptEntryId, "e4");
  assert.deepEqual(plan.droppedMessages.map((m) => m.content), ["first"]);
});

import { firstKeptAfterError } from "../extensions/pi-harness/src/compaction-cut.ts";

test("firstKeptAfterError skips past the deleted error entry", () => {
  const entries = [
    entry("e1", { role: "user", content: "img" }),
    entry("e2", { role: "assistant", stopReason: "error" }),
    entry("e3", { role: "user", content: "next" }),
  ];
  assert.equal(firstKeptAfterError(entries, { triggerIndex: 0, triggerEntryId: "e1", errorAssistantEntryId: "e2" }), "e3");
});

test("firstKeptAfterError uses the deleted error entry when the error is last", () => {
  const entries = [
    entry("e1", { role: "user", content: "img" }),
    entry("e2", { role: "assistant", stopReason: "error" }),
  ];
  // The error entry is deleted by a context_edit that follows the compaction,
  // so the kept range is empty and the trigger message stays out of context.
  assert.equal(firstKeptAfterError(entries, { triggerIndex: 0, triggerEntryId: "e1", errorAssistantEntryId: "e2" }), "e2");
});

test("firstKeptAfterError falls back to the trigger entry without an error entry", () => {
  const entries = [entry("e1", { role: "user", content: "img" })];
  assert.equal(firstKeptAfterError(entries, { triggerIndex: 0, triggerEntryId: "e1" }), "e1");
});
