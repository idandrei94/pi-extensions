# 28: Fork/rewind correctness

**What to build:** Error/cancel paths do not use stale ctx; rewind uses Pi's editorText; ambiguous prefix match warns.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- fork.ts:110-113 - stale ctx in catch/cancel.
- fork.ts:139-142 - rewind clobbers editor and mangles images.
- fork.ts:70-74 - ambiguous prefix picks first.

## Acceptance criteria

- [ ] Error path notifies without stale ctx.
- [ ] Rewind preserves images/draft.
- [ ] Ambiguous prefix reported.
