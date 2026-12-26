/**
 * Shared in-memory registry of background jobs. `jobs.ts` writes records as
 * commands are queued, start, stream output, and finish; the `/jobs` panel
 * reads them.
 */

export type JobStatus = "queued" | "running" | "completed" | "failed" | "aborted" | "timed_out";

export interface JobRecord {
  id: string;
  command: string;
  label?: string;
  cwd: string;
  status: JobStatus;
  startedAt: number;
  runningAt?: number;
  endedAt?: number;
  exitCode?: number | null;
  signal?: string;
  stdout: string;
  stderr: string;
  outputTruncated: boolean;
  abort?: () => void;
}

const MAX_HISTORY = 20;
const records = new Map<string, JobRecord>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A broken listener must not break job tracking.
    }
  }
}

export function onJobsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function registerJob(record: JobRecord): void {
  records.set(record.id, record);
  trimHistory();
  notify();
}

export function updateJob(id: string, patch: Partial<JobRecord>): void {
  const current = records.get(id);
  if (!current) return;
  records.set(id, { ...current, ...patch });
  notify();
}

export function finishJob(id: string, patch: Partial<JobRecord>): void {
  const current = records.get(id);
  if (!current) return;
  records.set(id, { ...current, ...patch, endedAt: patch.endedAt ?? Date.now() });
  trimHistory();
  notify();
}

export function listJobs(): JobRecord[] {
  return [...records.values()];
}

export function getJob(id: string): JobRecord | undefined {
  return records.get(id);
}

export function clearJobs(): void {
  records.clear();
  notify();
}

export function isActiveJobStatus(status: JobStatus): boolean {
  return status === "queued" || status === "running";
}

export function activeJobCount(): number {
  let count = 0;
  for (const record of records.values()) {
    if (isActiveJobStatus(record.status)) count++;
  }
  return count;
}

export function runningJobCount(): number {
  let count = 0;
  for (const record of records.values()) {
    if (record.status === "running") count++;
  }
  return count;
}

function trimHistory(): void {
  const finished = [...records.values()].filter((record) => !isActiveJobStatus(record.status));
  if (finished.length <= MAX_HISTORY) return;
  finished.sort((a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt));
  for (const record of finished.slice(0, finished.length - MAX_HISTORY)) {
    records.delete(record.id);
  }
}
