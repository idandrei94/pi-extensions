import test from "node:test";
import assert from "node:assert/strict";
import {
  activeSubagentCount,
  clearSubagents,
  finishSubagent,
  getSubagent,
  isActiveSubagentStatus,
  listSubagents,
  onSubagentsChanged,
  registerSubagent,
  updateSubagent,
} from "../extensions/pi-harness/src/subagent-registry.ts";
import {
  buildAgentRows,
  buildDetailLines,
  filterSubagents,
  formatAgentStats,
  formatElapsed,
  statusGlyph,
  summarizeArgs,
} from "../extensions/pi-harness/src/subagent-panel-core.ts";

function usage(overrides = {}) {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, contextTokens: 0, turns: 0, ...overrides };
}

function record(overrides = {}) {
  return {
    id: "r1",
    agent: "explore",
    task: "Inspect the repo",
    status: "running",
    model: "tirith/deepseek-v4.1-flash-400k",
    usage: usage(),
    messages: [],
    startedAt: 1000,
    ...overrides,
  };
}

test("statusGlyph maps each status to a distinct glyph", () => {
  assert.equal(statusGlyph("pending"), "·");
  assert.equal(statusGlyph("queued"), "⏳");
  assert.equal(statusGlyph("running"), "●");
  assert.equal(statusGlyph("completed"), "✓");
  assert.equal(statusGlyph("failed"), "✕");
  assert.equal(statusGlyph("aborted"), "■");
});

test("formatElapsed formats seconds, minutes, and hours", () => {
  assert.equal(formatElapsed(1000, undefined, 1000), "0:00");
  assert.equal(formatElapsed(1000, undefined, 12000), "0:11");
  assert.equal(formatElapsed(1000, undefined, 65000), "1:04");
  assert.equal(formatElapsed(1000, undefined, 1000 + 3600 * 1000 + 5 * 60 * 1000), "1:05:00");
  assert.equal(formatElapsed(1000, 12000, 999999), "0:11");
});

test("formatAgentStats includes turns, tokens, elapsed, and model", () => {
  const stats = formatAgentStats(
    record({ usage: usage({ turns: 2, input: 1200, output: 300 }), endedAt: 12000 }),
    12000,
  );
  assert.match(stats, /2 turns/);
  assert.match(stats, /↑1\.2k/);
  assert.match(stats, /↓300/);
  assert.match(stats, /0:11/);
  assert.match(stats, /deepseek-v4\.1-flash-400k/);
});

test("filterSubagents keeps only active statuses when activeOnly", () => {
  const records = [
    record({ id: "a", status: "running" }),
    record({ id: "b", status: "completed" }),
    record({ id: "c", status: "queued" }),
    record({ id: "d", status: "failed" }),
  ];
  assert.deepEqual(filterSubagents(records, true).map((r) => r.id), ["a", "c"]);
  assert.deepEqual(filterSubagents(records, false).map((r) => r.id), ["a", "b", "c", "d"]);
});

test("buildAgentRows builds labelled rows for active subagents", () => {
  const records = [
    record({ id: "a", status: "running", task: "Inspect", usage: usage({ turns: 1, input: 100, output: 50 }) }),
    record({ id: "b", status: "completed", task: "Done" }),
  ];
  const rows = buildAgentRows(records, { activeOnly: true, now: 5000 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "a");
  assert.equal(rows[0].glyph, "●");
  assert.equal(rows[0].label, "explore: Inspect");
  assert.equal(rows[0].active, true);
  assert.match(rows[0].stats, /1 turn/);
});

test("summarizeArgs picks the most useful argument", () => {
  assert.equal(summarizeArgs({ command: "grep -n foo src/a.ts" }), "grep -n foo src/a.ts");
  assert.equal(summarizeArgs({ path: "src/a.ts" }), "src/a.ts");
  assert.equal(summarizeArgs({ query: "opencode subagents" }), "opencode subagents");
  assert.equal(summarizeArgs({}), "");
  assert.equal(summarizeArgs(null), "");
});

test("buildDetailLines shows tool calls, results, and final text but skips thinking", () => {
  const messages = [
    { role: "user", content: [{ type: "text", text: "Task: Inspect" }] },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "secret reasoning" },
        { type: "toolCall", id: "c1", name: "bash", arguments: { command: "echo hi" } },
      ],
    },
    {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: "hi\n" }],
    },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "more secret" },
        { type: "text", text: "Final answer: hi" },
      ],
    },
  ];
  const lines = buildDetailLines(record({ messages }));
  assert.ok(lines.some((line) => line === "→ bash(echo hi)"));
  assert.ok(lines.some((line) => line.startsWith("← bash: hi")));
  assert.ok(lines.includes("Final:"));
  assert.ok(lines.includes("Final answer: hi"));
  assert.ok(!lines.some((line) => line.includes("secret")));
});

test("buildDetailLines handles an empty record", () => {
  assert.deepEqual(buildDetailLines(record({ messages: [] })), []);
});

test("registry tracks active count, updates, and history trimming", () => {
  clearSubagents();
  let changes = 0;
  const unsubscribe = onSubagentsChanged(() => changes++);
  try {
    registerSubagent(record({ id: "a", status: "running" }));
    registerSubagent(record({ id: "b", status: "queued" }));
    assert.equal(activeSubagentCount(), 2);
    assert.equal(isActiveSubagentStatus("running"), true);
    assert.equal(isActiveSubagentStatus("completed"), false);

    updateSubagent("a", { status: "completed", endedAt: 2000 });
    assert.equal(activeSubagentCount(), 1);
    assert.equal(getSubagent("a")?.status, "completed");

    finishSubagent("b", { status: "completed" });
    assert.equal(activeSubagentCount(), 0);
    assert.ok(changes >= 4);

    for (let i = 0; i < 25; i++) {
      registerSubagent(record({ id: `h${i}`, status: "completed", endedAt: 3000 + i }));
    }
    const finished = listSubagents().filter((r) => !isActiveSubagentStatus(r.status));
    assert.ok(finished.length <= 20, `history ${finished.length}`);
  } finally {
    unsubscribe();
    clearSubagents();
  }
});
