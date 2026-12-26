import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  addHistoryEntry,
  extractHistoryFromSession,
  historyFilePath,
  isInternalNudge,
  loadHistory,
  saveHistory,
  setHistoryAgentDir,
} from "../extensions/pi-harness/src/prompt-history.ts";
import { wrapSubmit } from "../extensions/pi-harness/src/submit-intercept.ts";

test("loadHistory and saveHistory accept limit 0", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-robust-"));
  try {
    setHistoryAgentDir(dir);
    saveHistory(["a", "b"], 0);
    assert.deepEqual(loadHistory(0), []);
    saveHistory(["a", "b"]);
    assert.deepEqual(loadHistory(), ["a", "b"]);
    const files = fs.readdirSync(dir);
    assert.equal(files.filter((f) => f.endsWith(".tmp")).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    setHistoryAgentDir(undefined);
  }
});

test("isInternalNudge does not drop real prompts containing the phrase", () => {
  assert.equal(isInternalNudge("I noticed you are getting stuck in a thinking loop. Take a step back"), true);
  assert.equal(isInternalNudge("Please fix the bug where the agent says I noticed you are getting stuck in a thinking loop"), false);
});

test("extractHistoryFromSession keeps a real user message containing untrusted_objective", () => {
  const branch = [
    {
      type: "message",
      message: { role: "user", content: "please explain <untrusted_objective> tags" },
    },
  ];
  assert.deepEqual(extractHistoryFromSession(branch), ["please explain <untrusted_objective> tags"]);
});

test("wrapSubmit does not record /settings in history", () => {
  const recorded = [];
  const submit = wrapSubmit(
    () => {},
    () => {},
    () => {},
    (text) => recorded.push(text),
  );
  submit("/settings");
  submit("/harness-settings");
  submit("hello");
  assert.deepEqual(recorded, ["hello"]);
});
