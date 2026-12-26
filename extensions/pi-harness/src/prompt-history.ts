import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const DEFAULT_LIMIT = 100;
let agentDirOverride: string | undefined;

function defaultAgentDir(): string {
  const envDir = process.env.PI_CODING_AGENT_DIR;
  if (envDir && envDir.trim()) return envDir;
  return path.join(os.homedir(), ".pi", "agent");
}

export function setHistoryAgentDir(dir: string | undefined): void {
  agentDirOverride = dir;
}

export function historyFilePath(): string {
  return path.join(agentDirOverride ?? defaultAgentDir(), "prompt-history.json");
}

export function loadHistory(limit = DEFAULT_LIMIT): string[] {
  try {
    const file = historyFilePath();
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!Array.isArray(parsed)) return [];
    const entries = parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
    const seen = new Set<string>();
    const unique = entries.filter((item) => {
      if (seen.has(item)) return false;
      seen.add(item);
      return true;
    });
    // File stores newest first; keep the most recent `limit` entries.
    return unique.slice(0, Math.max(0, limit));
  } catch {
    return [];
  }
}

export function saveHistory(entries: string[], limit = DEFAULT_LIMIT): void {
  try {
    const file = historyFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const trimmed = entries.map((item) => item.trim()).filter(Boolean).slice(0, Math.max(0, limit));
    const data = `${JSON.stringify(trimmed, null, 2)}\n`;
    // Atomic write: temp file then rename, with restrictive permissions.
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, data, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // History persistence is best-effort; never break the editor.
  }
}

export function addHistoryEntry(entries: string[], text: string, limit = DEFAULT_LIMIT): string[] {
  const trimmed = text.trim();
  if (!trimmed) return entries;
  const next = entries.filter((item) => item !== trimmed);
  next.unshift(trimmed);
  if (next.length > limit) next.length = limit;
  return next;
}

export function isInternalNudge(text: string): boolean {
  return (
    text.startsWith("I noticed you are getting stuck in a thinking loop") ||
    text.startsWith("You are getting stuck in a thinking loop") ||
    text.startsWith("You appear to be stuck and not making progress") ||
    text.startsWith("You appear to be repeating yourself in your thinking") ||
    text.startsWith("You appear to need user input to make progress")
  );
}

export function extractHistoryFromSession(branch: any[]): string[] {
  const entries: string[] = [];
  for (const entry of branch) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.type === "message" && entry.message?.role === "user") {
      const text = extractText(entry.message.content).trim();
      if (!text) continue;
      // A goal kickoff is sent as a hidden custom message, so Pi does not
      // persist the user's `/goal <objective>` command as a user message.
      // Reconstruct the command from the kickoff's objective instead.
      if (text.includes("\n<untrusted_objective>") || text.startsWith("<untrusted_objective>")) continue;
      // Loop-guard nudges are sent as real user messages; keep them out of
      // the user's prompt history.
      if (isInternalNudge(text)) continue;
      entries.push(text);
    } else if (entry.type === "custom_message" && entry.customType === "goal-kickoff") {
      const objective = extractGoalObjective(entry.content);
      if (objective) entries.push(`/goal ${objective}`);
    } else if (entry.type === "message" && entry.message?.role === "bashExecution") {
      const command = typeof entry.message.command === "string" ? entry.message.command.trim() : "";
      if (command) entries.push(entry.message.excludeFromContext ? `!!${command}` : `!${command}`);
    }
  }
  return entries;
}

function escapeXml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function extractGoalObjective(content: unknown): string | undefined {
  const text = extractText(content);
  const match = /<untrusted_objective>([\s\S]*?)<\/untrusted_objective>/.exec(text);
  if (!match) return undefined;
  return match[1]
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}
