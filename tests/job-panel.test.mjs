import test from "node:test";
import assert from "node:assert/strict";
import {
  activeJobCount,
  clearJobs,
  finishJob,
  getJob,
  isActiveJobStatus,
  listJobs,
  onJobsChanged,
  registerJob,
  runningJobCount,
  updateJob,
} from "../extensions/pi-harness/src/job-registry.ts";
import {
  buildJobDetailLines,
  buildJobRows,
  filterJobs,
  formatJobStats,
  jobLabel,
  statusGlyph,
} from "../extensions/pi-harness/src/job-panel-core.ts";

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

test("statusGlyph maps each job status to a distinct glyph", () => {
  assert.equal(statusGlyph("queued"), "⏳");
  assert.equal(statusGlyph("running"), "●");
  assert.equal(statusGlyph("completed"), "✓");
  assert.equal(statusGlyph("failed"), "✕");
  assert.equal(statusGlyph("aborted"), "■");
  assert.equal(statusGlyph("timed_out"), "⏱");
});

test("jobLabel prefers the label, then the first command line", () => {
  assert.equal(jobLabel(job({ label: "build", command: "npm run build" })), "build");
  assert.equal(jobLabel(job({ command: "echo one\necho two" })), "echo one");
  assert.equal(jobLabel(job({ label: "  ", command: "  ls -la  " })), "ls -la");
});

test("formatJobStats shows queued, elapsed, exit code, and terminal states", () => {
  assert.match(formatJobStats(job({ status: "queued" }), 1000), /^queued · 0:00$/);
  assert.match(formatJobStats(job({ status: "running", runningAt: 1000 }), 12000), /^0:11$/);
  assert.match(formatJobStats(job({ status: "completed", exitCode: 0, endedAt: 12000 }), 12000), /0:11 · exit 0/);
  assert.match(formatJobStats(job({ status: "timed_out", endedAt: 12000 }), 12000), /timed out/);
  assert.match(formatJobStats(job({ status: "aborted", endedAt: 12000 }), 12000), /aborted/);
});

test("filterJobs keeps only queued/running when activeOnly", () => {
  const records = [
    job({ id: "a", status: "queued" }),
    job({ id: "b", status: "running" }),
    job({ id: "c", status: "completed" }),
    job({ id: "d", status: "failed" }),
  ];
  assert.deepEqual(filterJobs(records, true).map((r) => r.id), ["a", "b"]);
  assert.deepEqual(filterJobs(records, false).map((r) => r.id), ["a", "b", "c", "d"]);
});

test("buildJobRows builds labelled rows for active jobs", () => {
  const records = [
    job({ id: "a", status: "running", label: "build", runningAt: 1000 }),
    job({ id: "b", status: "completed" }),
  ];
  const rows = buildJobRows(records, { activeOnly: true, now: 5000 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "a");
  assert.equal(rows[0].glyph, "●");
  assert.equal(rows[0].label, "build");
  assert.equal(rows[0].active, true);
  assert.match(rows[0].stats, /0:04/);
});

test("buildJobDetailLines shows stdout, stderr, and truncation note", () => {
  const lines = buildJobDetailLines(
    job({ stdout: "line one\nline two\n", stderr: "warn\n", outputTruncated: true }),
    262144,
  );
  assert.deepEqual(lines, [
    "line one",
    "line two",
    "",
    "[stderr]",
    "warn",
    "",
    "(output truncated at 262144 bytes)",
  ]);
});

test("buildJobDetailLines handles empty output", () => {
  assert.deepEqual(buildJobDetailLines(job({ stdout: "", stderr: "" })), ["(no output)"]);
});

test("registry tracks active/running counts, updates, and history trimming", () => {
  clearJobs();
  let changes = 0;
  const unsubscribe = onJobsChanged(() => changes++);
  try {
    registerJob(job({ id: "a", status: "queued" }));
    registerJob(job({ id: "b", status: "running" }));
    assert.equal(activeJobCount(), 2);
    assert.equal(runningJobCount(), 1);
    assert.equal(isActiveJobStatus("queued"), true);
    assert.equal(isActiveJobStatus("completed"), false);

    updateJob("a", { status: "running" });
    assert.equal(runningJobCount(), 2);

    finishJob("a", { status: "completed", exitCode: 0 });
    assert.equal(activeJobCount(), 1);
    assert.equal(runningJobCount(), 1);
    assert.equal(getJob("a")?.status, "completed");
    assert.ok(changes >= 4);

    for (let i = 0; i < 25; i++) {
      registerJob(job({ id: `h${i}`, status: "completed", endedAt: 3000 + i }));
    }
    const finished = listJobs().filter((r) => !isActiveJobStatus(r.status));
    assert.ok(finished.length <= 20, `history ${finished.length}`);
  } finally {
    unsubscribe();
    clearJobs();
  }
});
