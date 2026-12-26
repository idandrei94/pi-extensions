import { test } from "node:test";
import assert from "node:assert/strict";
import { truncateUtf8, BoundedOutput } from "../extensions/pi-harness/src/job-output.ts";

test("truncateUtf8 cuts on a safe UTF-8 boundary", () => {
  assert.deepEqual(truncateUtf8("hello", 10), { text: "hello", truncated: false });
  assert.deepEqual(truncateUtf8("hello", 3), { text: "hel", truncated: true });
  // "é" is 2 bytes; cutting at 1 byte must not produce a broken char.
  assert.deepEqual(truncateUtf8("é", 1), { text: "", truncated: true });
  assert.deepEqual(truncateUtf8("aé", 2), { text: "a", truncated: true });
  // "修" is 3 bytes.
  assert.deepEqual(truncateUtf8("修", 2), { text: "", truncated: true });
  assert.deepEqual(truncateUtf8("a修", 4), { text: "a修", truncated: false });
});

test("BoundedOutput counts bytes, not UTF-16 code units", () => {
  const out = new BoundedOutput(4);
  out.append("stdout", Buffer.from("éé", "utf8")); // 4 bytes
  assert.equal(out.stdout, "éé");
  assert.equal(out.truncated, false);
  out.append("stdout", Buffer.from("x", "utf8"));
  assert.equal(out.truncated, true);
  assert.equal(out.stdout, "éé");
});

test("BoundedOutput decodes multibyte chars split across chunks", () => {
  const out = new BoundedOutput(1024);
  const buf = Buffer.from("修复", "utf8");
  out.append("stdout", buf.subarray(0, 2)); // splits the first char
  out.append("stdout", buf.subarray(2));
  assert.equal(out.stdout, "修复");
});

test("BoundedOutput never splits a surrogate pair", () => {
  const out = new BoundedOutput(5);
  out.append("stdout", Buffer.from("a😀", "utf8")); // 1 + 4 bytes
  assert.equal(out.stdout, "a😀");
  assert.equal(out.truncated, false);
});
