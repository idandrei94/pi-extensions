import test from "node:test";
import assert from "node:assert/strict";
import { isStrixfoldCatalogModel, rewriteStrixfoldPayload } from "../extensions/pi-harness/src/payload.ts";

test("rewrites local model id to wire id and preserves caller sampling", () => {
  const payload = {
    model: "deepseek-v4.1-flash",
    messages: [{ role: "user", content: "hi" }],
    temperature: 1,
    top_k: 10,
    tool_choice: "none",
  };
  const next = rewriteStrixfoldPayload(payload);
  assert.equal(next.model, "ds41-flash");
  assert.equal(next.temperature, 1);
  assert.equal(next.top_k, 10);
  assert.equal("tool_choice" in next, false);
  assert.deepEqual(next.messages, payload.messages);
});

test("does not inject sampling when the payload has none", () => {
  const next = rewriteStrixfoldPayload({ model: "deepseek-v4.1-flash", messages: [] });
  assert.equal("temperature" in next, false);
  assert.equal("top_k" in next, false);
});

test("leaves non-object payloads untouched", () => {
  assert.equal(rewriteStrixfoldPayload(null), null);
  assert.equal(rewriteStrixfoldPayload("x"), "x");
  assert.deepEqual(rewriteStrixfoldPayload([1, 2]), [1, 2]);
});

test("catalog model ids are recognized", () => {
  assert.equal(isStrixfoldCatalogModel("deepseek-v4.1-flash"), true);
  assert.equal(isStrixfoldCatalogModel("deepseek-v4.1-flash-400k"), true);
  assert.equal(isStrixfoldCatalogModel("ds41-flash"), false);
});
