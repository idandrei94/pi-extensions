import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchUrl,
  formatSearxngResults,
  resolveCaPath,
  resolveSearxngBaseUrl,
} from "../extensions/pi-harness/src/searsearch-core.ts";

test("base url uses SEARXNG_URL or default", () => {
  assert.equal(resolveSearxngBaseUrl({}), "https://searxng.danslab.home.net");
  assert.equal(resolveSearxngBaseUrl({ SEARXNG_URL: "https://example.test" }), "https://example.test");
});

test("search url includes query, format, page, and filters", () => {
  const url = new URL(
    buildSearchUrl(
      "https://searxng.danslab.home.net",
      { query: "opencode agent", categories: "it", language: "en", time_range: "month" },
      2,
    ),
  );
  assert.equal(url.pathname, "/search");
  assert.equal(url.searchParams.get("q"), "opencode agent");
  assert.equal(url.searchParams.get("format"), "json");
  assert.equal(url.searchParams.get("pageno"), "2");
  assert.equal(url.searchParams.get("categories"), "it");
  assert.equal(url.searchParams.get("language"), "en");
  assert.equal(url.searchParams.get("time_range"), "month");
});

test("formatSearxngResults dedupes urls and respects maxResults", () => {
  const text = formatSearxngResults(
    "test",
    [
      {
        answers: ["42"],
        corrections: ["test correction"],
        infoboxes: [{ title: "Box", content: "Info" }],
        results: [
          { title: "A", url: "https://a.test", content: "alpha", engine: "google" },
          { title: "B", url: "https://b.test", content: "beta", publishedDate: "2026-01-01" },
          { title: "A dup", url: "https://a.test", content: "dup" },
          { title: "C", url: "https://c.test", content: "gamma" },
        ],
      },
    ],
    2,
  );
  assert.match(text, /Answers: 42/);
  assert.match(text, /Corrections: test correction/);
  assert.match(text, /Info \[Box\]: Info/);
  assert.match(text, /1\. A/);
  assert.match(text, /2\. B/);
  assert.doesNotMatch(text, /3\. C/);
  assert.doesNotMatch(text, /https:\/\/c\.test/);
  assert.doesNotMatch(text, /A dup/);
});

test("resolveCaPath honors env overrides", () => {
  assert.equal(resolveCaPath({ NODE_EXTRA_CA_CERTS: "C:/ca.pem" }, "C:/Users/x"), "C:/ca.pem");
  assert.equal(resolveCaPath({}, "C:/Users/x"), "C:/Users/x/bin/mkcert-rootCA.pem");
});
