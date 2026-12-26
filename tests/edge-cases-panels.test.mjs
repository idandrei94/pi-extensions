// Edge-case tests derived from docs and existing test shapes only.
// Expected behaviour comes from docs/FINDINGS.md, README.md, and the
// existing semaphore/job-panel/subagent-panel/panel-frame tests.

import test from "node:test";
import assert from "node:assert/strict";
import { Semaphore } from "../extensions/pi-harness/src/semaphore.ts";
import {
  clearJobs,
  finishJob,
  getJob,
  listJobs,
  registerJob,
  updateJob,
  activeJobCount,
} from "../extensions/pi-harness/src/job-registry.ts";
import {
  buildJobDetailLines,
  buildJobRows,
  filterJobs,
  formatJobStats,
  statusGlyph as jobGlyph,
} from "../extensions/pi-harness/src/job-panel-core.ts";
import {
  clearSubagents,
  finishSubagent,
  getSubagent,
  listSubagents,
  registerSubagent,
  updateSubagent,
  activeSubagentCount,
} from "../extensions/pi-harness/src/subagent-registry.ts";
import {
  buildAgentRows,
  buildDetailLines,
  filterSubagents,
  formatElapsed,
  statusGlyph as agentGlyph,
} from "../extensions/pi-harness/src/subagent-panel-core.ts";
import { frameLines } from "../extensions/pi-harness/src/panel-frame.ts";

function job(overrides = {}) {
  return {
    id: "j1",
    command: "echo hello",
    cwd: "/work",
    status: "running",
    startedAt: 1000,
    stdout: "",
    stderr: "",
    outputTruncated: false,
    ...overrides,
  };
}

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

// ---------------------------------------------------------------------------
// semaphore
// ---------------------------------------------------------------------------

test("P01 semaphore with max 0 never starts a task and its waiter can be aborted", async () => {
  const sem = new Semaphore(0);
  const controller = new AbortController();
  const waiting = sem.acquire(controller.signal);
  assert.equal(sem.stats.active, 0);
  assert.equal(sem.stats.queued, 1);

  let started = false;
  sem.run(async () => {
    started = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(started, false, "task must not start with max 0");
  assert.equal(sem.stats.active, 0);

  controller.abort();
  await assert.rejects(waiting, /Aborted/);
  assert.equal(sem.stats.queued, 1, "the run() waiter is still queued");
});

test("P02 semaphore with a negative max does not throw and still rejects an aborted acquire", async () => {
  let sem;
  assert.doesNotThrow(() => {
    sem = new Semaphore(-1);
  });
  assert.equal(sem.stats.active, 0);
  const controller = new AbortController();
  const waiting = sem.acquire(controller.signal);
  controller.abort();
  await assert.rejects(waiting, /Aborted/);
  assert.equal(sem.stats.queued, 0);
  assert.equal(sem.stats.active, 0);
});

test("P03 aborting a middle queued waiter keeps FIFO order for the rest", async () => {
  const sem = new Semaphore(1);
  const release = await sem.acquire();
  const order = [];
  const c1 = new AbortController();
  const c2 = new AbortController();
  const c3 = new AbortController();
  const w1 = sem.acquire(c1.signal).then((rel) => {
    order.push("w1");
    return rel;
  });
  const w2 = sem.acquire(c2.signal).then((rel) => {
    order.push("w2");
    return rel;
  });
  const w3 = sem.acquire(c3.signal).then((rel) => {
    order.push("w3");
    return rel;
  });
  assert.equal(sem.stats.queued, 3);

  c2.abort();
  await assert.rejects(w2, /Aborted/);
  assert.equal(sem.stats.queued, 2);

  release();
  const rel1 = await w1;
  assert.deepEqual(order, ["w1"]);
  rel1();
  const rel3 = await w3;
  assert.deepEqual(order, ["w1", "w3"]);
  rel3();
  assert.equal(sem.stats.active, 0);
  assert.equal(sem.stats.queued, 0);
});

test("P04 releasing out of order and double release keep the counts consistent", async () => {
  const sem = new Semaphore(2);
  const r1 = await sem.acquire();
  const r2 = await sem.acquire();
  assert.equal(sem.stats.active, 2);

  const order = [];
  const w1 = sem.acquire().then((rel) => {
    order.push("w1");
    return rel;
  });
  const w2 = sem.acquire().then((rel) => {
    order.push("w2");
    return rel;
  });
  assert.equal(sem.stats.queued, 2);

  r2();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["w1"], "first queued waiter gets the freed slot");
  assert.equal(sem.stats.active, 2);
  assert.equal(sem.stats.queued, 1);

  const rel1 = await w1;
  rel1();
  rel1();
  r1();
  r1();
  const rel2 = await w2;
  rel2();
  assert.equal(sem.stats.active, 0);
  assert.equal(sem.stats.queued, 0);
});

// ---------------------------------------------------------------------------
// panel filtering, selection, glyphs
// ---------------------------------------------------------------------------

test("P05 filterJobs and filterSubagents handle empty lists in both modes", () => {
  assert.deepEqual(filterJobs([], true), []);
  assert.deepEqual(filterJobs([], false), []);
  assert.deepEqual(buildJobRows([], { activeOnly: true, now: 5000 }), []);
  assert.deepEqual(buildJobRows([], { activeOnly: false, now: 5000 }), []);
  assert.deepEqual(filterSubagents([], true), []);
  assert.deepEqual(filterSubagents([], false), []);
  assert.deepEqual(buildAgentRows([], { activeOnly: true, now: 5000 }), []);
  assert.deepEqual(buildAgentRows([], { activeOnly: false, now: 5000 }), []);
});

test("P06 selecting or updating an unknown id is a no-op and returns undefined", () => {
  clearJobs();
  clearSubagents();
  try {
    assert.equal(getJob("missing"), undefined);
    assert.equal(getSubagent("missing"), undefined);
    assert.doesNotThrow(() => updateJob("missing", { status: "completed" }));
    assert.doesNotThrow(() => finishJob("missing", { status: "failed" }));
    assert.doesNotThrow(() => updateSubagent("missing", { status: "completed" }));
    assert.doesNotThrow(() => finishSubagent("missing", { status: "failed" }));
    assert.equal(activeJobCount(), 0);
    assert.equal(activeSubagentCount(), 0);
    assert.deepEqual(listJobs(), []);
  } finally {
    clearJobs();
    clearSubagents();
  }
});

test("P07 status glyphs for an unknown status fall back to a non-empty glyph and rows still build", () => {
  const jobUnknown = jobGlyph("weird-status");
  const agentUnknown = agentGlyph("weird-status");
  assert.equal(typeof jobUnknown, "string");
  assert.ok(jobUnknown.length > 0, "job glyph must not be empty");
  assert.equal(typeof agentUnknown, "string");
  assert.ok(agentUnknown.length > 0, "agent glyph must not be empty");
  assert.equal(jobGlyph(""), jobUnknown, "unknown statuses share one fallback");
  assert.equal(agentGlyph(""), agentUnknown, "unknown statuses share one fallback");

  const jobRows = buildJobRows([job({ id: "u", status: "weird-status" })], { activeOnly: false, now: 5000 });
  assert.equal(jobRows.length, 1);
  assert.equal(jobRows[0].glyph, jobUnknown);
  assert.equal(jobRows[0].active, false);

  const agentRows = buildAgentRows([record({ id: "u", status: "weird-status" })], { activeOnly: false, now: 5000 });
  assert.equal(agentRows.length, 1);
  assert.equal(agentRows[0].glyph, agentUnknown);
  assert.equal(agentRows[0].active, false);
});

// ---------------------------------------------------------------------------
// elapsed formatting boundaries
// ---------------------------------------------------------------------------

test("P08 formatElapsed handles minute/hour boundaries and end before start", () => {
  assert.equal(formatElapsed(1000, undefined, 1000), "0:00");
  assert.equal(formatElapsed(1000, undefined, 60000), "0:59");
  assert.equal(formatElapsed(1000, undefined, 61000), "1:00");
  assert.equal(formatElapsed(1000, undefined, 1000 + 3599 * 1000), "59:59");
  assert.equal(formatElapsed(1000, undefined, 1000 + 3600 * 1000), "1:00:00");
  assert.equal(formatElapsed(1000, undefined, 500), "0:00", "clock skew must not go negative");
  assert.equal(formatElapsed(1000, 500, 1000), "0:00", "end before start must not go negative");
});

test("P09 formatJobStats clamps elapsed when now is before the start time", () => {
  const running = formatJobStats(job({ status: "running", runningAt: 5000 }), 1000);
  assert.match(running, /^0:00$/, `got ${running}`);
  assert.doesNotMatch(running, /-/);
});

// ---------------------------------------------------------------------------
// history trimming
// ---------------------------------------------------------------------------

test("P10 history trimming keeps active records and the newest finished ones", () => {
  clearJobs();
  clearSubagents();
  try {
    for (let i = 0; i < 25; i++) {
      registerJob(job({ id: `a${i}`, status: "running" }));
    }
    assert.equal(listJobs().filter((r) => r.status === "running").length, 25, "active jobs are never trimmed");

    for (let i = 0; i < 25; i++) {
      registerJob(job({ id: `f${i}`, status: "completed", endedAt: 3000 + i }));
    }
    const finished = listJobs().filter((r) => r.status === "completed");
    assert.ok(finished.length <= 20, `history ${finished.length}`);
    assert.ok(finished.some((r) => r.id === "f24"), "newest finished job is kept");

    for (let i = 0; i < 25; i++) {
      registerSubagent(record({ id: `a${i}`, status: "running" }));
    }
    const activeAgents = listSubagents();
    assert.equal(activeAgents.filter((r) => r.status === "running").length, 25, "active subagents are never trimmed");
    for (let i = 0; i < 25; i++) {
      registerSubagent(record({ id: `f${i}`, status: "completed", endedAt: 3000 + i }));
    }
    const finishedAgents = listSubagents().filter((r) => r.status === "completed");
    assert.ok(finishedAgents.length <= 20, `history ${finishedAgents.length}`);
    assert.ok(finishedAgents.some((r) => r.id === "f24"), "newest finished subagent is kept");
  } finally {
    clearJobs();
    clearSubagents();
  }
});

// ---------------------------------------------------------------------------
// output line building
// ---------------------------------------------------------------------------

test("P11 buildJobDetailLines preserves unicode, long lines, and stderr-only output", () => {
  const unicode = buildJobDetailLines(job({ stdout: "héllo ✓ 日本語\n", stderr: "" }));
  assert.deepEqual(unicode, ["héllo ✓ 日本語"]);

  const long = "x".repeat(5000);
  const longLines = buildJobDetailLines(job({ stdout: `${long}\n`, stderr: "" }));
  assert.equal(longLines.length, 1);
  assert.equal(longLines[0].length, 5000);

  const stderrOnly = buildJobDetailLines(job({ stdout: "", stderr: "err only\n" }));
  assert.ok(stderrOnly.includes("[stderr]"));
  assert.ok(stderrOnly.includes("err only"));

  const blank = buildJobDetailLines(job({ stdout: "\n", stderr: "" }));
  assert.ok(Array.isArray(blank));
  assert.ok(blank.every((line) => typeof line === "string"));
});

test("P12 buildDetailLines keeps unicode text and skips unknown content blocks", () => {
  const messages = [
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "hidden" },
        { type: "image", data: "AAAA" },
        { type: "text", text: "Done ✓ 日本語" },
      ],
    },
    {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "read",
      content: [{ type: "text", text: "héllo\n" }],
    },
  ];
  const lines = buildDetailLines(record({ messages }));
  assert.ok(lines.includes("Final:"));
  assert.ok(lines.includes("Done ✓ 日本語"));
  assert.ok(lines.some((line) => line.includes("héllo")));
  assert.ok(!lines.some((line) => line.includes("hidden")));
});

// ---------------------------------------------------------------------------
// panel frame
// ---------------------------------------------------------------------------

test("P13 frameLines tolerates content wider than the frame, zero width, and empty padded bodies", () => {
  const wide = frameLines(["abcdef"], 4, (text) => text);
  assert.equal(wide.length, 3);
  assert.equal(wide[0].length, 4, "top border uses the requested width");
  assert.equal(wide[2].length, 4, "bottom border uses the requested width");
  assert.ok(wide[1].includes("abcdef"), "content is not silently dropped");

  const zero = frameLines(["ab"], 0, (text) => text);
  assert.ok(Array.isArray(zero));
  assert.ok(zero.every((line) => typeof line === "string"));

  const paddedEmpty = frameLines([], 3, (text) => text, { padding: 1 });
  assert.ok(paddedEmpty.length >= 2);
  assert.equal(paddedEmpty[0], "███");
  assert.equal(paddedEmpty[paddedEmpty.length - 1], "███");
});
