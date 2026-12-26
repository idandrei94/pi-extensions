import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registerJob,
  updateJob,
  finishJob,
  getJob,
  clearJobs,
} from "../extensions/pi-harness/src/job-registry.ts";
import {
  registerSubagent,
  updateSubagent,
  finishSubagent,
  getSubagent,
  clearSubagents,
} from "../extensions/pi-harness/src/subagent-registry.ts";

test("job records mutate in place so holders see current status", () => {
  clearJobs();
  const record = {
    id: "j1",
    command: "echo hi",
    cwd: ".",
    status: "queued",
    startedAt: 1000,
    stdout: "",
    stderr: "",
    outputTruncated: false,
  };
  registerJob(record);
  const holder = getJob("j1");
  updateJob("j1", { status: "running", runningAt: 1100 });
  assert.equal(holder.status, "running");
  assert.equal(holder.runningAt, 1100);
  finishJob("j1", { status: "completed", exitCode: 0 });
  assert.equal(holder.status, "completed");
  assert.equal(holder.exitCode, 0);
  clearJobs();
});

test("subagent records mutate in place so holders see current status", () => {
  clearSubagents();
  const record = {
    id: "a1",
    agent: "explore",
    task: "t",
    status: "queued",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, contextTokens: 0, turns: 0 },
    messages: [],
    startedAt: 1000,
  };
  registerSubagent(record);
  const holder = getSubagent("a1");
  updateSubagent("a1", { status: "running" });
  assert.equal(holder.status, "running");
  finishSubagent("a1", { status: "completed" });
  assert.equal(holder.status, "completed");
  clearSubagents();
});
