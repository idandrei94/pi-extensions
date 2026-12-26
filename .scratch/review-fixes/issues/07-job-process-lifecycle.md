# 07: Job process lifecycle

**What to build:** Jobs settle when the shell exits even if a grandchild holds pipes; the SIGKILL timer is tracked and cleared; taskkill spawn errors do not crash Pi; spawn failure finishes once.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- jobs.ts:185-190 - close never fires.
- jobs.ts:163-165 - untracked SIGKILL timer / PID reuse.
- process-tree.ts:44 - no error listener on taskkill spawn.
- jobs.ts:185-194 - double finish.
- process-tree.ts:44 - Windows /T misses orphaned grandchildren.

## Acceptance criteria

- [ ] Backgrounded grandchild does not hang the job.
- [ ] SIGKILL timer cleared on finish.
- [ ] Missing taskkill does not crash.
- [ ] One finish per job.
