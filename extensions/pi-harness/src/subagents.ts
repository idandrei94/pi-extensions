import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentToolResult, ThinkingLevel } from "@earendil-works/pi-agent-core";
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
import { truncateUtf8 } from "./job-output.ts";
import { finishSubagent, registerSubagent, updateSubagent } from "./subagent-registry.ts";

type AgentScope = "user" | "project" | "both";

interface AgentConfig {
  name: string;
  description: string;
  tools?: string[];
  model?: string;
  thinking?: ThinkingLevel;
  blocking: boolean;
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

type ChildStatus = "pending" | "queued" | "running" | "completed" | "failed" | "aborted";

interface SingleResult {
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
}

interface SubagentDetails {
  mode: "single" | "parallel" | "chain";
  results: SingleResult[];
  isError: boolean;
}

const PER_TASK_OUTPUT_CAP = 50 * 1024;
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
      blocking: frontmatter.blocking === true || frontmatter.blocking === "true",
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
  return result.status === "failed" || result.status === "aborted";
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

function truncateParallelOutput(output: string): string {
  const byteLength = Buffer.byteLength(output, "utf8");
  if (byteLength <= PER_TASK_OUTPUT_CAP) return output;
  let truncated = output.slice(0, PER_TASK_OUTPUT_CAP);
  while (Buffer.byteLength(truncated, "utf8") > PER_TASK_OUTPUT_CAP) truncated = truncated.slice(0, -1);
  return `${truncated}\n\n[Output truncated: ${byteLength - Buffer.byteLength(truncated, "utf8")} bytes omitted. Full output preserved in tool details.]`;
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

function createUnstartedResult(
  agent: string,
  task: string,
  step: number | undefined,
  status: "aborted" | "failed",
  errorMessage?: string,
): SingleResult {
  return {
    agent,
    agentSource: "unknown",
    task,
    status,
    exitCode: null,
    messages: [],
    stderr: "",
    usage: emptyUsage(),
    errorMessage,
    step,
  };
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

  pi.on("tool_result", (event) => {
    if (event.toolName !== "task") return;
    const details = event.details as SubagentDetails | undefined;
    if (details?.isError) return { isError: true };
  });

  async function runSingleAgent(
    ctx: any,
    agentName: string,
    task: string,
    resolved: { agent?: AgentConfig; available: AgentConfig[]; cwd: string; cwdError?: string },
    step: number | undefined,
    signal: AbortSignal | undefined,
    onUpdate: ((partial: AgentToolResult<SubagentDetails>) => void) | undefined,
    makeDetails: (results: SingleResult[]) => SubagentDetails,
  ): Promise<SingleResult> {
    if (signal?.aborted) {
      return createUnstartedResult(agentName, task, step, "aborted", "Subagent was aborted before starting");
    }
    if (resolved.cwdError) {
      return createUnstartedResult(agentName, task, step, "failed", resolved.cwdError);
    }
    const agent = resolved.agent;
    if (!agent) {
      const available = resolved.available.map((a) => `"${a.name}"`).join(", ") || "none";
      return createUnstartedResult(
        agentName,
        task,
        step,
        "failed",
        `Unknown agent: "${agentName}". Available agents: ${available}.`,
      );
    }

    const model = agent.model ?? config.subagents.defaultModel;
    const thinking = agent.thinking ?? config.subagents.defaultThinking;
    const currentResult: SingleResult = {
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
    };

    const recordId = `${agentName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const abortController = new AbortController();
    const combinedSignal = signal ? AbortSignal.any([signal, abortController.signal]) : abortController.signal;
    registerSubagent({
      id: recordId,
      agent: agentName,
      task,
      status: currentResult.status,
      model,
      usage: { ...currentResult.usage },
      messages: currentResult.messages,
      startedAt: Date.now(),
      step,
    });
    // Allow aborting while queued, before the process exists.
    updateSubagent(recordId, { abort: () => abortController.abort() });

    const emitUpdate = () => {
      updateSubagent(recordId, {
        status: currentResult.status,
        model: currentResult.model,
        usage: { ...currentResult.usage },
        messages: currentResult.messages,
        errorMessage: currentResult.errorMessage,
      });
      onUpdate?.({
        content: [{ type: "text", text: getFinalOutput(currentResult.messages) || `(${currentResult.status}...)` }],
        details: makeDetails([currentResult]),
      });
    };

    emitUpdate();
    let release: (() => void) | undefined;
    try {
      release = await semaphore.acquire(combinedSignal);
    } catch (error) {
      currentResult.status = combinedSignal.aborted ? "aborted" : "failed";
      currentResult.errorMessage = error instanceof Error ? error.message : String(error);
      emitUpdate();
      return currentResult;
    }

    currentResult.status = "running";
    emitUpdate();

    let tmpPromptDir: string | null = null;
    let tmpPromptPath: string | null = null;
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
      const env = {
        ...process.env,
        PI_HARNESS_SUBAGENT_DEPTH: String(Number(process.env.PI_HARNESS_SUBAGENT_DEPTH ?? "0") + 1),
        PI_HARNESS_DISABLE_SUBAGENTS: "1",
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
          emitUpdate();
        };

        const finish = (result: ProcessOutcome) => {
          if (settled) return;
          settled = true;
          closed = true;
          if (killTimer) clearTimeout(killTimer);
          if (graceTimer) clearTimeout(graceTimer);
          if (timeoutTimer) clearTimeout(timeoutTimer);
          if (combinedSignal) combinedSignal.removeEventListener("abort", abortProcess);
          resolve(result);
        };
        const killTree = (sig: NodeJS.Signals) => {
          killProcessTree(proc?.pid, sig);
        };
        const abortProcess = () => {
          if (closed || exited || proc.exitCode !== null || proc.signalCode !== null) return;
          wasAborted = true;
          killTree("SIGTERM");
          killTimer = setTimeout(() => {
            if (!closed && !exited) killTree("SIGKILL");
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
          finish({ code: null, signal: null, spawnError: error instanceof Error ? error : new Error(String(error)) });
          return;
        }

        if (config.subagents.timeoutMs > 0) {
          timeoutTimer = setTimeout(() => {
            timedOut = true;
            abortProcess();
          }, config.subagents.timeoutMs);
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
            finish({ code, signal: terminationSignal });
          }, 500);
        });
        proc.on("close", (code, terminationSignal) => {
          if (buffer.trim()) processLine(buffer);
          finish({ code, signal: terminationSignal });
        });
        proc.on("error", (error) => finish({ code: null, signal: null, spawnError: error }));

        if (combinedSignal) {
          if (combinedSignal.aborted) abortProcess();
          else combinedSignal.addEventListener("abort", abortProcess, { once: true });
        }
      });

      currentResult.exitCode = outcome.code;
      currentResult.terminationSignal = outcome.signal ?? undefined;
      if (timedOut) {
        currentResult.status = "failed";
        currentResult.errorMessage ||= `Subagent timed out after ${config.subagents.timeoutMs}ms`;
      } else if (wasAborted) {
        currentResult.status = "aborted";
        currentResult.errorMessage ||= "Subagent was aborted";
      } else if (outcome.spawnError) {
        currentResult.status = "failed";
        currentResult.errorMessage = `Failed to spawn subagent: ${outcome.spawnError.message}`;
      } else if (outcome.signal) {
        currentResult.status = "failed";
        currentResult.errorMessage ||= `Subagent terminated by signal ${outcome.signal}`;
      } else if (outcome.code !== 0) {
        currentResult.status = "failed";
        currentResult.errorMessage ||= `Subagent exited with code ${outcome.code}`;
      } else if (currentResult.stopReason === "aborted") {
        currentResult.status = "aborted";
      } else if (currentResult.stopReason === "error") {
        currentResult.status = "failed";
      } else {
        currentResult.status = "completed";
      }
      emitUpdate();
      finishSubagent(recordId, {
        status: currentResult.status,
        errorMessage: currentResult.errorMessage,
        endedAt: Date.now(),
      });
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
    } catch (error) {
      currentResult.status = "failed";
      currentResult.errorMessage = error instanceof Error ? error.message : String(error);
      emitUpdate();
      finishSubagent(recordId, {
        status: "failed",
        errorMessage: currentResult.errorMessage,
        endedAt: Date.now(),
      });
      return currentResult;
    } finally {
      if (tmpPromptPath) {
        try {
          fs.unlinkSync(tmpPromptPath);
        } catch {}
      }
      if (tmpPromptDir) {
        try {
          fs.rmdirSync(tmpPromptDir);
        } catch {}
      }
      release?.();
    }
  }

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
    agent: Type.Optional(Type.String({ description: "Name of the agent to invoke (for single mode)" })),
    task: Type.Optional(Type.String({ description: "Task to delegate (for single mode)" })),
    tasks: Type.Optional(Type.Array(TaskItem, { description: "Array of {agent, task} for parallel execution" })),
    chain: Type.Optional(Type.Array(ChainItem, { description: "Array of {agent, task} for sequential execution" })),
    agentScope: Type.Optional(AgentScopeSchema),
    confirmProjectAgents: Type.Optional(
      Type.Boolean({ description: "Prompt before running project-local agents. Default: true.", default: true }),
    ),
    cwd: Type.Optional(Type.String({ description: "Working directory for the agent process (single mode)" })),
  });

  pi.registerTool({
    name: "task",
    label: "Task",
    description: [
      "Delegate tasks to specialized subagents with isolated context.",
      "Modes: single (agent + task), parallel (tasks array), chain (sequential with {previous} placeholder).",
      `At most ${config.subagents.maxConcurrency} subagents run in parallel; extra tasks queue until a slot frees.`,
      `Agents load from ${path.join(getAgentDir(), "agents")} by default. Project agents require explicit opt-in and project trust.`,
    ].join(" "),
    promptSnippet: "Delegate work to a subagent (single, parallel, or chain)",
    promptGuidelines: [
      `Use task to delegate independent work to subagents. At most ${config.subagents.maxConcurrency} run in parallel; extra tasks queue.`,
      "Subagents run on the 400k model with thinking high, except implementer which runs with thinking off.",
    ],
    parameters: SubagentParams,
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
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
          details: { mode: "single", results: [], isError: true } as SubagentDetails,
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
      for (const r of requested) {
        const key = keyFor(r.agent, r.cwd);
        if (!resolved.has(key)) resolved.set(key, resolveAgent(r.agent, r.cwd));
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
        const results: SingleResult[] = [];
        let previousOutput = "";
        for (let i = 0; i < params.chain.length; i++) {
          const step = params.chain[i];
          const taskWithContext = substitutePrevious(step.task, previousOutput);
          const result = await runSingleAgent(
            ctx,
            step.agent,
            taskWithContext,
            resolved.get(keyFor(step.agent, step.cwd))!,
            i + 1,
            signal,
            onUpdate,
            makeDetails(),
          );
          results.push(result);
          if (isFailedResult(result)) {
            return {
              content: [
                {
                  type: "text",
                  text: truncateModelOutput(`Chain stopped at step ${i + 1} (${step.agent}): ${getResultOutput(result)}`),
                },
              ],
              details: makeDetails()(results),
            };
          }
          previousOutput = getFinalOutput(result.messages);
        }
        return {
          content: [
            {
              type: "text",
              text: truncateModelOutput(getFinalOutput(results[results.length - 1].messages) || "(no output)"),
            },
          ],
          details: makeDetails()(results),
        };
      }

      if (params.tasks && params.tasks.length > 0) {
        if (params.tasks.length > maxParallelTasks) {
          return {
            content: [
              {
                type: "text",
                text: `Too many parallel tasks (${params.tasks.length}). Max is ${maxParallelTasks}.`,
              },
            ],
            details: makeDetails(true)([]),
          };
        }
        const allResults: SingleResult[] = params.tasks.map((t) => ({
          agent: t.agent,
          agentSource: "unknown",
          task: t.task,
          status: "pending",
          exitCode: null,
          messages: [],
          stderr: "",
          usage: emptyUsage(),
        }));
        const emitParallelUpdate = () => {
          if (!onUpdate) return;
          const running = allResults.filter((r) => r.status === "running").length;
          const queued = allResults.filter((r) => r.status === "queued").length;
          const pending = allResults.filter((r) => r.status === "pending").length;
          const done = allResults.length - running - queued - pending;
          onUpdate({
            content: [
              {
                type: "text",
                text: `Parallel: ${done}/${allResults.length} done, ${running} running, ${queued} queued, ${pending} pending...`,
              },
            ],
            details: makeDetails()([...allResults]),
          });
        };
        const results = await Promise.all(
          params.tasks.map(async (t, index) => {
            const result = await runSingleAgent(
              ctx,
              t.agent,
              t.task,
              resolved.get(keyFor(t.agent, t.cwd))!,
              undefined,
              signal,
              (partial) => {
                const current = partial.details?.results[0];
                if (current) {
                  allResults[index] = current;
                  emitParallelUpdate();
                }
              },
              makeDetails(),
            );
            allResults[index] = result;
            emitParallelUpdate();
            return result;
          }),
        );
        const successCount = results.filter((r) => !isFailedResult(r)).length;
        const summaries = results.map((r) => {
          const status =
            isFailedResult(r) && r.stopReason && r.stopReason !== "end" ? `${r.status} (${r.stopReason})` : r.status;
          return `### [${r.agent}] ${status}\n\n${truncateParallelOutput(getResultOutput(r))}`;
        });
        return {
          content: [
            {
              type: "text",
              text: `Parallel: ${successCount}/${results.length} succeeded\n\n${summaries.join("\n\n---\n\n")}`,
            },
          ],
          details: makeDetails()(results),
        };
      }

      if (params.agent && params.task) {
        const result = await runSingleAgent(
          ctx,
          params.agent,
          params.task,
          resolved.get(keyFor(params.agent, params.cwd))!,
          undefined,
          signal,
          onUpdate,
          makeDetails(),
        );
        if (isFailedResult(result)) {
          return {
            content: [
              {
                type: "text",
                text: truncateModelOutput(`Agent ${result.stopReason || result.status}: ${getResultOutput(result)}`),
              },
            ],
            details: makeDetails()([result]),
          };
        }
        return {
          content: [{ type: "text", text: truncateModelOutput(getFinalOutput(result.messages) || "(no output)") }],
          details: makeDetails()([result]),
        };
      }

      const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
      return {
        content: [{ type: "text", text: `Invalid parameters. Available agents: ${available}` }],
        details: makeDetails(true)([]),
      };
    },
    renderCall(args, theme) {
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
