import { test } from "node:test";
import assert from "node:assert/strict";
import { getPath, setPath, maskApiKey } from "../extensions/pi-harness/src/settings-core.ts";

test("setPath does not clobber non-object intermediates", () => {
  const obj = { harness: "x" };
  const ok = setPath(obj, "harness.provider.baseUrl", "https://example.test");
  assert.equal(obj.harness, "x");
  assert.equal(ok, false);
});

test("setPath creates missing intermediates", () => {
  const obj = {};
  setPath(obj, "harness.subagents.maxConcurrency", 3);
  assert.equal(getPath(obj, "harness.subagents.maxConcurrency"), 3);
});

test("maskApiKey hides literal keys but keeps env templates and commands", () => {
  assert.equal(maskApiKey("$TIRITH_API_KEY"), "$TIRITH_API_KEY");
  assert.equal(maskApiKey('!printf "%s" "$KEY"'), "!command (hidden)");
  assert.equal(maskApiKey("sk-secret"), "••••••••");
  assert.equal(maskApiKey(""), "");
});
