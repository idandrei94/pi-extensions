# 14: Loop guard review cooldown

**What to build:** A failed/timed-out review still sets the cooldown; the round is read fresh; reset does not race an in-flight review.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- loop-guard.ts:179,212 - null verdict skips lastReviewStep update -> review storm.
- loop-guard.ts:174 - stale round.
- loop-guard.ts:246 - reset clears in-flight flag while promise pending.

## Acceptance criteria

- [ ] Provider error does not cause per-step review calls.
- [ ] No duplicate nudge from stale round.
- [ ] Reset does not allow concurrent reviews.
