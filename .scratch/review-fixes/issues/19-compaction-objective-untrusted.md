# 19: Compaction objective/untrusted handling

**What to build:** /goal clear clears the objective; untrusted text is wrapped; message identity uses full content; completion flag only set for image compactions.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- compaction.ts:251 - stale objective after /goal clear.
- compaction.ts:289-292 - objective/file paths outside untrusted block.
- compaction.ts:239-244 - sameMessage prefix collision.
- compaction.ts:509 - unconditional markImageErrorCompactionCompleted.

## Acceptance criteria

- [ ] /goal clear removes objective.
- [ ] Additional context wrapped.
- [ ] Distinct messages not merged.
- [ ] Manual compaction does not disable image fallback.
