import test from "node:test";
import assert from "node:assert/strict";
import { wrapSubmit } from "../extensions/pi-harness/src/submit-intercept.ts";

test("/settings opens the harness menu and clears the editor", () => {
  const calls = [];
  const submit = wrapSubmit(
    (text) => calls.push(`builtin:${text}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("/settings");
  assert.deepEqual(calls, ["clear", "open"]);
});

test("other submits go to the built-in handler", () => {
  const calls = [];
  const submit = wrapSubmit(
    (text) => calls.push(`builtin:${text}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("hello");
  submit("/model");
  assert.deepEqual(calls, ["builtin:hello", "builtin:/model"]);
});

test("missing built-in handler is safe", () => {
  let opened = false;
  const submit = wrapSubmit(undefined, () => (opened = true), () => {});
  submit("hello");
  submit("/settings");
  assert.equal(opened, true);
});
