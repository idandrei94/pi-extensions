# 37: Judgement-call cleanup

**What to build:** Double-check the three remaining judgement calls from the review and clean up wherever necessary to keep the codebase clean. Each item needs verification before any change: confirm whether it is a real problem, then either fix it or document why it stays.

**Blocked by:** None (can start immediately)

**Status:** done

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

## Verification

- **Sampling:** Pi's `openai-completions` applies `model.samplingParams` via
  `resolveSamplingParams` for the agent loop, and `modelRegistry.complete()`
  goes through `buildBaseOptions` which resolves the same `model.samplingParams`.
  So the hook rewrite was a duplicate. Fix: `model.samplingParams` is the single
  source of truth; `rewriteStrixfoldPayload` only rewrites the wire model id and
  removes `tool_choice`. Per-request overrides now survive.
- **Overflow hint:** `images.ts` `message_end` explicitly does not append the
  hint; the `agent_before_settle` fallback compaction replaced that path. The
  helpers were dead. Fix: removed `withOverflowHint`/`stripOverflowHint` and
  their test.
- **Process group:** `process.kill(-pid, sig)` only makes sense when `pid` leads
  its own process group. Fix: `killProcessTree` takes `{ detached?: boolean }`
  (default true) and uses a pure `killTargets` helper; callers pass
  `{ detached: process.platform !== "win32" }` to match their spawn options.

## Acceptance criteria

- [x] Each of the three items is verified against the current code and Pi
      behavior; findings recorded in the ticket comments.
- [x] Duplicated sampling has one source of truth (or a documented reason for
      both).
- [x] `withOverflowHint`/`stripOverflowHint` are either removed with their
      tests or kept with a documented reason.
- [x] `killProcessTree` makes the detached-group assumption explicit (option,
      guard, or documented contract).
- [x] No dead code or stale exports left behind; unit tests and Pi integration
      tests stay green.
