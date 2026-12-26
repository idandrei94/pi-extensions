# 35: Failing edge-case tests

**What to build:** Fix the 7 failing edge-case tests (or correct expectations where behaviour is intentional).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- recordGoalUsage propagates NaN.
- parseGoalCommand('"pause"') returns pause.
- extractSteps windowSteps 0 returns all.
- scrollWindow(lines,0,0) returns one line.
- buildSearchUrl page < 1 not clamped.
- prompt-history load does not dedupe/filter.
- wrapSubmit(undefined,...) throws.

## Acceptance criteria

- [ ] All 7 tests pass or are corrected with a documented decision.
- [ ] node --test tests/*.test.mjs is green.
