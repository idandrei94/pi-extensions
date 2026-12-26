import * as fs from "node:fs";
import * as path from "node:path";

/** Real path when it exists, otherwise the resolved lexical path. */
export function realpathOrResolve(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** True when `child` is `parent` or inside it, after resolving symlinks. */
export function isPathInside(parent: string, child: string): boolean {
  const base = realpathOrResolve(parent);
  const target = realpathOrResolve(child);
  if (target === base) return true;
  const rel = path.relative(base, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** True when an agent file's real path stays inside the agents directory. */
export function isAgentFileInsideDir(dir: string, filePath: string): boolean {
  return isPathInside(dir, filePath);
}

export interface ContainedCwd {
  ok: boolean;
  cwd: string;
  error?: string;
}

/** Resolve `cwd` relative to `base` and require it to stay inside `base`. */
export function resolveContainedCwd(base: string, cwd: string | undefined): ContainedCwd {
  const resolvedBase = path.resolve(base);
  const effectiveCwd = path.resolve(resolvedBase, cwd ?? ".");
  if (!isPathInside(resolvedBase, effectiveCwd)) {
    return {
      ok: false,
      cwd: effectiveCwd,
      error: `Working directory must stay inside the project: ${cwd}`,
    };
  }
  return { ok: true, cwd: effectiveCwd };
}
