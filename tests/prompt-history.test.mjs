import test from "node:test";
import assert from "node:assert/strict";
import { addHistoryEntry, extractHistoryFromSession } from "../extensions/pi-harness/src/prompt-history.ts";

test("history entries are deduped and newest first", () => {
  let history = [];
  history = addHistoryEntry(history, "first");
  history = addHistoryEntry(history, "second");
  history = addHistoryEntry(history, "first");
  assert.deepEqual(history, ["first", "second"]);
  history = addHistoryEntry(history, "   ");
  assert.deepEqual(history, ["first", "second"]);
});

test("history is capped at the limit", () => {
  let history = [];
  for (let i = 0; i < 120; i++) history = addHistoryEntry(history, `prompt ${i}`, 100);
  assert.equal(history.length, 100);
  assert.equal(history[0], "prompt 119");
  assert.equal(history[99], "prompt 20");
});

test("extracts user prompts, goal commands, and bash commands from a session branch", () => {
  const branch = [
    { type: "message", message: { role: "user", content: [{ type: "text", text: "hello" }] } },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "hi" }] } },
    {
      type: "custom_message",
      customType: "goal-kickoff",
      content: "A goal is active.\n<untrusted_objective>\nShip the release\n</untrusted_objective>\nStart now.",
    },
    { type: "message", message: { role: "bashExecution", command: "ls -la", excludeFromContext: false } },
    { type: "message", message: { role: "bashExecution", command: "secret", excludeFromContext: true } },
  ];
  assert.deepEqual(extractHistoryFromSession(branch), ["hello", "/goal Ship the release", "!ls -la", "!!secret"]);
});

test("goal kickoff sent as a user message is not duplicated", () => {
  const branch = [
    {
      type: "custom_message",
      customType: "goal-kickoff",
      content: "<untrusted_objective>Fix &lt;bug&gt;</untrusted_objective>",
    },
    {
      type: "message",
      message: {
        role: "user",
        content: [{ type: "text", text: "A goal.\n<untrusted_objective>\nFix &lt;bug&gt;\n</untrusted_objective>" }],
      },
    },
  ];
  assert.deepEqual(extractHistoryFromSession(branch), ["/goal Fix <bug>"]);
});
