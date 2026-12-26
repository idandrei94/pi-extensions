import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveGoalSkills } from "../extensions/pi-harness/src/goal-skills-core.ts";

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "gsk-"));
}

function writeSkill(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: d\n---\nbody of ${name}`);
}

test("skill discovery ignores symlinks pointing outside the skills root", () => {
  const root = tmp();
  const outside = tmp();
  try {
    const agentDir = path.join(root, "agent");
    const skillsDir = path.join(agentDir, "skills");
    writeSkill(path.join(skillsDir, "good"), "good");
    writeSkill(path.join(outside, "evil"), "evil");
    fs.symlinkSync(outside, path.join(skillsDir, "escape"), "junction");
    const { skills, missing } = resolveGoalSkills(["good", "evil"], {
      agentDir,
      cwd: root,
      projectTrusted: false,
      homeDir: path.join(root, "home"),
    });
    assert.deepEqual(skills.map((s) => s.name), ["good"]);
    assert.deepEqual(missing, ["evil"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("skill discovery terminates on a symlink cycle", () => {
  const root = tmp();
  try {
    const agentDir = path.join(root, "agent");
    const skillsDir = path.join(agentDir, "skills");
    writeSkill(path.join(skillsDir, "good"), "good");
    fs.symlinkSync(skillsDir, path.join(skillsDir, "loop"), "junction");
    const { skills } = resolveGoalSkills(["good"], {
      agentDir,
      cwd: root,
      projectTrusted: false,
      homeDir: path.join(root, "home"),
    });
    assert.deepEqual(skills.map((s) => s.name), ["good"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("skill discovery caps recursion depth", () => {
  const root = tmp();
  try {
    const agentDir = path.join(root, "agent");
    const skillsDir = path.join(agentDir, "skills");
    let deep = skillsDir;
    for (let i = 0; i < 12; i++) deep = path.join(deep, `d${i}`);
    writeSkill(deep, "deep");
    const { skills, missing } = resolveGoalSkills(["deep"], {
      agentDir,
      cwd: root,
      projectTrusted: false,
      homeDir: path.join(root, "home"),
    });
    assert.deepEqual(skills, []);
    assert.deepEqual(missing, ["deep"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
