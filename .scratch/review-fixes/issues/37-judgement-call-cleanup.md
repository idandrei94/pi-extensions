# 37: Judgement-call cleanup

**What to build:** Double-check the three remaining judgement calls from the review and clean up wherever necessary to keep the codebase clean. Each item needs verification before any change: confirm whether it is a real problem, then either fix it or document why it stays.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings (all three need to be double-checked)

- **Duplicated sampling** (`provider.ts`): sampling is set both via the model's
  `samplingParams: { temperature: 0.6, top_k: 40 }` and by the
  `before_provider_request` hook, which overwrites `temperature`/`top_k` for
  every request on the provider. Check whether `samplingParams` is still needed
  (e.g. for display or non-hook paths) and whether per-request overrides can
  work. Pick one source of truth or document why both are required.
- **Unused overflow-hint helpers** (`image-error.ts`): `withOverflowHint` and
  `stripOverflowHint` are exported but no source module imports them; only
  `tests/image-grid.test.mjs` uses them. Check whether the overflow-hint path is
  still part of the design (the fallback compaction replaced it) and either
  remove the helpers and their tests, or keep them with a clear reason.
- **Process-group assumption** (`process-tree.ts`): `process.kill(-pid, sig)`
  assumes `pid` is a detached process-group leader. All current callers spawn
  detached on POSIX, but the helper itself does not enforce or document that.
  Check whether a non-detached caller could kill an unrelated group; add a
  `detached` option or a guard/documentation so the assumption is explicit.

## Acceptance criteria

- [ ] Each of the three items is verified against the current code and Pi
      behavior; findings recorded in the ticket comments.
- [ ] Duplicated sampling has one source of truth (or a documented reason for
      both).
- [ ] `withOverflowHint`/`stripOverflowHint` are either removed with their
      tests or kept with a documented reason.
- [ ] `killProcessTree` makes the detached-group assumption explicit (option,
      guard, or documented contract).
- [ ] No dead code or stale exports left behind; unit tests and Pi integration
      tests stay green.
