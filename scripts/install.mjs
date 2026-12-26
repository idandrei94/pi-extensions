#!/usr/bin/env node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const result = { agentDir: undefined, force: false, skillsSource: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--agent-dir") result.agentDir = argv[++i];
    else if (arg === "--force") result.force = true;
    else if (arg === "--skills-source") result.skillsSource = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/install.mjs [--agent-dir <dir>] [--force] [--skills-source <dir>]`);
      process.exit(0);
    }
  }
  return result;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return override === undefined ? base : override;
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    result[key] = isPlainObject(result[key]) && isPlainObject(value) ? deepMerge(result[key], value) : value;
  }
  return result;
}

function copyDir(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
}

function parseFrontmatterName(content, fallback) {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) return fallback;
  const nameMatch = /^name:\s*(.+?)\s*$/m.exec(match[1]);
  if (!nameMatch) return fallback;
  return nameMatch[1].replace(/^["']|["']$/g, "").trim() || fallback;
}

function safeSkillDirName(name) {
  const cleaned = String(name ?? "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return null;
  if (/[\\/]/.test(cleaned) || cleaned.includes("..")) return null;
  return cleaned;
}

const SKILL_VERB = { Call: "Read", call: "read", calls: "reads", calling: "reading" };

function transformSkill(content) {
  let out = content;
  out = out.replace(
    /\b(Call|call|calls|calling) the Skill tool twice, for ("[^"]+") and ("[^"]+")/g,
    (_, verb, a, b) => `${SKILL_VERB[verb]} the skill files for ${a} and ${b} (use the read tool on their SKILL.md)`,
  );
  out = out.replace(
    /\b(Call|call|calls|calling) the Skill tool with ("[^"]+"|`[^`]+`)/g,
    (_, verb, target) => `${SKILL_VERB[verb]} the skill file for ${target} (use the read tool on its SKILL.md)`,
  );
  out = out.replace(
    /\b(Call|call|calls|calling) the Skill tool for\b/g,
    (_, verb) => `${SKILL_VERB[verb]} the skill files for`,
  );
  out = out.replace(/\bSkill tool\b/g, "skill file (use the read tool on its SKILL.md)");
  out = out.replace(/skill:\/\/([a-z0-9-]+)/g, "the skill file for $1");
  return out;
}

function walkSkillFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name === "SKILL.md") files.push(full);
    }
  }
  return files;
}

function installSkillsFromSource(agentDir, source, { transform = false } = {}) {
  const skillsDir = path.join(agentDir, "skills");
  fs.mkdirSync(skillsDir, { recursive: true });
  let installed = 0;
  if (!source || !fs.existsSync(source)) return installed;
  for (const skillFile of walkSkillFiles(source)) {
    const sourceDir = path.dirname(skillFile);
    const content = fs.readFileSync(skillFile, "utf8");
    const name = parseFrontmatterName(content, path.basename(sourceDir));
    const safeName = safeSkillDirName(name);
    if (!safeName) {
      console.warn(`  skills: skipped ${skillFile} (unsafe skill name: ${name})`);
      continue;
    }
    const destDir = path.join(skillsDir, safeName);
    const resolvedSkillsDir = path.resolve(skillsDir);
    const resolvedDest = path.resolve(destDir);
    if (resolvedDest !== resolvedSkillsDir && !resolvedDest.startsWith(resolvedSkillsDir + path.sep)) {
      console.warn(`  skills: skipped ${skillFile} (destination escapes skills dir)`);
      continue;
    }
    copyDir(sourceDir, destDir);
    if (transform) {
      const destSkillFile = path.join(destDir, "SKILL.md");
      fs.writeFileSync(destSkillFile, transformSkill(content), "utf8");
    }
    installed++;
  }
  return installed;
}

function installSkills(agentDir, extraSource) {
  const repoSkills = path.join(repoRoot, "skills");
  // skills/ is already Pi-ready; copy it verbatim.
  installSkillsFromSource(agentDir, repoSkills);
  if (extraSource && fs.existsSync(extraSource) && path.resolve(extraSource) !== path.resolve(repoSkills)) {
    // External workspace skills are still OpenCode-flavoured; transform on install.
    installSkillsFromSource(agentDir, extraSource, { transform: true });
  }
  const skillsDir = path.join(agentDir, "skills");
  return fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(skillsDir, entry.name, "SKILL.md"))).length;
}

const args = parseArgs(process.argv.slice(2));
const agentDir = path.resolve(
  args.agentDir || process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"),
);

fs.mkdirSync(agentDir, { recursive: true });
console.log(`Installing pi-harness into ${agentDir}`);

// 1. Extension package
copyDir(
  path.join(repoRoot, "extensions", "pi-harness"),
  path.join(agentDir, "extensions", "pi-harness"),
);
console.log("  extension: extensions/pi-harness");

// 2. Agents
const agentsSource = path.join(repoRoot, "agents");
const agentsDest = path.join(agentDir, "agents");
fs.mkdirSync(agentsDest, { recursive: true });
let agentCount = 0;
if (fs.existsSync(agentsSource)) {
  for (const file of fs.readdirSync(agentsSource)) {
    if (!file.endsWith(".md")) continue;
    copyFile(path.join(agentsSource, file), path.join(agentsDest, file));
    agentCount++;
  }
}
console.log(`  agents: ${agentCount} files`);

// 2b. Themes
const themesSource = path.join(repoRoot, "themes");
const themesDest = path.join(agentDir, "themes");
fs.mkdirSync(themesDest, { recursive: true });
let themeCount = 0;
if (fs.existsSync(themesSource)) {
  for (const file of fs.readdirSync(themesSource)) {
    if (!file.endsWith(".json")) continue;
    copyFile(path.join(themesSource, file), path.join(themesDest, file));
    themeCount++;
  }
}
console.log(`  themes: ${themeCount} files`);

// 3. Skills (repo bundle first, then optional workspace sync source)
const workspaceSkills = "D:\\projects\\ai\\omp\\.opencode\\skills";
const extraSkillsSource =
  args.skillsSource ||
  process.env.PI_HARNESS_SKILLS_SOURCE ||
  (fs.existsSync(workspaceSkills) ? workspaceSkills : undefined);
const skillCount = installSkills(agentDir, extraSkillsSource);
console.log(
  `  skills: ${skillCount} installed (bundle: skills/, extra: ${extraSkillsSource ?? "none"})`,
);

// 4. Settings (merge, preserving unrelated user keys)
const templateSettings = readJson(path.join(repoRoot, "config", "settings.json")) ?? {};
const settingsPath = path.join(agentDir, "settings.json");
const existingSettings = fs.existsSync(settingsPath) ? readJson(settingsPath) : undefined;
if (fs.existsSync(settingsPath) && existingSettings === undefined) {
  fs.copyFileSync(settingsPath, `${settingsPath}.bak`);
  console.log("  settings: existing file was not valid JSON; backed up to settings.json.bak");
}
// Existing user settings win over the template so re-installs do not reset them.
const mergedSettings = deepMerge(templateSettings, existingSettings ?? {});
if (fs.existsSync(settingsPath)) {
  try {
    fs.copyFileSync(settingsPath, `${settingsPath}.bak`);
  } catch {}
}
fs.writeFileSync(settingsPath, `${JSON.stringify(mergedSettings, null, 2)}\n`, "utf8");
console.log("  settings: merged config/settings.json");

// 5. SYSTEM.md and global AGENTS.md
const systemDest = path.join(agentDir, "SYSTEM.md");
if (args.force || !fs.existsSync(systemDest)) {
  copyFile(path.join(repoRoot, "config", "SYSTEM.md"), systemDest);
  console.log("  SYSTEM.md: installed");
} else {
  console.log("  SYSTEM.md: kept existing (use --force to replace)");
}

const agentsMdDest = path.join(agentDir, "AGENTS.md");
if (args.force || !fs.existsSync(agentsMdDest)) {
  const opencodeAgents = path.join(os.homedir(), ".config", "opencode", "AGENTS.md");
  const source = fs.existsSync(opencodeAgents) ? opencodeAgents : path.join(repoRoot, "config", "AGENTS.md");
  copyFile(source, agentsMdDest);
  console.log(`  AGENTS.md: installed from ${source}`);
} else {
  console.log("  AGENTS.md: kept existing (use --force to replace)");
}

const caCandidates = [
  process.env.NODE_EXTRA_CA_CERTS,
  process.env.CURL_CA_BUNDLE,
  path.join(os.homedir(), "bin", "mkcert-rootCA.pem"),
  path.join(agentDir, "certs", "mkcert-rootCA.pem"),
].filter(Boolean);
const caPath = caCandidates.find((candidate) => fs.existsSync(candidate));
console.log(caPath ? `  CA: ${caPath} (trusted in-process by the extension)` : "  CA: no mkcert root CA found; set NODE_EXTRA_CA_CERTS if needed");
console.log("Done. Start Pi normally; the extension loads from the agent extensions directory.");
