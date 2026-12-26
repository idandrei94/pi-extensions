# 23: Image error compaction boundary

**What to build:** The kept boundary skips past the deleted error entry; pending error clears only after compaction succeeds.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- images.ts:349-352 + compaction.ts:397-399 - boundary points at deleted entry.
- images.ts:352 - pending cleared before compaction succeeds.
- images.ts:281 - session_compact does not clear pending.

## Acceptance criteria

- [ ] Boundary points past the error entry.
- [ ] Pending survives a failed compaction.
- [ ] Pending cleared on session_compact.
