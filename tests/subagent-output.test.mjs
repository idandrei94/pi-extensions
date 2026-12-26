import { test } from "node:test";
import assert from "node:assert/strict";
import { getFinalOutput, substitutePrevious } from "../extensions/pi-harness/src/subagent-output.ts";

test("getFinalOutput concatenates all text parts of the last assistant message", () => {
  const messages = [
    { role: "assistant", content: [{ type: "text", text: "first" }] },
    {
      role: "assistant",
      content: [
        { type: "thinking", text: "hidden" },
        { type: "text", text: "part one" },
        { type: "text", text: "part two" },
      ],
    },
  ];
  assert.equal(getFinalOutput(messages), "part one\npart two");
});

test("getFinalOutput returns empty string when there is no text", () => {
  assert.equal(getFinalOutput([{ role: "assistant", content: [{ type: "toolCall" }] }]), "");
  assert.equal(getFinalOutput([]), "");
});

test("substitutePrevious treats $ patterns in previous output literally", () => {
  assert.equal(substitutePrevious("cost is {previous}", "cost is $&"), "cost is cost is $&");
  assert.equal(substitutePrevious("{previous} and {previous}", "$'"), "$' and $'");
  assert.equal(substitutePrevious("no placeholder", "x"), "no placeholder");
});
