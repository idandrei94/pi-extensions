import { spawn } from "node:child_process";
import * as fs from "node:fs";

/** Collect all descendant PIDs of a process on Linux via /proc. */
export function collectDescendants(rootPid: number): number[] {
  const children = new Map<number, number[]>();
  try {
    for (const entry of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number(entry);
      try {
        const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
        const close = stat.lastIndexOf(")");
        const rest = stat.slice(close + 2).split(" ");
        const ppid = Number(rest[1]);
        if (!children.has(ppid)) children.set(ppid, []);
        children.get(ppid)!.push(pid);
      } catch {}
    }
  } catch {
    return [];
  }
  const result: number[] = [];
  const stack = [rootPid];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const child of children.get(current) ?? []) {
      result.push(child);
      stack.push(child);
    }
  }
  return result;
}

export interface KillProcessTreeOptions {
  /**
   * True when `pid` was spawned with `detached: true` on POSIX, so it leads
   * its own process group and `-pid` reaches the whole group. When false, the
   * process-group signal is skipped and only the process and its descendants
   * are signalled. Defaults to true to match the existing callers.
   */
  detached?: boolean;
}

/**
 * Signal targets for a process tree. On POSIX a detached child leads its own
 * process group, so `-pid` reaches the whole group. A non-detached child must
 * not be signalled by group id: `-pid` would not name its group.
 */
export function killTargets(pid: number, descendants: number[], detached: boolean): number[] {
  return detached ? [-pid, pid, ...descendants] : [pid, ...descendants];
}

/**
 * Kill a process and its descendant tree. On POSIX, pass `detached: true`
 * (the default) only when the child was spawned detached so it leads its own
 * process group; otherwise pass `detached: false`. Pi's bash tool spawns
 * detached shells, so descendants are also killed individually.
 */
export function killProcessTree(
  pid: number | undefined,
  sig: NodeJS.Signals,
  options: KillProcessTreeOptions = {},
): void {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      const child = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      child.on("error", () => {});
    } catch {}
    return;
  }
  const descendants = collectDescendants(pid);
  for (const target of killTargets(pid, descendants, options.detached ?? true)) {
    try {
      process.kill(target, sig);
    } catch {}
  }
}
