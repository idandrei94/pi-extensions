import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { isPathInside } from "./subagent-paths.ts";

export interface GoalSkill {
  name: string;
  filePath: string;
  baseDir: string;
}

export interface SkillSearchOptions {
  agentDir: string;
  cwd: string;
  projectTrusted: boolean;
  homeDir?: string;
}

/** Extract unique skill names referenced as /skill:<name> in the goal objective. */
export function parseSkillReferences(objective: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const pattern = /(?<![A-Za-z0-9._-])\/skill:([A-Za-z0-9._-]*[A-Za-z0-9_-])/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(objective)) !== null) {
    const name = match[1];
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

/** Directories Pi loads skills from, in precedence order. Project dirs require trust. */
export function skillSearchDirs(options: SkillSearchOptions): string[] {
  const home = options.homeDir ?? (process.env.HOME || homedir());
  const dirs = [join(options.agentDir, "skills"), join(home, ".agents", "skills")];
  if (options.projectTrusted) {
    dirs.push(join(options.cwd, ".pi", "skills"));
    dirs.push(join(options.cwd, ".agents", "skills"));
  }
  return dirs;
}

const MAX_SKILL_DEPTH = 8;

function findSkillFiles(
  dir: string,
  out: string[],
  root: string,
  visited: Set<string>,
  depth: number,
): void {
  if (depth > MAX_SKILL_DEPTH) return;
  let realDir: string;
  try {
    realDir = realpathSync(dir);
  } catch {
    return;
  }
  if (!isPathInside(root, realDir)) return;
  if (visited.has(realDir)) return;
  visited.add(realDir);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    let isDirectory = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const stats = statSync(full);
        isDirectory = stats.isDirectory();
        isFile = stats.isFile();
      } catch {
        continue;
      }
    }
    if (isFile && entry.name === "SKILL.md") {
      if (isPathInside(root, full)) out.push(full);
    } else if (isDirectory) {
      findSkillFiles(full, out, root, visited, depth + 1);
    }
  }
}

function normalizeNewlines(content: string): string {
  return content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** Split frontmatter from body. Returns null when the fences are missing or unclosed. */
function splitFrontmatter(content: string): { yaml: string; body: string } | null {
  const normalized = normalizeNewlines(content);
  if (!/^---[ \t]*\n/.test(normalized)) return null;
  const rest = normalized.slice(normalized.indexOf("\n") + 1);
  const closeMatch = /^---[ \t]*(?:\n|$)/m.exec(rest);
  if (!closeMatch) return null;
  return {
    yaml: rest.slice(0, closeMatch.index),
    body: rest.slice(closeMatch.index + closeMatch[0].length),
  };
}

/** Read the skill name from frontmatter, falling back to the parent directory name. */
export function parseFrontmatterName(content: string, fallback: string): string {
  const parts = splitFrontmatter(content);
  if (!parts) return fallback;
  const match = /^name:\s*(.+?)\s*$/m.exec(parts.yaml);
  if (!match) return fallback;
  const name = match[1].replace(/^["']|["']$/g, "").trim();
  return name || fallback;
}

export function stripFrontmatter(content: string): string {
  const parts = splitFrontmatter(content);
  if (!parts) return normalizeNewlines(content).trim();
  return parts.body.trim();
}

export function resolveGoalSkills(
  names: string[],
  options: SkillSearchOptions,
): { skills: GoalSkill[]; missing: string[] } {
  const available = new Map<string, GoalSkill>();
  for (const dir of skillSearchDirs(options)) {
    const files: string[] = [];
    if (existsSync(dir)) findSkillFiles(dir, files, dir, new Set<string>(), 0);
    for (const filePath of files) {
      let content: string;
      try {
        content = readFileSync(filePath, "utf-8");
      } catch {
        continue;
      }
      const baseDir = dirname(filePath);
      const name = parseFrontmatterName(content, basename(baseDir));
      if (!name || available.has(name.toLowerCase())) continue;
      available.set(name.toLowerCase(), { name, filePath, baseDir });
    }
  }
  const skills: GoalSkill[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const skill = available.get(name.toLowerCase());
    if (skill) skills.push(skill);
    else missing.push(name);
  }
  return { skills, missing };
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatSkillBlock(skill: GoalSkill, body: string): string {
  return `<skill name="${escapeAttr(skill.name)}" location="${escapeAttr(skill.filePath)}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`;
}

export function loadSkillBlocks(skills: GoalSkill[]): string[] {
  const blocks: string[] = [];
  for (const skill of skills) {
    try {
      const content = readFileSync(skill.filePath, "utf-8");
      const body = stripFrontmatter(content);
      if (body) blocks.push(formatSkillBlock(skill, body));
    } catch {
      // Skip unreadable skill files.
    }
  }
  return blocks;
}
