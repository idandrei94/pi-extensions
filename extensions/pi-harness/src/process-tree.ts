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

/**
 * Kill a process and its descendant tree. On POSIX the child is spawned
 * detached so its process group can be signalled; Pi's bash tool spawns
 * detached shells, so descendants are also killed individually.
 */
export function killProcessTree(pid: number | undefined, sig: NodeJS.Signals): void {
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
  try {
    process.kill(-pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {}
  }
  for (const child of descendants) {
    try {
      process.kill(child, sig);
    } catch {}
  }
}
