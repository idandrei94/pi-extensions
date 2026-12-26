/** Pure dotted-path helpers and API key masking for the settings menu. */

export function getPath(obj: any, dotted: string): any {
  let current = obj;
  for (const part of dotted.split(".")) {
    if (current === undefined || current === null || typeof current !== "object") return undefined;
    current = current[part];
  }
  return current;
}

/** Set a dotted path. Returns false without clobbering if an intermediate is not an object. */
export function setPath(obj: any, dotted: string, value: any): boolean {
  const parts = dotted.split(".");
  let current = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const next = current[part];
    if (next === undefined || next === null) {
      current[part] = {};
    } else if (typeof next !== "object" || Array.isArray(next)) {
      return false;
    }
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
  return true;
}

/** Mask literal API keys for display; env templates and commands stay readable. */
export function maskApiKey(value: string): string {
  if (!value) return "";
  if (value.startsWith("!")) return "!command (hidden)";
  if (value.startsWith("$")) return value;
  return "••••••••";
}
