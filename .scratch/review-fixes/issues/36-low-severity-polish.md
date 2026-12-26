# 36: Low-severity polish

**What to build:** Fix the remaining low-severity findings from the review.

**Blocked by:** None (can start immediately)

**Status:** done

## Findings

- panel-frame.ts:20 - width-1 frame misaligns; padding is not clamped to width.
- subagents.ts:512 - stderr cap can overshoot by one chunk.
- btw.ts:63 - maxHeight fixed at construction; terminal resize ignored.
- searsearch-core.ts:88-89 - resolveCaPath homeDir default ignores the passed env.

## Acceptance criteria

- [ ] frameLines handles width 1 and clamps padding.
- [ ] Subagent stderr cap is enforced in bytes.
- [ ] /btw overlay recomputes max height on render.
- [ ] resolveCaPath derives homeDir from the passed env.
