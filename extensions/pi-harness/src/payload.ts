export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Rewrite the request payload for StrixFold:
 * - local catalog ids (deepseek-v4.1-flash / -400k) become the wire id ds41-flash
 * - tool_choice is removed (StrixFold does not need it and "none" hurts cache)
 *
 * Sampling (temperature 0.6, top_k 40) is owned by the registered models'
 * `samplingParams`, which Pi applies to both the agent loop and `complete()`
 * calls. This rewrite leaves sampling untouched so per-request overrides work.
 */
export function rewriteStrixfoldPayload(payload: unknown, wireModelId = "ds41-flash"): unknown {
  if (!isObject(payload)) return payload;
  const next: Record<string, unknown> = { ...payload };
  if (typeof next.model === "string" && next.model !== wireModelId && !isStrixfoldCatalogModel(next.model)) {
    // Not a StrixFold model: leave the payload untouched.
    return payload;
  }
  if (typeof next.model === "string" && next.model !== wireModelId) {
    next.model = wireModelId;
  }
  delete next.tool_choice;
  return next;
}

export function isStrixfoldCatalogModel(modelId: string | undefined): boolean {
  return modelId === "deepseek-v4.1-flash" || modelId === "deepseek-v4.1-flash-400k";
}
