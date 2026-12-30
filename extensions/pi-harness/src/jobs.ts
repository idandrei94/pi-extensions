import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { HarnessConfig } from "./config.ts";
import { buildJobDetailLines, formatJobStats, jobLabel, statusGlyph } from "./job-panel-core.ts";
import {
  finishJob,
  getJob,
  isActiveJobStatus,
  listJobs,
  registerJob,
  updateJob,
  type JobRecord,
  type JobStatus,
} from "./job-registry.ts";
import { killProcessTree } from "./process-tree.ts";
import { BoundedOutput } from "./job-output.ts";
import { resolveContainedCwd } from "./subagent-paths.ts";
import { Semaphore } from "./semaphore.ts";
import { formatElapsed } from "./subagent-panel-core.ts";

interface JobState {
  aborted: boolean;
  timedOut: boolean;
  finished?: boolean;
  proc?: ReturnType<typeof spawn>;
  healthTimer?: ReturnType<typeof setInterval>;
  timeoutTimer?: ReturnType<typeof setTimeout>;
  killTimer?: ReturnType<typeof setTimeout>;
  settleTimer?: ReturnType<typeof setTimeout>;
  exitTimer?: ReturnType<typeof setTimeout>;
  settle?: () => void;
  release?: () => void;
}

function jobSummary(record: JobRecord) {
  const { abort: _abort, ...rest } = record;
  return rest;
}

export function registerJobs(pi: ExtensionAPI, config: HarnessConfig): void {
  const semaphore = new Semaphore(config.jobs.maxConcurrency);
  const healthMinutes = Math.round(config.jobs.healthCheckIntervalMs / 60000);
  const timeoutMinutes = Math.round(config.jobs.hardTimeoutMs / 60000);

  const notifySession = (ctx: any, customType: string, content: string) => {
    const isIdle = typeof ctx?.isIdle === "function" ? ctx.isIdle() : true;
    const options = isIdle ? { triggerTurn: true } : { triggerTurn: true, deliverAs: "followUp" as const };
    pi.sendMessage({ customType, content, display: true }, options);
  };

  const buildOutputBody = (record: JobRecord): string => {
    const parts: string[] = [];
    const stdout = record.stdout.trimEnd();
    const stderr = record.stderr.trimEnd();
    if (stdout) parts.push(stdout);
    if (stderr) parts.push(`[stderr]\n${stderr}`);
    if (parts.length === 0) {
      if (record.status === "completed") return "(no output, exit code 0)";
      if (record.status === "timed_out") return "(no output; hard timeout exceeded)";
      if (record.status === "aborted") return "(no output; aborted)";
      return "(no output)";
    }
    if (record.outputTruncated) parts.push(`(output truncated at ${config.jobs.maxOutputBytes} bytes)`);
    return parts.join("\n\n");
  };

  const renderBackgroundResult = (record: JobRecord): string => {
    const state =
      record.status === "completed"
        ? "completed"
        : record.status === "failed"
          ? "failed"
          : record.status === "timed_out"
            ? "timed_out"
            : "aborted";
    const elapsed = formatElapsed(record.runningAt ?? record.startedAt, record.endedAt, Date.now());
    const exit =
      record.exitCode !== undefined && record.exitCode !== null ? ` exit="${record.exitCode}"` : "";
    return `<background-result kind="shell" id="${record.id}" state="${state}"${exit} elapsed="${elapsed}">\n${buildOutputBody(record)}\n</background-result>`;
  };

  const renderJobStarted = (record: JobRecord): string => {
    const command = record.command.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<background-started id="${record.id}">\nQueued job ${record.id} started running: ${command}\n</background-started>`;
  };

  const renderJobHealth = (record: JobRecord): string => {
    const elapsed = formatElapsed(record.runningAt ?? record.startedAt, undefined, Date.now());
    return `<background-health id="${record.id}" state="running" elapsed="${elapsed}">\nJob ${record.id} is still running after ${elapsed}. Check its status and output with the job tool (action "output" or "list") and decide whether to keep it or abort it. Jobs have a hard timeout of ${timeoutMinutes} minutes.\n</background-health>`;
  };

  const appendOutput = (
    record: JobRecord,
    output: BoundedOutput,
    stream: "stdout" | "stderr",
    chunk: Buffer,
    lastNotify: { at: number },
  ) => {
    output.append(stream, chunk);
    record.stdout = output.stdout;
    record.stderr = output.stderr;
    record.outputTruncated = output.truncated;
    const now = Date.now();
    if (now - lastNotify.at > 500) {
      lastNotify.at = now;
      updateJob(record.id, {
        stdout: record.stdout,
        stderr: record.stderr,
        outputTruncated: record.outputTruncated,
      });
    }
  };

  const runJob = async (
    ctx: any,
    record: JobRecord,
    controller: AbortController,
    state: JobState,
    wasQueued: boolean,
  ) => {
    let release: () => void;
    try {
      release = await semaphore.acquire(controller.signal);
    } catch {
      // Aborted while queued; the abort handler already finished the record.
      return;
    }
    if (state.aborted) {
      release();
      return;
    }
    state.release = release;
    updateJob(record.id, { status: "running", runningAt: Date.now() });
    if (wasQueued) {
      const current = getJob(record.id);
      if (current) notifySession(ctx, "job-started", renderJobStarted(current));
    }

    const proc = spawn(record.command, {
      cwd: record.cwd,
      env: process.env,
      shell: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    state.proc = proc;

    const lastNotify = { at: 0 };
    const output = new BoundedOutput(config.jobs.maxOutputBytes);
    proc.stdout?.on("data", (data: Buffer) => appendOutput(record, output, "stdout", data, lastNotify));
    proc.stderr?.on("data", (data: Buffer) => appendOutput(record, output, "stderr", data, lastNotify));

    state.healthTimer = setInterval(() => {
      const current = getJob(record.id);
      if (!current || current.status !== "running") return;
      if (state.timedOut || state.aborted) return;
      if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return;
      notifySession(ctx, "job-health", renderJobHealth(current));
    }, config.jobs.healthCheckIntervalMs);

    state.timeoutTimer = setTimeout(() => {
      state.timedOut = true;
      if (state.healthTimer) clearInterval(state.healthTimer);
      killProcessTree(proc.pid, "SIGTERM", { detached: process.platform !== "win32" });
      if (!state.killTimer) {
        state.killTimer = setTimeout(() => {
          if (state.finished) return;
          killProcessTree(proc.pid, "SIGKILL", { detached: process.platform !== "win32" });
          state.settleTimer = setTimeout(() => state.settle?.(), 5000);
        }, 5000);
      }
    }, config.jobs.hardTimeoutMs);

    const finish = (status: JobStatus, exitCode: number | null, signal?: string) => {
      if (state.finished) return;
      state.finished = true;
      if (state.healthTimer) clearInterval(state.healthTimer);
      if (state.timeoutTimer) clearTimeout(state.timeoutTimer);
      if (state.killTimer) clearTimeout(state.killTimer);
      if (state.settleTimer) clearTimeout(state.settleTimer);
      if (state.exitTimer) clearTimeout(state.exitTimer);
      release();
      finishJob(record.id, {
        status,
        exitCode,
        signal,
        endedAt: Date.now(),
        stdout: record.stdout,
        stderr: record.stderr,
        outputTruncated: record.outputTruncated,
      });
      const current = getJob(record.id);
      if (current) notifySession(ctx, "job-finished", renderBackgroundResult(current));
    };

    state.settle = () => {
      if (state.finished) return;
      proc.stdout?.destroy();
      proc.stderr?.destroy();
      finish(state.timedOut ? "timed_out" : state.aborted ? "aborted" : "failed", null, "SIGKILL");
    };

    proc.on("close", (code, sig) => {
      if (state.timedOut) finish("timed_out", code, sig ?? undefined);
      else if (state.aborted) finish("aborted", code, sig ?? undefined);
      else if (code === 0) finish("completed", code, sig ?? undefined);
      else finish("failed", code, sig ?? undefined);
    });
    proc.on("exit", (code, sig) => {
      // A grandchild can hold stdout/stderr open so `close` never fires.
      // Settle after a short grace period and tear down the pipes.
      if (state.finished) return;
      state.exitTimer = setTimeout(() => {
        if (state.finished) return;
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        if (state.timedOut) finish("timed_out", code, sig ?? undefined);
        else if (state.aborted) finish("aborted", code, sig ?? undefined);
        else if (code === 0) finish("completed", code, sig ?? undefined);
        else finish("failed", code, sig ?? undefined);
      }, 500);
    });
    proc.on("error", (error) => {
      record.stderr += `\n${error.message}`;
      finish("failed", null);
    });
  };

  const startJob = (ctx: any, params: any): JobRecord | { error: string } => {
    const command = typeof params.command === "string" ? params.command.trim() : "";
    if (!command) return { error: "job start requires a command" };
    const contained = resolveContainedCwd(ctx.cwd, params.cwd);
    if (!contained.ok) {
      return { error: `Working directory must stay inside the project: ${params.cwd}` };
    }
    const cwd = contained.cwd;
    const wasQueued = semaphore.stats.active >= semaphore.stats.max;
    const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const record: JobRecord = {
      id,
      command,
      label: typeof params.label === "string" ? params.label.trim() || undefined : undefined,
      cwd,
      status: wasQueued ? "queued" : "running",
      startedAt: Date.now(),
      stdout: "",
      stderr: "",
      outputTruncated: false,
    };
    registerJob(record);
    const controller = new AbortController();
    const state: JobState = { aborted: false, timedOut: false };
    record.abort = () => {
      if (record.status === "queued") {
        state.aborted = true;
        controller.abort();
        finishJob(record.id, { status: "aborted", endedAt: Date.now() });
        const current = getJob(record.id);
        if (current) notifySession(ctx, "job-finished", renderBackgroundResult(current));
        return;
      }
      if (record.status === "running") {
        state.aborted = true;
        if (state.healthTimer) clearInterval(state.healthTimer);
        killProcessTree(state.proc?.pid, "SIGTERM", { detached: process.platform !== "win32" });
        if (!state.killTimer) {
          state.killTimer = setTimeout(() => {
            if (state.finished) return;
            killProcessTree(state.proc?.pid, "SIGKILL", { detached: process.platform !== "win32" });
            state.settleTimer = setTimeout(() => state.settle?.(), 5000);
          }, 5000);
        }
      }
    };
    void runJob(ctx, record, controller, state, wasQueued);
    return record;
  };

  const JobParams = Type.Object({
    action: StringEnum(["start", "list", "output", "abort"] as const, {
      description: "start a job, list jobs, read a job's output, or abort a job",
      default: "start",
    }),
    command: Type.Optional(Type.String({ description: "Shell command to run (start)" })),
    cwd: Type.Optional(Type.String({ description: "Working directory (start)" })),
    label: Type.Optional(Type.String({ description: "Short label for the job (start)" })),
    id: Type.Optional(Type.String({ description: "Job id (output/abort)" })),
  });

  pi.registerTool({
    name: "job",
    label: "Job",
    description: [
      "Run a shell command in the background and get notified when it finishes.",
      `Up to ${config.jobs.maxConcurrency} jobs run at once; extra jobs are queued and the session is poked when a queued job starts.`,
      `While a job runs, the session is woken every ${healthMinutes} minutes to check its health; jobs have a hard timeout of ${timeoutMinutes} minutes.`,
      "When a job finishes, the session is woken with a <background-result> message containing its output and exit code.",
      'Actions: "start" (default), "list", "output", "abort".',
    ].join(" "),
    promptSnippet: "Run a shell command in the background and get notified when it finishes",
    promptGuidelines: [
      `Use job to run long commands in the background. Up to ${config.jobs.maxConcurrency} run at once; extra jobs queue.`,
      `Jobs have a hard timeout of ${timeoutMinutes} minutes and wake the session every ${healthMinutes} minutes to check health.`,
    ],
    parameters: JobParams,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const action = params.action ?? "start";
      if (action === "list") {
        const jobs = listJobs();
        if (jobs.length === 0) {
          return { content: [{ type: "text", text: "No jobs." }], details: { jobs: [] } };
        }
        const now = Date.now();
        const lines = jobs.map(
          (job) => `${statusGlyph(job.status)} ${job.id} ${job.status} ${formatJobStats(job, now)} :: ${jobLabel(job)}`,
        );
        return { content: [{ type: "text", text: lines.join("\n") }], details: { jobs: jobs.map(jobSummary) } };
      }
      if (action === "output") {
        const job = params.id ? getJob(params.id) : undefined;
        if (!job) {
          return {
            content: [{ type: "text", text: `Unknown job: ${params.id ?? "(none)"}` }],
            details: { job: null },
          };
        }
        const body = buildJobDetailLines(job, config.jobs.maxOutputBytes).join("\n");
        return {
          content: [{ type: "text", text: `Job ${job.id} (${job.status})\n${body}` }],
          details: { job: jobSummary(job) },
        };
      }
      if (action === "abort") {
        const job = params.id ? getJob(params.id) : undefined;
        if (!job) {
          return {
            content: [{ type: "text", text: `Unknown job: ${params.id ?? "(none)"}` }],
            details: { job: null },
          };
        }
        if (!isActiveJobStatus(job.status)) {
          return {
            content: [{ type: "text", text: `Job ${job.id} is already ${job.status}.` }],
            details: { job: jobSummary(job) },
          };
        }
        job.abort?.();
        return {
          content: [{ type: "text", text: `Aborted job ${job.id}.` }],
          details: { job: jobSummary(getJob(job.id) ?? job) },
        };
      }
      const result = startJob(ctx, params);
      if ("error" in result) {
        return { content: [{ type: "text", text: result.error }], details: { job: null, isError: true } };
      }
      return {
        content: [{ type: "text", text: `Started job ${result.id} (${result.status}): ${result.command}` }],
        details: { job: jobSummary(result) },
      };
    },
    renderCall(args, theme) {
      const action = args.action ?? "start";
      const preview = args.command
        ? args.command.length > 60
          ? `${args.command.slice(0, 60)}...`
          : args.command
        : args.id ?? "";
      return new Text(
        theme.fg("toolTitle", theme.bold("job ")) + theme.fg("accent", action) + (preview ? ` ${preview}` : ""),
        0,
        0,
      );
    },
    renderResult(result, _options, theme) {
      const text = result.content[0];
      return new Text(text?.type === "text" ? text.text : "(no output)", 0, 0);
    },
  });
}
