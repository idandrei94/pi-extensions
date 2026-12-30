import { test } from "node:test";
import assert from "node:assert/strict";
import { wrapUpDelayMs, wrapUpMinutes } from "../extensions/pi-harness/src/subagent-timeout.ts";

test("wrap-up fires 10% before the timeout when that is longer than 5 minutes", () => {
  const hour = 60 * 60 * 1000;
  assert.equal(wrapUpDelayMs(hour), hour - 6 * 60 * 1000);
  assert.equal(wrapUpMinutes(hour), 6);
});

test("wrap-up falls back to 5 minutes when 10% is shorter", () => {
  const halfHour = 30 * 60 * 1000;
  assert.equal(wrapUpDelayMs(halfHour), halfHour - 5 * 60 * 1000);
  assert.equal(wrapUpMinutes(halfHour), 5);
});

test("wrap-up does not fire when the timeout is 5 minutes or shorter", () => {
  assert.equal(wrapUpDelayMs(5 * 60 * 1000), 0);
  assert.equal(wrapUpDelayMs(4 * 60 * 1000), 0);
  assert.equal(wrapUpDelayMs(0), 0);
  assert.equal(wrapUpDelayMs(-1000), 0);
});
