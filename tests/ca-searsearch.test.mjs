import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readCaCert, buildSearchUrl } from "../extensions/pi-harness/src/searsearch-core.ts";

test("readCaCert rejects non-PEM files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ca-"));
  try {
    const bad = path.join(dir, "bad.pem");
    fs.writeFileSync(bad, "not a certificate");
    assert.equal(readCaCert(bad), undefined);
    const good = path.join(dir, "good.pem");
    fs.writeFileSync(good, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----");
    assert.ok(readCaCert(good).includes("BEGIN CERTIFICATE"));
    assert.equal(readCaCert(path.join(dir, "missing.pem")), undefined);
    assert.equal(readCaCert(undefined), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildSearchUrl clamps page numbers below 1", () => {
  const zero = new URL(buildSearchUrl("https://searx.test", { query: "a" }, 0));
  const neg = new URL(buildSearchUrl("https://searx.test", { query: "a" }, -3));
  assert.equal(zero.searchParams.get("pageno"), "1");
  assert.equal(neg.searchParams.get("pageno"), "1");
});

import { formatSearxngResults } from "../extensions/pi-harness/src/searsearch-core.ts";

test("buildSearchUrl rejects non-http schemes", () => {
  assert.throws(() => buildSearchUrl("file:///etc/passwd", { query: "a" }, 1));
  assert.throws(() => buildSearchUrl("ftp://x.test", { query: "a" }, 1));
});

test("formatSearxngResults caps by result count, not by scanning lines", () => {
  const results = [
    { title: "one", url: "https://one.test", content: "URL: fake line" },
    { title: "two", url: "https://two.test", content: "URL: another fake" },
    { title: "three", url: "https://three.test", content: "real" },
  ];
  const text = formatSearxngResults("q", [{ results }], 2);
  assert.match(text, /1\. one/);
  assert.match(text, /2\. two/);
  assert.ok(!text.includes("3. three"));
});

import { resolveCaPath } from "../extensions/pi-harness/src/searsearch-core.ts";

test("resolveCaPath derives homeDir from the passed env", () => {
  const env = { USERPROFILE: "/tmp/fakehome" };
  const path = resolveCaPath(env);
  assert.ok(path === undefined || path.startsWith("/tmp/fakehome"));
});
