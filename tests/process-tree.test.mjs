import test from "node:test";
import assert from "node:assert/strict";
import { killTargets } from "../extensions/pi-harness/src/process-tree.ts";

test("killTargets signals the process group only for a detached child", () => {
  assert.deepEqual(killTargets(100, [101, 102], true), [-100, 100, 101, 102]);
  assert.deepEqual(killTargets(100, [101, 102], false), [100, 101, 102]);
});

test("killTargets with no descendants still signals the process", () => {
  assert.deepEqual(killTargets(100, [], true), [-100, 100]);
  assert.deepEqual(killTargets(100, [], false), [100]);
});
