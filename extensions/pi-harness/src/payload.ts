export interface StrixfoldSampling {
  temperature: number;
  top_k: number;
}

export const DEFAULT_SAMPLING: StrixfoldSampling = { temperature: 0.6, top_k: 40 };

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Rewrite the request payload for StrixFold:
 * - local catalog ids (deepseek-v4.1-flash / -400k) become the wire id ds41-flash
 * - tool turns always sample with temperature 0.6 and top_k 40
 * - tool_choice is removed (StrixFold does not need it and "none" hurts cache)
 */
export function rewriteStrixfoldPayload(
  payload: unknown,
  wireModelId = "ds41-flash",
  sampling: StrixfoldSampling = DEFAULT_SAMPLING,
): unknown {
  if (!isObject(payload)) return payload;
  const next: Record<string, unknown> = { ...payload };
  if (typeof next.model === "string" && next.model !== wireModelId && !isStrixfoldCatalogModel(next.model)) {
    // Not a StrixFold model: leave the payload untouched.
    return payload;
  }
  if (typeof next.model === "string" && next.model !== wireModelId) {
    next.model = wireModelId;
  }
  next.temperature = sampling.temperature;
  next.top_k = sampling.top_k;
  delete next.tool_choice;
  return next;
}

export function isStrixfoldCatalogModel(modelId: string | undefined): boolean {
  return modelId === "deepseek-v4.1-flash" || modelId === "deepseek-v4.1-flash-400k";
}
