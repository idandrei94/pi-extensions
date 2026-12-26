# 31: Prompt history robustness

**What to build:** Atomic writes; restrictive permissions; /settings not recorded; load dedupes/filters; nudge false positives fixed.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- prompt-history.ts:44 - non-atomic write.
- prompt-history.ts:44 - plaintext prompts.
- submit-intercept.ts:8 - /settings recorded.
- prompt-history.ts:33,43,55 - inconsistent limit.
- prompt-history.ts:61,77 - false positives.

## Acceptance criteria

- [ ] Crash mid-write does not corrupt file.
- [ ] File mode 0600.
- [ ] /settings not in history.
- [ ] Load dedupes/filters.
