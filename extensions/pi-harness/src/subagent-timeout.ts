/** Pure helpers for the subagent wrap-up ping. */

export const MIN_WRAP_UP_MS = 5 * 60 * 1000;
export const WRAP_UP_FRACTION = 0.1;

/** How long before the hard timeout the wrap-up ping fires, or 0 when it should not fire. */
export function wrapUpDelayMs(hardTimeoutMs: number): number {
  if (!(hardTimeoutMs > 0)) return 0;
  const warnMs = Math.max(hardTimeoutMs * WRAP_UP_FRACTION, MIN_WRAP_UP_MS);
  const delay = hardTimeoutMs - warnMs;
  return delay > 0 ? delay : 0;
}

/** Whole minutes the subagent has left when the wrap-up ping fires. */
export function wrapUpMinutes(hardTimeoutMs: number): number {
  const warnMs = Math.max(hardTimeoutMs * WRAP_UP_FRACTION, MIN_WRAP_UP_MS);
  return Math.round(warnMs / 60000);
}
