# 21: Metrics lifecycle and formatting

**What to build:** lastCtx cleared on shutdown; listeners removed; panel reopens after dismiss; formatting edge cases fixed.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- metrics.ts:426-438 - lastCtx not cleared.
- metrics.ts:508,528 - listeners never removed.
- metrics.ts:313 - panelComponent stays set after dismiss.
- metrics-calc.ts:95-96 - formatTokens(999.6) -> 1000.
- metrics.ts:291 - undefined rounds.
- metrics-calc.ts:63 - TG underestimates.
- metrics-calc.ts:88 - NaN fallback.
- metrics.ts:298 - width 46 vs 48.
- metrics.ts:96-104 - swallows errors.

## Acceptance criteria

- [ ] No stale ctx after shutdown.
- [ ] Reload does not double-count.
- [ ] Panel reopens.
- [ ] Formatting edge cases covered by tests.
