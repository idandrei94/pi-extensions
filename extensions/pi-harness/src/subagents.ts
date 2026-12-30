import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import { StringEnum } from "@earendil-works/pi-ai";
import {
  CONFIG_DIR_NAME,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  getAgentDir,
  parseFrontmatter,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { HarnessConfig } from "./config.ts";
import { formatTokens } from "./metrics-calc.ts";
import { killProcessTree } from "./process-tree.ts";
import { Semaphore } from "./semaphore.ts";
import { isAgentFileInsideDir, resolveContainedCwd } from "./subagent-paths.ts";
import { getFinalOutput, substitutePrevious } from "./subagent-output.ts";
import { wrapUpDelayMs, wrapUpMinutes } from "./subagent-timeout.ts";
import { truncateUtf8 } from "./job-output.ts";
import {
  finishSubagent,
  getSubagent,
  isActiveSubagentStatus,
  listSubagents,
  registerSubagent,
  updateSubagent,
  type SubagentRecord,
  type SubagentStatus,
} from "./subagent-registry.ts";
import { buildDetailLines, formatAgentStats, formatElapsed, statusGlyph } from "./subagent-panel-core.ts";
import { sanitizeLine } from "./terminal-text.ts";

type AgentScope = "user" | "project" | "both";

interface AgentConfig {
  name: string;
  description: string;
  tools?: string[];
  model?: string;
  thinking?: ThinkingLevel;
  systemPrompt: string;
  source: "user" | "project";
  filePath: string;
}

interface UsageStats {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  cost: number;
  contextTokens: number;
  turns: number;
}

type ChildStatus = SubagentStatus;

interface SingleResult {
  id: string;
  agent: string;
  agentSource: "user" | "project" | "unknown";
  task: string;
  status: ChildStatus;
  exitCode: number | null;
  messages: Message[];
  stderr: string;
  usage: UsageStats;
  model?: string;
  stopReason?: string;
  errorMessage?: string;
  terminationSignal?: NodeJS.Signals;
  step?: number;
  startedAt: number;
  runningAt?: number;
  endedAt?: number;
}

interface SubagentDetails {
  mode: "single" | "parallel" | "chain";
  results: SingleResult[];
  isError: boolean;
}

const TRUNCATION_NOTICE_RESERVE = 256;
const COLLAPSED_ITEM_COUNT = 10;

function emptyUsage(): UsageStats {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, contextTokens: 0, turns: 0 };
}

function formatUsageStats(usage: UsageStats, model?: string): string {
  const parts: string[] = [];
  if (usage.turns) parts.push(`${usage.turns} turn${usage.turns > 1 ? "s" : ""}`);
  if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
  if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
  if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
  if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
  if (usage.reasoning) parts.push(`think:${formatTokens(usage.reasoning)}`);
  if (usage.contextTokens) parts.push(`ctx:${formatTokens(usage.contextTokens)}`);
  if (model) parts.push(model);
  return parts.join(" ");
}

function parseToolList(value: unknown): string[] | undefined {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const tools = raw
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim())
    .filter(Boolean);
  return tools.length > 0 ? tools : undefined;
}

function parseThinking(value: unknown): ThinkingLevel | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(normalized)) {
    return normalized as ThinkingLevel;
  }
  return undefined;
}

function loadAgentsFromDir(dir: string, source: "user" | "project"): AgentConfig[] {
  const agents: AgentConfig[] = [];
  if (!fs.existsSync(dir)) return agents;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return agents;
  }
  for (const entry of entries) {
    if (!entry.name.endsWith(".md")) continue;
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const filePath = path.join(dir, entry.name);
    if (!isAgentFileInsideDir(dir, filePath)) continue;
    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf-8");
    } catch {
      continue;
    }
    const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(content);
    if (typeof frontmatter.name !== "string" || typeof frontmatter.description !== "string") continue;
    agents.push({
      name: frontmatter.name,
      description: frontmatter.description,
      tools: parseToolList(frontmatter.tools),
      model: typeof frontmatter.model === "string" ? frontmatter.model : undefined,
      thinking: parseThinking(frontmatter.thinking ?? frontmatter["thinking-level"]),
      systemPrompt: body,
      source,
      filePath,
    });
  }
  return agents;
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function findNearestProjectAgentsDir(cwd: string): string | null {
  let currentDir = cwd;
  while (true) {
    const candidate = path.join(currentDir, CONFIG_DIR_NAME, "agents");
    if (isDirectory(candidate)) return candidate;
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) return null;
    currentDir = parentDir;
  }
}

function discoverAgents(
  cwd: string,
  scope: AgentScope,
  allowProject: boolean,
): { agents: AgentConfig[]; projectAgentsDir: string | null } {
  const userDir = path.join(getAgentDir(), "agents");
  const projectAgentsDir = allowProject ? findNearestProjectAgentsDir(cwd) : null;
  const userAgents = scope === "project" ? [] : loadAgentsFromDir(userDir, "user");
  const projectAgents = scope === "user" || !projectAgentsDir ? [] : loadAgentsFromDir(projectAgentsDir, "project");
  const map = new Map<string, AgentConfig>();
  if (scope === "both") {
    for (const agent of userAgents) map.set(agent.name, agent);
    for (const agent of projectAgents) map.set(agent.name, agent);
  } else if (scope === "user") {
    for (const agent of userAgents) map.set(agent.name, agent);
  } else {
    for (const agent of projectAgents) map.set(agent.name, agent);
  }
  return { agents: Array.from(map.values()), projectAgentsDir };
}

function isFailedResult(result: SingleResult): boolean {
  return result.status === "failed" || result.status === "aborted" || result.status === "timed_out";
}

function getFailureEvidence(result: SingleResult): string {
  const evidence: string[] = [];
  const seen = new Set<string>();
  const add = (label: string, value: string | undefined) => {
    const text = value?.trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    evidence.push(`${label}: ${text}`);
  };
  add("Error", result.errorMessage);
  add("Signal", result.terminationSignal);
  add("stderr", result.stderr);
  add("Assistant output", getFinalOutput(result.messages));
  return evidence.join("\n\n") || "(no output)";
}

function getResultOutput(result: SingleResult): string {
  return isFailedResult(result) ? getFailureEvidence(result) : getFinalOutput(result.messages) || "(no output)";
}

function truncateModelOutput(output: string): string {
  const initial = truncateHead(output);
  if (!initial.truncated) return output;
  const body = truncateHead(output, {
    maxLines: DEFAULT_MAX_LINES - 2,
    maxBytes: DEFAULT_MAX_BYTES - TRUNCATION_NOTICE_RESERVE,
  });
  const omittedBytes = initial.totalBytes - body.outputBytes;
  const notice = `[Output truncated: ${omittedBytes} bytes omitted. Full output preserved in tool details.]`;
  return body.content ? `${body.content}\n\n${notice}` : notice;
}

function getPiInvocation(args: string[]): { command: string; args: string[] } {
  const currentScript = process.argv[1];
  const isBunVirtualScript =
    currentScript !== undefined &&
    (currentScript.startsWith("/$bunfs/root/") || /^[A-Za-z]:[\\/]~BUN[\\/]root[\\/]/.test(currentScript));
  if (currentScript && !isBunVirtualScript && fs.existsSync(currentScript)) {
    return { command: process.execPath, args: [currentScript, ...args] };
  }
  const execName = path.basename(process.execPath).toLowerCase();
  const isGenericRuntime = /^(node|bun)(\.exe)?$/.test(execName);
  if (!isGenericRuntime) return { command: process.execPath, args };
  return { command: "pi", args };
}

async function writePromptToTempFile(agentName: string, prompt: string): Promise<{ dir: string; filePath: string }> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pi-subagent-"));
  const safeName = agentName.replace(/[^\w.-]+/g, "_");
  const filePath = path.join(tmpDir, `prompt-${safeName}.md`);
  await fs.promises.writeFile(filePath, prompt, { encoding: "utf-8", mode: 0o600 });
  return { dir: tmpDir, filePath };
}

interface ProcessOutcome {
  code: number | null;
  signal: NodeJS.Signals | null;
  spawnError?: Error;
}

export function registerSubagents(pi: ExtensionAPI, config: HarnessConfig) {
  // Recursion depth 1: a subagent child must not register the task tool.
  if (process.env.PI_HARNESS_SUBAGENT_DEPTH || process.env.PI_HARNESS_DISABLE_SUBAGENTS) return;

  const semaphore = new Semaphore(config.subagents.maxConcurrency);
  const maxParallelTasks = Math.max(1, config.subagents.maxParallelTasks);
  const healthMinutes = Math.round(config.subagents.healthCheckIntervalMs / 60000);
  const timeoutMinutes = Math.round(config.subagents.hardTimeoutMs / 60000);

  const notifySession = (ctx: any, customType: string, content: string) => {
    const isIdle = typeof ctx?.isIdle === "function" ? ctx.isIdle() : true;
    const options = isIdle ? { triggerTurn: true } : { triggerTurn: true, deliverAs: "followUp" as const };
    pi.sendMessage({ customType, content, display: true }, options);
  };

  const escapeTag = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const renderSubagentStarted = (record: SubagentRecord): string =>
    `<subagent-started id="${record.id}" agent="${record.agent}">\nQueued subagent ${record.id} (${record.agent}) started running: ${escapeTag(record.task)}\n</subagent-started>`;

  const renderSubagentHealth = (record: SubagentRecord): string => {
    const elapsed = formatElapsed(record.runningAt ?? record.startedAt, undefined, Date.now());
    const usage = formatUsageStats(record.usage, record.model);
    return `<subagent-health id="${record.id}" agent="${record.agent}" state="running" elapsed="${elapsed}">\nSubagent ${record.id} (${record.agent}) is still running after ${elapsed}${usage ? ` (${usage})` : ""}. Check its status and output with the task tool (action "output" or "list") and decide whether to keep it or abort it. Subagents have a hard timeout of ${timeoutMinutes} minutes.\n</subagent-health>`;
  };

  const renderSubagentResult = (result: SingleResult): string => {
    const elapsed = formatElapsed(result.runningAt ?? result.startedAt, result.endedAt, Date.now());
    const body = truncateModelOutput(getResultOutput(result));
    return `<subagent-result id="${result.id}" agent="${result.agent}" state="${result.status}" elapsed="${elapsed}">\n${body}\n</subagent-result>`;
  };

  const renderGroupResult = (mode: "parallel" | "chain", results: SingleResult[]): string => {
    const succeeded = results.filter((r) => !isFailedResult(r)).length;
    const lines = results.map(
      (r) => `${r.id} (${r.agent}) ${r.status}${isFailedResult(r) && r.errorMessage ? `: ${r.errorMessage}` : ""}`,
    );
    return `<subagent-group-result mode="${mode}" total="${results.length}" succeeded="${succeeded}">\n${lines.join("\n")}\n</subagent-group-result>`;
  };

  pi.on("tool_result", (event) => {
    if (event.toolName !== "task") return;
    const details = event.details as SubagentDetails | undefined;
    if (details?.isError) return { isError: true };
  });

  async function runSingleAgent(
    ctx: any,
    recordId: string,
    agentName: string,
    task: string,
    resolved: { agent?: AgentConfig; available: AgentConfig[]; cwd: string; cwdError?: string },
    step: number | undefined,
    controller: AbortController,
  ): Promise<SingleResult> {
    const agent = resolved.agent!;
    const model = agent.model ?? config.subagents.defaultModel;
    const thinking = agent.thinking ?? config.subagents.defaultThinking;
    const currentResult: SingleResult = {
      id: recordId,
      agent: agentName,
      agentSource: agent.source,
      task,
      status: "queued",
      exitCode: null,
      messages: [],
      stderr: "",
      usage: emptyUsage(),
      model,
      step,
      startedAt: Date.now(),
    };

    const syncRecord = () => {
      updateSubagent(recordId, {
        status: currentResult.status,
        model: currentResult.model,
        usage: { ...currentResult.usage },
        messages: currentResult.messages,
        errorMessage: currentResult.errorMessage,
        runningAt: currentResult.runningAt,
      });
    };

    let finished = false;
    const finish = (status: SubagentStatus): SingleResult => {
      if (finished) return currentResult;
      finished = true;
      currentResult.status = status;
      currentResult.endedAt = Date.now();
      syncRecord();
      finishSubagent(recordId, {
        status,
        errorMessage: currentResult.errorMessage,
        runningAt: currentResult.runningAt,
        endedAt: currentResult.endedAt,
      });
      notifySession(ctx, "subagent-result", renderSubagentResult(currentResult));
      if (ctx.hasUI) {
        const label = agentName.charAt(0).toUpperCase() + agentName.slice(1);
        ctx.ui.notify(`↳ ${label} finished · ${task}`, "info");
      }
      pi.events.emit("subagents:usage", {
        agent: agentName,
        model: currentResult.model,
        usage: { ...currentResult.usage },
        status: currentResult.status,
      });
      pi.appendUsage({
        kind: "subagent",
        provider: config.provider.id,
        model: currentResult.model ?? config.subagents.defaultModel,
        usage: {
          input: currentResult.usage.input,
          output: currentResult.usage.output,
          cacheRead: currentResult.usage.cacheRead,
          cacheWrite: currentResult.usage.cacheWrite,
          reasoning: currentResult.usage.reasoning,
          totalTokens: currentResult.usage.contextTokens,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: currentResult.usage.cost },
        },
        note: `${agentName}|${currentResult.status}`,
      });
      return currentResult;
    };

    let release: (() => void) | undefined;
    try {
      const wasQueued = semaphore.stats.active >= semaphore.stats.max;
      try {
        release = await semaphore.acquire(controller.signal);
      } catch (error) {
        currentResult.errorMessage = controller.signal.aborted
          ? "Subagent was aborted before starting"
          : error instanceof Error
            ? error.message
            : String(error);
        return finish(controller.signal.aborted ? "aborted" : "failed");
      }
      if (controller.signal.aborted) {
        currentResult.errorMessage = "Subagent was aborted before starting";
        return finish("aborted");
      }

      currentResult.status = "running";
      currentResult.runningAt = Date.now();
      syncRecord();
      if (wasQueued) {
        const record = getSubagent(recordId);
        if (record) notifySession(ctx, "subagent-started", renderSubagentStarted(record));
      }

      let tmpPromptDir: string | null = null;
      let tmpPromptPath: string | null = null;
      let inboxPath: string | null = null;
      try {
        const args: string[] = ["--mode", "json", "-p", "--no-session"];
        args.push("--model", model);
        args.push("--thinking", thinking);
        if (agent.tools && agent.tools.length > 0) args.push("--tools", agent.tools.join(","));
        if (agent.systemPrompt.trim()) {
          const tmp = await writePromptToTempFile(agent.name, agent.systemPrompt);
          tmpPromptDir = tmp.dir;
          tmpPromptPath = tmp.filePath;
          args.push("--append-system-prompt", tmpPromptPath);
        }
        if (!tmpPromptDir) {
          tmpPromptDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pi-subagent-"));
        }
        inboxPath = path.join(tmpPromptDir, "inbox.md");
        const env = {
          ...process.env,
          PI_HARNESS_SUBAGENT_DEPTH: String(Number(process.env.PI_HARNESS_SUBAGENT_DEPTH ?? "0") + 1),
          PI_HARNESS_DISABLE_SUBAGENTS: "1",
          PI_HARNESS_SUBAGENT_INBOX: inboxPath,
        };

        let wasAborted = false;
        let timedOut = false;
        const outcome = await new Promise<ProcessOutcome>((resolve) => {
          const invocation = getPiInvocation(args);
          let settled = false;
          let exited = false;
          let closed = false;
          let killTimer: ReturnType<typeof setTimeout> | undefined;
          let graceTimer: ReturnType<typeof setTimeout> | undefined;
          let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
          let warnTimer: ReturnType<typeof setTimeout> | undefined;
          let settleTimer: ReturnType<typeof setTimeout> | undefined;
          let healthTimer: ReturnType<typeof setInterval> | undefined;
          let buffer = "";
          let proc: ReturnType<typeof spawn>;

          const processLine = (line: string) => {
            if (!line.trim()) return;
            let event: any;
            try {
              event = JSON.parse(line);
            } catch {
              return;
            }
            if (event.type !== "message_end") return;
            const eventMessage = event.message;
            if (!eventMessage || !["user", "assistant", "toolResult"].includes(eventMessage.role)) return;
            const message = eventMessage as Message;
            currentResult.messages.push(message);
            if (currentResult.messages.length > 500) currentResult.messages.shift();
            if (message.role === "assistant") {
              currentResult.usage.turns++;
              currentResult.usage.input += message.usage?.input ?? 0;
              currentResult.usage.output += message.usage?.output ?? 0;
              currentResult.usage.cacheRead += message.usage?.cacheRead ?? 0;
              currentResult.usage.cacheWrite += message.usage?.cacheWrite ?? 0;
              currentResult.usage.reasoning += message.usage?.reasoning ?? 0;
              currentResult.usage.cost += message.usage?.cost?.total ?? 0;
              currentResult.usage.contextTokens = message.usage?.totalTokens ?? currentResult.usage.contextTokens;
              if (!currentResult.model) currentResult.model = message.model;
              currentResult.stopReason = message.stopReason;
              currentResult.errorMessage = message.errorMessage;
            }
            syncRecord();
          };

          const finishProcess = (result: ProcessOutcome) => {
            if (settled) return;
            settled = true;
            closed = true;
            if (killTimer) clearTimeout(killTimer);
            if (graceTimer) clearTimeout(graceTimer);
            if (timeoutTimer) clearTimeout(timeoutTimer);
            if (warnTimer) clearTimeout(warnTimer);
            if (settleTimer) clearTimeout(settleTimer);
            if (healthTimer) clearInterval(healthTimer);
            controller.signal.removeEventListener("abort", abortProcess);
            resolve(result);
          };
          const killTree = (sig: NodeJS.Signals) => {
            killProcessTree(proc?.pid, sig, { detached: process.platform !== "win32" });
          };
          const abortProcess = () => {
            if (closed || exited || proc.exitCode !== null || proc.signalCode !== null) return;
            wasAborted = true;
            if (healthTimer) clearInterval(healthTimer);
            if (warnTimer) clearTimeout(warnTimer);
            killTree("SIGTERM");
            killTimer = setTimeout(() => {
              if (!closed && !exited) {
                killTree("SIGKILL");
                settleTimer = setTimeout(() => {
                  if (settled) return;
                  proc.stdout?.destroy();
                  proc.stderr?.destroy();
                  finishProcess({ code: null, signal: "SIGKILL" });
                }, 5000);
              }
            }, 5000);
          };

          try {
            proc = spawn(invocation.command, invocation.args, {
              cwd: resolved.cwd,
              env,
              shell: false,
              stdio: ["pipe", "pipe", "pipe"],
              detached: process.platform !== "win32",
            });
            // Pass the task via stdin so long chain prompts do not hit Windows
            // command-line limits.
            proc.stdin?.on("error", () => {});
            proc.stdin?.end(`Task: ${task}`, "utf8");
          } catch (error) {
            finishProcess({
              code: null,
              signal: null,
              spawnError: error instanceof Error ? error : new Error(String(error)),
            });
            return;
          }

          healthTimer = setInterval(() => {
            const record = getSubagent(recordId);
            if (!record || record.status !== "running") return;
            if (timedOut || wasAborted) return;
            if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return;
            notifySession(ctx, "subagent-health", renderSubagentHealth(record));
          }, config.subagents.healthCheckIntervalMs);

          if (config.subagents.hardTimeoutMs > 0) {
            timeoutTimer = setTimeout(() => {
              timedOut = true;
              if (healthTimer) clearInterval(healthTimer);
              abortProcess();
            }, config.subagents.hardTimeoutMs);

            const warnDelay = wrapUpDelayMs(config.subagents.hardTimeoutMs);
            if (warnDelay > 0 && inboxPath) {
              const minutesLeft = wrapUpMinutes(config.subagents.hardTimeoutMs);
              warnTimer = setTimeout(() => {
                const record = getSubagent(recordId);
                if (!record || record.status !== "running") return;
                const message = `You are running out of time: this subagent will be killed in about ${minutesLeft} minute${minutesLeft === 1 ? "" : "s"}. Wrap up your task now and report back, making clear what you did and what was left out because of time constraints.`;
                try {
                  const tmp = `${inboxPath}.tmp`;
                  fs.writeFileSync(tmp, message, "utf8");
                  try {
                    fs.unlinkSync(inboxPath);
                  } catch {}
                  fs.renameSync(tmp, inboxPath);
                } catch {}
              }, warnDelay);
            }
          }
          updateSubagent(recordId, { abort: abortProcess });

          proc.stdout?.on("data", (data) => {
            const lines = data.toString().split("\n");
            lines[0] = buffer + lines[0];
            buffer = lines.pop() || "";
            for (const line of lines) processLine(line);
          });
          proc.stderr?.on("data", (data) => {
            const used = Buffer.byteLength(currentResult.stderr);
            if (used >= 65536) return;
            const text = data.toString();
            currentResult.stderr += truncateUtf8(text, 65536 - used).text;
          });
          proc.on("exit", (code, terminationSignal) => {
            exited = true;
            // A grandchild can hold stdout/stderr open so `close` never fires.
            // Settle after a short grace period and tear down the pipes.
            graceTimer = setTimeout(() => {
              if (settled) return;
              proc.stdout?.destroy();
              proc.stderr?.destroy();
              finishProcess({ code, signal: terminationSignal });
            }, 500);
          });
          proc.on("close", (code, terminationSignal) => {
            if (buffer.trim()) processLine(buffer);
            finishProcess({ code, signal: terminationSignal });
          });
          proc.on("error", (error) => finishProcess({ code: null, signal: null, spawnError: error }));

          if (controller.signal.aborted) abortProcess();
          else controller.signal.addEventListener("abort", abortProcess, { once: true });
        });

        currentResult.exitCode = outcome.code;
        currentResult.terminationSignal = outcome.signal ?? undefined;
        if (timedOut) {
          currentResult.errorMessage ||= `Subagent timed out after ${config.subagents.hardTimeoutMs}ms`;
          return finish("timed_out");
        }
        if (wasAborted) {
          currentResult.errorMessage ||= "Subagent was aborted";
          return finish("aborted");
        }
        if (outcome.spawnError) {
          currentResult.errorMessage = `Failed to spawn subagent: ${outcome.spawnError.message}`;
          return finish("failed");
        }
        if (outcome.signal) {
          currentResult.errorMessage ||= `Subagent terminated by signal ${outcome.signal}`;
          return finish("failed");
        }
        if (outcome.code !== 0) {
          currentResult.errorMessage ||= `Subagent exited with code ${outcome.code}`;
          return finish("failed");
        }
        if (currentResult.stopReason === "aborted") return finish("aborted");
        if (currentResult.stopReason === "error") return finish("failed");
        return finish("completed");
      } finally {
        if (tmpPromptPath) {
          try {
            fs.unlinkSync(tmpPromptPath);
          } catch {}
        }
        if (inboxPath) {
          try {
            fs.unlinkSync(inboxPath);
          } catch {}
        }
        if (tmpPromptDir) {
          try {
            fs.rmdirSync(tmpPromptDir);
          } catch {}
        }
      }
    } catch (error) {
      currentResult.errorMessage = error instanceof Error ? error.message : String(error);
      return finish("failed");
    } finally {
      release?.();
    }
  }

  const startSubagent = (
    ctx: any,
    agentName: string,
    task: string,
    resolved: { agent?: AgentConfig; available: AgentConfig[]; cwd: string; cwdError?: string },
    step: number | undefined,
  ): { id: string; done: Promise<SingleResult> } => {
    const agent = resolved.agent!;
    const model = agent.model ?? config.subagents.defaultModel;
    const recordId = `${agentName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    registerSubagent({
      id: recordId,
      agent: agentName,
      task,
      status: "queued",
      model,
      usage: emptyUsage(),
      messages: [],
      startedAt: Date.now(),
      step,
    });
    // Allow aborting while queued, before the process exists.
    updateSubagent(recordId, { abort: () => controller.abort() });
    return { id: recordId, done: runSingleAgent(ctx, recordId, agentName, task, resolved, step, controller) };
  };

  const TaskItem = Type.Object({
    agent: Type.String({ description: "Name of the agent to invoke" }),
    task: Type.String({ description: "Task to delegate to the agent" }),
    cwd: Type.Optional(Type.String({ description: "Working directory for the agent process" })),
  });

  const ChainItem = Type.Object({
    agent: Type.String({ description: "Name of the agent to invoke" }),
    task: Type.String({ description: "Task with optional {previous} placeholder for prior output" }),
    cwd: Type.Optional(Type.String({ description: "Working directory for the agent process" })),
  });

  const AgentScopeSchema = StringEnum(["user", "project", "both"] as const, {
    description: 'Which agent directories to use. Default: "user". Project agents require explicit opt-in and trust.',
    default: "user",
  });

  const SubagentParams = Type.Object({
    action: Type.Optional(
      StringEnum(["start", "list", "output", "abort"] as const, {
        description: "start a subagent, list subagents, read a subagent's output, or abort a subagent",
        default: "start",
      }),
    ),
    agent: Type.Optional(Type.String({ description: "Name of the agent to invoke (for single mode)" })),
    task: Type.Optional(Type.String({ description: "Task to delegate (for single mode)" })),
    tasks: Type.Optional(Type.Array(TaskItem, { description: "Array of {agent, task} for parallel execution" })),
    chain: Type.Optional(Type.Array(ChainItem, { description: "Array of {agent, task} for sequential execution" })),
    agentScope: Type.Optional(AgentScopeSchema),
    confirmProjectAgents: Type.Optional(
      Type.Boolean({ description: "Prompt before running project-local agents. Default: true.", default: true }),
    ),
    cwd: Type.Optional(Type.String({ description: "Working directory for the agent process (single mode)" })),
    id: Type.Optional(Type.String({ description: "Subagent id (output/abort)" })),
  });

  pi.registerTool({
    name: "task",
    label: "Task",
    description: [
      "Delegate tasks to specialized subagents with isolated context. Runs in the background and returns immediately with subagent ids.",
      "Modes: single (agent + task), parallel (tasks array), chain (sequential with {previous} placeholder).",
      `At most ${config.subagents.maxConcurrency} subagents run in parallel; extra tasks queue and the session is poked when a queued subagent starts.`,
      `While a subagent runs the session is woken every ${healthMinutes} minutes to check its health; subagents have a hard timeout of ${timeoutMinutes} minutes.`,
      "A finished subagent wakes the session with a <subagent-result> message; a parallel group or chain sends one <subagent-group-result> when it is fully done.",
      `Agents load from ${path.join(getAgentDir(), "agents")} by default. Project agents require explicit opt-in and project trust.`,
      'Actions: "start" (default), "list", "output", "abort".',
    ].join(" "),
    promptSnippet: "Delegate work to a subagent in the background (single, parallel, or chain)",
    promptGuidelines: [
      "Use task to delegate independent work to subagents. It returns immediately with subagent ids; results arrive later as <subagent-result> messages.",
      `At most ${config.subagents.maxConcurrency} run in parallel; extra tasks queue. Subagents have a hard timeout of ${timeoutMinutes} minutes and wake the session every ${healthMinutes} minutes to check health.`,
      "Subagents run on the 400k model with thinking high, except implementer which runs with thinking off.",
    ],
    parameters: SubagentParams,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const action = params.action ?? "start";
      const emptyDetails = (mode: "single" | "parallel" | "chain", isError = false): SubagentDetails => ({
        mode,
        results: [],
        isError,
      });

      if (action === "list") {
        const records = listSubagents();
        if (records.length === 0) {
          return { content: [{ type: "text", text: "No subagents." }], details: emptyDetails("single") };
        }
        const now = Date.now();
        const lines = records.map(
          (record) =>
            `${statusGlyph(record.status)} ${record.id} ${record.status} ${formatAgentStats(record, now)} :: ${sanitizeLine(record.agent)}: ${sanitizeLine(record.task)}`,
        );
        return { content: [{ type: "text", text: lines.join("\n") }], details: emptyDetails("single") };
      }

      if (action === "output") {
        const record = params.id ? getSubagent(params.id) : undefined;
        if (!record) {
          return {
            content: [{ type: "text", text: `Unknown subagent: ${params.id ?? "(none)"}` }],
            details: emptyDetails("single", true),
          };
        }
        const parts = [`${record.id} (${record.agent}) ${record.status} ${formatAgentStats(record, Date.now())}`];
        if (record.errorMessage) parts.push(`Error: ${record.errorMessage}`);
        const detail = buildDetailLines(record);
        if (detail.length > 0) parts.push(detail.join("\n"));
        return {
          content: [{ type: "text", text: truncateModelOutput(parts.join("\n")) }],
          details: emptyDetails("single"),
        };
      }

      if (action === "abort") {
        const record = params.id ? getSubagent(params.id) : undefined;
        if (!record) {
          return {
            content: [{ type: "text", text: `Unknown subagent: ${params.id ?? "(none)"}` }],
            details: emptyDetails("single", true),
          };
        }
        if (!isActiveSubagentStatus(record.status)) {
          return {
            content: [{ type: "text", text: `Subagent ${record.id} is already ${record.status}.` }],
            details: emptyDetails("single"),
          };
        }
        record.abort?.();
        return { content: [{ type: "text", text: `Aborted subagent ${record.id}.` }], details: emptyDetails("single") };
      }

      const requestedScope: AgentScope = (params.agentScope ?? "user") as AgentScope;
      const allowProject = config.subagents.allowProjectAgents && ctx.isProjectTrusted();
      if ((requestedScope === "project" || requestedScope === "both") && !allowProject) {
        return {
          content: [
            {
              type: "text",
              text: "Project-local agents are disabled. Use agentScope 'user' or enable harness.subagents.allowProjectAgents and trust the project.",
            },
          ],
          details: emptyDetails("single", true),
        };
      }

      const discovery = discoverAgents(ctx.cwd, requestedScope, allowProject);
      const agents = discovery.agents;
      const hasChain = (params.chain?.length ?? 0) > 0;
      const hasTasks = (params.tasks?.length ?? 0) > 0;
      const hasSingle = Boolean(params.agent && params.task);
      const modeCount = Number(hasChain) + Number(hasTasks) + Number(hasSingle);
      const mode: "single" | "parallel" | "chain" = hasChain ? "chain" : hasTasks ? "parallel" : "single";
      const makeDetails =
        (forceError = false) =>
        (results: SingleResult[]): SubagentDetails => ({
          mode,
          results,
          isError: forceError || results.some(isFailedResult),
        });

      if (modeCount !== 1) {
        const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
        return {
          content: [
            {
              type: "text",
              text: `Invalid parameters. Provide exactly one mode.\nAvailable agents: ${available}`,
            },
          ],
          details: makeDetails(true)([]),
        };
      }

      if (hasTasks && params.tasks!.length > maxParallelTasks) {
        return {
          content: [
            {
              type: "text",
              text: `Too many parallel tasks (${params.tasks!.length}). Max is ${maxParallelTasks}.`,
            },
          ],
          details: makeDetails(true)([]),
        };
      }

      const resolveAgent = (name: string, cwd?: string) => {
        const contained = resolveContainedCwd(ctx.cwd, cwd);
        if (!contained.ok) {
          return {
            agent: undefined,
            available: [] as AgentConfig[],
            cwd: contained.cwd,
            cwdError: contained.error,
          };
        }
        const found = discoverAgents(contained.cwd, requestedScope, allowProject);
        return {
          agent: found.agents.find((a) => a.name === name),
          available: found.agents,
          cwd: contained.cwd,
          cwdError: undefined as string | undefined,
        };
      };

      // Pre-resolve every requested agent so the confirm dialog lists exactly
      // the project agents that can run.
      const keyFor = (agent: string, cwd?: string) => `${agent}\u0000${cwd ?? ""}`;
      const requested: Array<{ agent: string; cwd?: string }> = [];
      if (params.chain) for (const step of params.chain) requested.push({ agent: step.agent, cwd: step.cwd });
      if (params.tasks) for (const t of params.tasks) requested.push({ agent: t.agent, cwd: t.cwd });
      if (params.agent) requested.push({ agent: params.agent, cwd: params.cwd });
      const resolved = new Map<string, ReturnType<typeof resolveAgent>>();
      const problems: string[] = [];
      for (const r of requested) {
        const key = keyFor(r.agent, r.cwd);
        if (resolved.has(key)) continue;
        const res = resolveAgent(r.agent, r.cwd);
        resolved.set(key, res);
        if (res.cwdError) {
          problems.push(res.cwdError);
        } else if (!res.agent) {
          const available = res.available.map((a) => `"${a.name}"`).join(", ") || "none";
          problems.push(`Unknown agent: "${r.agent}". Available agents: ${available}.`);
        }
      }
      if (problems.length > 0) {
        return {
          content: [{ type: "text", text: [...new Set(problems)].join("\n") }],
          details: makeDetails(true)([]),
        };
      }

      const seenFiles = new Set<string>();
      const projectAgents = [...resolved.values()]
        .flatMap((r) => r.available)
        .filter((a) => a.source === "project" && !seenFiles.has(a.filePath) && seenFiles.add(a.filePath));

      if (requestedScope !== "user" && projectAgents.length > 0) {
        if (!ctx.hasUI) {
          return {
            content: [
              {
                type: "text",
                text: "Project-local agents require interactive confirmation; refusing in non-interactive mode.",
              },
            ],
            details: makeDetails(true)([]),
          };
        }
        const sources = projectAgents.map((a) => `- ${a.name}: ${a.filePath}`).join("\n");
        const ok = await ctx.ui.confirm(
          "Run project-local agents?",
          `Sources:\n${sources}\n\nProject agents are repo-controlled. Only continue for trusted repositories.`,
        );
        if (!ok) {
          return {
            content: [{ type: "text", text: "Canceled: project-local agents not approved." }],
            details: makeDetails()([]),
          };
        }
      }

      if (params.chain && params.chain.length > 0) {
        const chain = params.chain;
        const first = startSubagent(
          ctx,
          chain[0].agent,
          substitutePrevious(chain[0].task, ""),
          resolved.get(keyFor(chain[0].agent, chain[0].cwd))!,
          1,
        );
        void (async () => {
          const results: SingleResult[] = [];
          let result = await first.done;
          results.push(result);
          for (let i = 1; i < chain.length && !isFailedResult(result); i++) {
            const step = chain[i];
            const previousOutput = getFinalOutput(result.messages);
            const next = startSubagent(
              ctx,
              step.agent,
              substitutePrevious(step.task, previousOutput),
              resolved.get(keyFor(step.agent, step.cwd))!,
              i + 1,
            );
            result = await next.done;
            results.push(result);
          }
          notifySession(ctx, "subagent-group", renderGroupResult("chain", results));
        })();
        return {
          content: [
            {
              type: "text",
              text: `Started chain of ${chain.length} subagents in the background. Step 1: ${first.id} (${chain[0].agent}). The session will be poked when each step finishes and when the chain is done.`,
            },
          ],
          details: emptyDetails("chain"),
        };
      }

      if (params.tasks && params.tasks.length > 0) {
        const started = params.tasks.map((t) =>
          startSubagent(ctx, t.agent, t.task, resolved.get(keyFor(t.agent, t.cwd))!, undefined),
        );
        void Promise.all(started.map((s) => s.done)).then((results) => {
          notifySession(ctx, "subagent-group", renderGroupResult("parallel", results));
        });
        return {
          content: [
            {
              type: "text",
              text: `Started ${started.length} subagents in parallel: ${started.map((s) => s.id).join(", ")}. The session will be poked when each finishes and when all are done.`,
            },
          ],
          details: emptyDetails("parallel"),
        };
      }

      if (params.agent && params.task) {
        const started = startSubagent(
          ctx,
          params.agent,
          params.task,
          resolved.get(keyFor(params.agent, params.cwd))!,
          undefined,
        );
        return {
          content: [
            {
              type: "text",
              text: `Started subagent ${started.id} (${params.agent}) in the background. The session will be poked when it finishes.`,
            },
          ],
          details: emptyDetails("single"),
        };
      }

      const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
      return {
        content: [{ type: "text", text: `Invalid parameters. Available agents: ${available}` }],
        details: makeDetails(true)([]),
      };
    },
    renderCall(args, theme) {
      const action = args.action ?? "start";
      if (action !== "start") {
        return new Text(
          theme.fg("toolTitle", theme.bold("task ")) + theme.fg("accent", action) + (args.id ? ` ${args.id}` : ""),
          0,
          0,
        );
      }
      if (args.chain?.length) {
        return new Text(
          theme.fg("toolTitle", theme.bold("task ")) + theme.fg("accent", `chain (${args.chain.length} steps)`),
          0,
          0,
        );
      }
      if (args.tasks?.length) {
        return new Text(
          theme.fg("toolTitle", theme.bold("task ")) + theme.fg("accent", `parallel (${args.tasks.length} tasks)`),
          0,
          0,
        );
      }
      const preview = args.task ? (args.task.length > 60 ? `${args.task.slice(0, 60)}...` : args.task) : "...";
      return new Text(
        theme.fg("toolTitle", theme.bold("task ")) + theme.fg("accent", args.agent || "...") + "\n" + theme.fg("dim", preview),
        0,
        0,
      );
    },
    renderResult(result, { expanded }, theme) {
      const details = result.details as SubagentDetails | undefined;
      if (!details || details.results.length === 0) {
        const text = result.content[0];
        return new Text(text?.type === "text" ? text.text : "(no output)", 0, 0);
      }
      const lines: string[] = [];
      for (const r of details.results) {
        const icon = isFailedResult(r) ? "✗" : r.status === "completed" ? "✓" : "⏳";
        lines.push(`${icon} ${theme.fg("accent", r.agent)} ${theme.fg("muted", `[${r.status}]`)}`);
        const output = getResultOutput(r);
        const preview = expanded ? output : output.split("\n").slice(0, COLLAPSED_ITEM_COUNT).join("\n");
        if (preview) lines.push(theme.fg("toolOutput", preview));
        const usage = formatUsageStats(r.usage, r.model);
        if (usage) lines.push(theme.fg("dim", usage));
      }
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
