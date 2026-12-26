import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSkillReferences,
  stripFrontmatter,
  parseFrontmatterName,
} from "../extensions/pi-harness/src/goal-skills-core.ts";
import { unquote } from "../extensions/pi-harness/src/goal-state.ts";

test("parseSkillReferences ignores URLs and accepts underscores and uppercase", () => {
  assert.deepEqual(parseSkillReferences("see https://x.com/skill:foo"), []);
  assert.deepEqual(parseSkillReferences("/skill:my_skill"), ["my_skill"]);
  assert.deepEqual(parseSkillReferences("/skill:Foo"), ["Foo"]);
  assert.deepEqual(parseSkillReferences("use /skill:tdd then /skill:tdd"), ["tdd"]);
});

test("stripFrontmatter requires a full closing fence line", () => {
  assert.equal(stripFrontmatter("---\nname: a\n---x\nbody"), "---\nname: a\n---x\nbody");
  assert.equal(stripFrontmatter("---\nname: a\n---\nbody"), "body");
  assert.equal(stripFrontmatter("---\nname: a\n---  \nbody"), "body");
});

test("parseFrontmatterName rejects a partial closing fence", () => {
  assert.equal(parseFrontmatterName("---\nname: a\n---x\nbody", "fallback"), "fallback");
  assert.equal(parseFrontmatterName("---\nname: a\n---\nbody", "fallback"), "a");
});

test("unquote does not mangle multiple quoted segments", () => {
  assert.equal(unquote('"a" and "b"'), '"a" and "b"');
  assert.equal(unquote('"pause"'), "pause");
  assert.equal(unquote("'it's'"), "'it's'");
  assert.equal(unquote("plain"), "plain");
});
