import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatSkillBlock,
  loadSkillBlocks,
  parseFrontmatterName,
  parseSkillReferences,
  resolveGoalSkills,
  skillSearchDirs,
  stripFrontmatter,
} from "../extensions/pi-harness/src/goal-skills-core.ts";

function makeSkill(root, dirName, frontmatterName, body) {
  const dir = join(root, dirName);
  mkdirSync(dir, { recursive: true });
  const nameLine = frontmatterName ? `name: ${frontmatterName}\n` : "";
  const content = `---\n${nameLine}description: test skill\n---\n${body}\n`;
  writeFileSync(join(dir, "SKILL.md"), content, "utf8");
  return dir;
}

test("parseSkillReferences extracts unique names in order", () => {
  assert.deepEqual(parseSkillReferences("fix the bug using /skill:tdd"), ["tdd"]);
  assert.deepEqual(parseSkillReferences("/skill:tdd and /skill:diagnosing-bugs"), ["tdd", "diagnosing-bugs"]);
  assert.deepEqual(parseSkillReferences("/skill:tdd then /skill:tdd again"), ["tdd"]);
  assert.deepEqual(parseSkillReferences("no skills here"), []);
  assert.deepEqual(parseSkillReferences("/skill:tdd, /skill:pr."), ["tdd", "pr"]);
  assert.deepEqual(parseSkillReferences("/skill:UPPER accepted"), ["UPPER"]);
});

test("skillSearchDirs includes user dirs always and project dirs only when trusted", () => {
  const options = { agentDir: "/agent", cwd: "/work", projectTrusted: false, homeDir: "/home" };
  assert.deepEqual(skillSearchDirs(options), [join("/agent", "skills"), join("/home", ".agents", "skills")]);
  assert.deepEqual(skillSearchDirs({ ...options, projectTrusted: true }), [
    join("/agent", "skills"),
    join("/home", ".agents", "skills"),
    join("/work", ".pi", "skills"),
    join("/work", ".agents", "skills"),
  ]);
});

test("resolveGoalSkills finds skills by frontmatter name and directory name", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-"));
  try {
    const agentDir = join(root, "agent");
    const skillsRoot = join(agentDir, "skills");
    mkdirSync(skillsRoot, { recursive: true });
    makeSkill(skillsRoot, "tdd", "tdd", "Test first.");
    makeSkill(skillsRoot, "dir-named", undefined, "No frontmatter name.");

    const options = { agentDir, cwd: join(root, "work"), projectTrusted: false, homeDir: join(root, "home") };
    const { skills, missing } = resolveGoalSkills(["tdd", "dir-named", "nope"], options);
    assert.deepEqual(
      skills.map((s) => s.name),
      ["tdd", "dir-named"],
    );
    assert.deepEqual(missing, ["nope"]);
    assert.equal(skills[0].filePath, join(skillsRoot, "tdd", "SKILL.md"));
    assert.equal(skills[0].baseDir, join(skillsRoot, "tdd"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveGoalSkills ignores project skills when not trusted", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-"));
  try {
    const agentDir = join(root, "agent");
    const cwd = join(root, "work");
    mkdirSync(join(agentDir, "skills"), { recursive: true });
    makeSkill(join(cwd, ".pi", "skills"), "project-skill", "project-skill", "Project only.");

    const untrusted = resolveGoalSkills(["project-skill"], {
      agentDir,
      cwd,
      projectTrusted: false,
      homeDir: join(root, "home"),
    });
    assert.deepEqual(untrusted.skills, []);
    assert.deepEqual(untrusted.missing, ["project-skill"]);

    const trusted = resolveGoalSkills(["project-skill"], {
      agentDir,
      cwd,
      projectTrusted: true,
      homeDir: join(root, "home"),
    });
    assert.deepEqual(
      trusted.skills.map((s) => s.name),
      ["project-skill"],
    );
    assert.deepEqual(trusted.missing, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("stripFrontmatter removes frontmatter and normalizes newlines", () => {
  assert.equal(stripFrontmatter("---\nname: x\n---\nBody text\n"), "Body text");
  assert.equal(stripFrontmatter("---\r\nname: x\r\n---\r\nBody\r\n"), "Body");
  assert.equal(stripFrontmatter("No frontmatter"), "No frontmatter");
  assert.equal(stripFrontmatter("---\nunterminated\nBody"), "---\nunterminated\nBody");
});

test("parseFrontmatterName reads name or falls back", () => {
  assert.equal(parseFrontmatterName("---\nname: tdd\n---\nbody", "fallback"), "tdd");
  assert.equal(parseFrontmatterName('---\nname: "tdd"\n---\nbody', "fallback"), "tdd");
  assert.equal(parseFrontmatterName("---\ndescription: x\n---\nbody", "fallback"), "fallback");
  assert.equal(parseFrontmatterName("no frontmatter", "fallback"), "fallback");
});

test("formatSkillBlock matches Pi's skill expansion shape", () => {
  const skill = { name: "tdd", filePath: "/skills/tdd/SKILL.md", baseDir: "/skills/tdd" };
  const block = formatSkillBlock(skill, "Test first.");
  assert.equal(
    block,
    '<skill name="tdd" location="/skills/tdd/SKILL.md">\nReferences are relative to /skills/tdd.\n\nTest first.\n</skill>',
  );
});

test("loadSkillBlocks reads files and strips frontmatter", () => {
  const root = mkdtempSync(join(tmpdir(), "goal-skills-"));
  try {
    const dir = makeSkill(root, "tdd", "tdd", "Test first.");
    const blocks = loadSkillBlocks([{ name: "tdd", filePath: join(dir, "SKILL.md"), baseDir: dir }]);
    assert.equal(blocks.length, 1);
    assert.match(blocks[0], /^<skill name="tdd" location=".*SKILL\.md">/);
    assert.match(blocks[0], /Test first\./);
    assert.equal(blocks[0].includes("description: test skill"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
