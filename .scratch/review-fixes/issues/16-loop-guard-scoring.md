# 16: Loop guard scoring correctness

**What to build:** Missing tool results do not collide; chunked reads of one file do not false-positive; verdicts require confidence; alternationRatio is either weighted or removed.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- loop-guard-core.ts:173,221 - hashText("") constant counted.
- loop-guard-core.ts:120 - targetOf ignores offset/limit.
- loop-guard-core.ts:372 - no confidence gate.
- loop-guard-core.ts:243 - alternationRatio dead.
- loop-guard-core.ts:352 - extractFirstJsonObject grabs first brace.
- thinking-loop-core.ts:159 - fire overwritten; sample is last window.

## Acceptance criteria

- [ ] Empty results skipped.
- [ ] Chunked reads do not trigger review.
- [ ] Low-confidence verdict ignored.
- [ ] JSON extraction tries balanced candidates.
- [ ] Firing sample preserved.
