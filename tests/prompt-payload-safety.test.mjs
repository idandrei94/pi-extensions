import { test } from "node:test";
import assert from "node:assert/strict";
import { rewriteStrixfoldPayload } from "../extensions/pi-harness/src/payload.ts";
import { buildHarnessPromptLines } from "../extensions/pi-harness/src/prompt-core.ts";

test("rewriteStrixfoldPayload leaves non-StrixFold models untouched", () => {
  const payload = { model: "gpt-4o", temperature: 1, tool_choice: "auto" };
  assert.deepEqual(rewriteStrixfoldPayload(payload), payload);
});

test("rewriteStrixfoldPayload rewrites catalog and wire models", () => {
  const catalog = rewriteStrixfoldPayload({ model: "deepseek-v4.1-flash", temperature: 1 });
  assert.equal(catalog.model, "ds41-flash");
  assert.equal(catalog.temperature, 0.6);
  assert.equal(catalog.top_k, 40);
  const wire = rewriteStrixfoldPayload({ model: "ds41-flash" });
  assert.equal(wire.model, "ds41-flash");
});

test("buildHarnessPromptLines derives model and thinking from config", () => {
  const config = {
    subagents: { maxConcurrency: 3, defaultModel: "tirith/custom-model", defaultThinking: "low" },
    images: { maxImagesPerPrompt: 7, budget: 40 },
  };
  const text = buildHarnessPromptLines(config).join("\n");
  assert.match(text, /At most 3 subagents run in parallel/);
  assert.match(text, /tirith\/custom-model/);
  assert.match(text, /thinking low/);
  assert.match(text, /maxImagesPerPrompt|7 images/);
});
