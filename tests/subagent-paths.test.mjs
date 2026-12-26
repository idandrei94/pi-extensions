import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  isPathInside,
  isAgentFileInsideDir,
  resolveContainedCwd,
} from "../extensions/pi-harness/src/subagent-paths.ts";

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sp-"));
}

test("isPathInside rejects symlink escapes and ..data false positives", () => {
  const root = tmp();
  try {
    const inside = path.join(root, "sub");
    fs.mkdirSync(inside);
    const outside = tmp();
    const link = path.join(root, "escape");
    fs.symlinkSync(outside, link, "junction");
    assert.equal(isPathInside(root, inside), true);
    assert.equal(isPathInside(root, root), true);
    assert.equal(isPathInside(root, link), false);
    const dataDir = path.join(root, "..data");
    fs.mkdirSync(dataDir);
    assert.equal(isPathInside(root, dataDir), true);
    fs.rmSync(outside, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("isAgentFileInsideDir rejects agent files reached through a symlinked dir", () => {
  const dir = tmp();
  const outside = tmp();
  try {
    const secret = path.join(outside, "secret.md");
    fs.writeFileSync(secret, "---\nname: x\ndescription: y\n---\nbody");
    const linkDir = path.join(dir, "link");
    fs.symlinkSync(outside, linkDir, "junction");
    const good = path.join(dir, "good.md");
    fs.writeFileSync(good, "---\nname: g\ndescription: d\n---\nbody");
    assert.equal(isAgentFileInsideDir(dir, path.join(linkDir, "secret.md")), false);
    assert.equal(isAgentFileInsideDir(dir, good), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("resolveContainedCwd rejects symlink escapes and ..data dirs", () => {
  const root = tmp();
  try {
    const outside = tmp();
    const link = path.join(root, "escape");
    fs.symlinkSync(outside, link, "junction");
    assert.equal(resolveContainedCwd(root, "escape").ok, false);
    assert.equal(resolveContainedCwd(root, "..").ok, false);
    const dataDir = path.join(root, "..data");
    fs.mkdirSync(dataDir);
    assert.equal(resolveContainedCwd(root, "..data").ok, true);
    assert.equal(resolveContainedCwd(root, ".").ok, true);
    fs.rmSync(outside, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
