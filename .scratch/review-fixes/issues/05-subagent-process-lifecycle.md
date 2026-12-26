# 05: Subagent process lifecycle

**What to build:** A subagent always settles (exit with grace timer if close never fires), the task is passed without hitting Windows argv limits, the registry never stays running after a throw, and multi-part final text is fully captured.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- subagents.ts:514-520 - promise never settles when grandchild holds stdout.
- subagents.ts:404 - task as argv; chain mode exceeds Windows limit.
- subagents.ts:399/554 - registry stuck running if temp-file write throws.
- subagents.ts:193 - getFinalOutput returns only first text part.
- subagents.ts:710 - {previous} replacement expands $ patterns.

## Acceptance criteria

- [ ] Child that backgrounds a process still settles.
- [ ] Long chain task does not fail spawn.
- [ ] Throw during setup marks the run failed.
- [ ] All text parts concatenated.
- [ ] $& in previous output is literal.
