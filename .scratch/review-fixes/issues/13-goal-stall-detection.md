# 13: Goal stall detection

**What to build:** Stall detection uses a real progress signal, ignores goal-tool calls, and repairs missing numeric fields on load.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- goal.ts:277 + goal-state.ts:143-145 - reason always undefined; dead branch.
- goal.ts:236 - any tool counts as progress, including goal status.
- goal-state.ts:113-124 - missing stalls gives NaN; dropped dead status.

## Acceptance criteria

- [ ] Clarifying-question turns do not count as stalls.
- [ ] goal status does not reset stall count.
- [ ] Persisted state with missing fields normalizes.
