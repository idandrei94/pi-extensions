import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  buildSearchUrl,
  formatSearxngResults,
  resolveSearxngBaseUrl,
} from "../extensions/pi-harness/src/searsearch-core.ts";
import {
  addHistoryEntry,
  extractHistoryFromSession,
  loadHistory,
  saveHistory,
  setHistoryAgentDir,
  historyFilePath,
} from "../extensions/pi-harness/src/prompt-history.ts";
import { rewriteStrixfoldPayload, isStrixfoldCatalogModel } from "../extensions/pi-harness/src/payload.ts";
import { wrapSubmit } from "../extensions/pi-harness/src/submit-intercept.ts";

// ---------- searsearch-core ----------

test("searsearch: empty results produce a friendly message", () => {
  const text = formatSearxngResults("nothing", []);
  assert.equal(typeof text, "string");
  assert.match(text, /no results/i);
  assert.doesNotMatch(text, /1\./);
});

test("searsearch: results missing url/title/content do not throw", () => {
  const text = formatSearxngResults("q", [{ results: [{ title: "T" }, {}, { url: "https://a.test" }] }]);
  assert.equal(typeof text, "string");
  assert.doesNotMatch(text, /1\. T/);
});

test("searsearch: maxResults 0 yields no numbered entries", () => {
  const text = formatSearxngResults("q", [{ results: [{ title: "A", url: "https://a.test" }] }], 0);
  assert.doesNotMatch(text, /1\. A/);
});

test("searsearch: results from multiple payloads are merged", () => {
  const text = formatSearxngResults("q", [
    { results: [{ title: "A", url: "https://a.test" }] },
    { results: [{ title: "B", url: "https://b.test" }] },
  ]);
  assert.match(text, /1\. A/);
  assert.match(text, /2\. B/);
});

test("searsearch: unicode query and results round-trip", () => {
  const url = new URL(buildSearchUrl("https://searx.test", { query: "café 日本語" }, 1));
  assert.equal(url.searchParams.get("q"), "café 日本語");
  const text = formatSearxngResults("q", [{ results: [{ title: "日本語", url: "https://a.test", content: "café" }] }]);
  assert.match(text, /日本語/);
  assert.match(text, /café/);
});

test("searsearch: special characters in query are encoded, base trailing slash handled", () => {
  const url = new URL(buildSearchUrl("https://searx.test/", { query: "a&b=c #d" }, 1));
  assert.equal(url.pathname, "/search");
  assert.equal(url.searchParams.get("q"), "a&b=c #d");
  assert.equal(url.searchParams.get("format"), "json");
});

// TODO(ticket 34): page number below 1 is not clamped.
test("searsearch: page number below 1 is clamped to 1", () => {
  const zero = new URL(buildSearchUrl("https://searx.test", { query: "a" }, 0));
  const neg = new URL(buildSearchUrl("https://searx.test", { query: "a" }, -3));
  assert.equal(zero.searchParams.get("pageno"), "1");
  assert.equal(neg.searchParams.get("pageno"), "1");
});

test("searsearch: base url ignores empty SEARXNG_URL", () => {
  assert.equal(resolveSearxngBaseUrl({ SEARXNG_URL: "" }), "https://searxng.danslab.home.net");
});

// ---------- prompt-history ----------

test("prompt-history: padded duplicate is deduped", () => {
  const history = addHistoryEntry(["first", "second"], "  first  ");
  assert.deepEqual(history, ["first", "second"]);
});

test("prompt-history: limit 0 returns empty history", () => {
  assert.deepEqual(addHistoryEntry([], "a", 0), []);
});

// TODO(ticket 31): loadHistory does not dedupe or filter entries.
test("prompt-history: corrupt, empty, and whitespace-only files load safely", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-edge-"));
  try {
    setHistoryAgentDir(dir);
    fs.writeFileSync(historyFilePath(), "{not json");
    assert.deepEqual(loadHistory(), []);
    fs.writeFileSync(historyFilePath(), "");
    assert.deepEqual(loadHistory(), []);
    fs.writeFileSync(historyFilePath(), JSON.stringify(["ok", "  ", "", null, 42, "ok", "dup"]));
    assert.deepEqual(loadHistory(), ["ok", "dup"]);
    saveHistory(["one", "two"]);
    assert.deepEqual(loadHistory(), ["one", "two"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("prompt-history: session extraction skips empty branches and blank text", () => {
  assert.deepEqual(extractHistoryFromSession([]), []);
  const branch = [
    { type: "message", message: { role: "user", content: [{ type: "text", text: "   " }] } },
    { type: "message", message: { role: "user", content: [{ type: "text", text: "real" }] } },
  ];
  assert.deepEqual(extractHistoryFromSession(branch), ["real"]);
});

// ---------- payload ----------

test("payload: non-string model is left untouched, sampling is not injected", () => {
  const next = rewriteStrixfoldPayload({ model: 123, messages: [] });
  assert.equal(next.model, 123);
  assert.equal("temperature" in next, false);
  assert.equal("top_k" in next, false);
});

test("payload: missing fields stay absent, extra and nested keys preserved, input not mutated", () => {
  const original = {
    messages: [{ role: "user", content: "hi" }],
    stream: true,
    extra: { nested: { a: 1 } },
    tool_choice: "auto",
  };
  const snapshot = JSON.stringify(original);
  const next = rewriteStrixfoldPayload(original);
  assert.equal("temperature" in next, false);
  assert.equal("top_k" in next, false);
  assert.equal(next.stream, true);
  assert.deepEqual(next.extra, { nested: { a: 1 } });
  assert.equal("tool_choice" in next, false);
  assert.equal(JSON.stringify(original), snapshot);
  assert.equal(isStrixfoldCatalogModel("unknown-model"), false);
});

// ---------- submit-intercept ----------

test("submit-intercept: exact match only, whitespace and prefix go to builtin", () => {
  const calls = [];
  const submit = wrapSubmit(
    (text) => calls.push(`builtin:${text}`),
    () => calls.push("open"),
    () => calls.push("clear"),
  );
  submit("/settings ");
  submit(" /settings");
  submit("/settings-extra");
  submit("");
  assert.deepEqual(calls, ["builtin:/settings ", "builtin: /settings", "builtin:/settings-extra", "builtin:"]);
});

// TODO(ticket 35): wrapSubmit throws when openSettings/clearEditor are undefined.
test("submit-intercept: missing open/clear handlers does not throw", () => {
  const submit = wrapSubmit(undefined, undefined, undefined);
  assert.doesNotThrow(() => submit("hello"));
  assert.doesNotThrow(() => submit("/settings"));
});
