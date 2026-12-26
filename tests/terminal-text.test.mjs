import { test } from "node:test";
import assert from "node:assert/strict";
import { stripAnsi, sanitizeLine, sanitizeTerminalText } from "../extensions/pi-harness/src/terminal-text.ts";

test("stripAnsi removes CSI, OSC, and other escape sequences", () => {
  assert.equal(stripAnsi("\x1b[2Jhello"), "hello");
  assert.equal(stripAnsi("\x1b]0;title\x07hello"), "hello");
  assert.equal(stripAnsi("\x1b[?25lhello\x1b[?25h"), "hello");
  assert.equal(stripAnsi("\x1b(Bhello"), "hello");
  assert.equal(stripAnsi("plain text ✓ 修复"), "plain text ✓ 修复");
});

test("sanitizeLine strips controls and flattens newlines and tabs", () => {
  assert.equal(sanitizeLine("a\nb"), "a b");
  assert.equal(sanitizeLine("a\rb"), "a b");
  assert.equal(sanitizeLine("a\tb"), "a b");
  assert.equal(sanitizeLine("a\x00b\x07c"), "abc");
  assert.equal(sanitizeLine("\x1b[31mred\x1b[0m"), "red");
});

test("sanitizeTerminalText keeps newlines when asked and strips C1 controls", () => {
  assert.equal(sanitizeTerminalText("a\nb"), "a\nb");
  assert.equal(sanitizeTerminalText("a\nb", { keepNewlines: false }), "a b");
  assert.equal(sanitizeTerminalText("a\x9b1mb"), "ab");
  assert.equal(sanitizeTerminalText("a\r\nb"), "a\nb");
});

test("sanitizeTerminalText preserves unicode and normal text", () => {
  assert.equal(sanitizeTerminalText("✓ 修复 done"), "✓ 修复 done");
});

import { buildJobDetailLines, jobLabel } from "../extensions/pi-harness/src/job-panel-core.ts";
import { buildAgentRows, buildDetailLines } from "../extensions/pi-harness/src/subagent-panel-core.ts";
import { renderBtwView, questionPreview } from "../extensions/pi-harness/src/btw-core.ts";
import { formatSearxngResults } from "../extensions/pi-harness/src/searsearch-core.ts";

test("job panel sanitizes labels and output", () => {
  const record = {
    id: "j1",
    command: "\x1b[2Jecho hi",
    label: undefined,
    status: "completed",
    startedAt: 0,
    stdout: "line1\x1b[31mred\x1b[0m\nline2",
    stderr: "",
    outputTruncated: false,
  };
  assert.equal(jobLabel(record), "echo hi");
  const lines = buildJobDetailLines(record);
  assert.ok(lines.every((line) => !line.includes("\x1b")));
  assert.deepEqual(lines, ["line1red", "line2"]);
});

test("subagent panel sanitizes rows and detail lines", () => {
  const rows = buildAgentRows(
    [
      {
        id: "a1",
        agent: "explore",
        task: "find \x1b]0;title\x07 files",
        status: "running",
        startedAt: 0,
        messages: [
          { role: "assistant", content: [{ type: "text", text: "done \x1b[2J" }] },
        ],
      },
    ],
    { activeOnly: false, now: 1000 },
  );
  assert.ok(!rows[0].label.includes("\x1b"));
  const detail = buildDetailLines({
    id: "a1",
    agent: "explore",
    task: "t",
    status: "completed",
    startedAt: 0,
    messages: [{ role: "assistant", content: [{ type: "text", text: "done \x1b[2J" }] }],
  });
  assert.ok(detail.every((line) => !line.includes("\x1b")));
});

test("btw preview and body sanitize control characters", () => {
  assert.equal(questionPreview("\x1b[2Jhi"), "hi");
  const theme = { fg: (_t, s) => s, bold: (s) => s };
  const out = renderBtwView({
    width: 20,
    visibleRows: 2,
    question: "\x1b]0;x\x07q",
    bodyLines: ["\x1b[31mred\x1b[0m", "ok"],
    scrollTop: 0,
    copied: false,
    theme,
    truncate: (s) => s,
  });
  assert.ok(out.lines.every((line) => !line.includes("\x1b")));
});

test("searsearch results sanitize untrusted fields", () => {
  const text = formatSearxngResults(
    "q",
    [{ results: [{ title: "\x1b[2Jt", url: "https://x", content: "c\x1b[31m" }] }],
    5,
  );
  assert.ok(!text.includes("\x1b"));
});

test("job detail handles very large output without stack overflow", () => {
  const record = {
    id: "big",
    command: "yes",
    cwd: ".",
    status: "completed",
    startedAt: 0,
    stdout: Array.from({ length: 200000 }, () => "x").join("\n"),
    stderr: "",
    outputTruncated: false,
  };
  const lines = buildJobDetailLines(record);
  assert.equal(lines.length, 200000);
});
