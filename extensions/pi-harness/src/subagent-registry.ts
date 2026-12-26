/**
 * Shared in-memory registry of subagent runs. `subagents.ts` writes records as
 * children start, stream, and finish; the `/agents` panel reads them.
 */

export type SubagentStatus = "pending" | "queued" | "running" | "completed" | "failed" | "aborted" | "timed_out";

export interface SubagentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  cost: number;
  contextTokens: number;
  turns: number;
}

export interface SubagentRecord {
  id: string;
  agent: string;
  task: string;
  status: SubagentStatus;
  model?: string;
  usage: SubagentUsage;
  messages: any[];
  startedAt: number;
  runningAt?: number;
  endedAt?: number;
  errorMessage?: string;
  step?: number;
  abort?: () => void;
}

const MAX_HISTORY = 20;
const records = new Map<string, SubagentRecord>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A broken listener must not break subagent tracking.
    }
  }
}

export function onSubagentsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function registerSubagent(record: SubagentRecord): void {
  records.set(record.id, record);
  trimHistory();
  notify();
}

export function updateSubagent(id: string, patch: Partial<SubagentRecord>): void {
  const current = records.get(id);
  if (!current) return;
  Object.assign(current, patch);
  notify();
}

export function finishSubagent(id: string, patch: Partial<SubagentRecord>): void {
  const current = records.get(id);
  if (!current) return;
  Object.assign(current, patch);
  current.endedAt = patch.endedAt ?? Date.now();
  trimHistory();
  notify();
}

export function listSubagents(): SubagentRecord[] {
  return [...records.values()];
}

export function getSubagent(id: string): SubagentRecord | undefined {
  return records.get(id);
}

export function clearSubagents(): void {
  records.clear();
  notify();
}

export function isActiveSubagentStatus(status: SubagentStatus): boolean {
  return status === "pending" || status === "queued" || status === "running";
}

export function activeSubagentCount(): number {
  let count = 0;
  for (const record of records.values()) {
    if (isActiveSubagentStatus(record.status)) count++;
  }
  return count;
}

function trimHistory(): void {
  const finished = [...records.values()].filter((record) => !isActiveSubagentStatus(record.status));
  if (finished.length <= MAX_HISTORY) return;
  finished.sort((a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt));
  for (const record of finished.slice(0, finished.length - MAX_HISTORY)) {
    records.delete(record.id);
  }
}
