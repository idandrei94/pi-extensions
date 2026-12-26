# 11: Goal skill file resolution

**What to build:** Skill discovery follows symlinks only within the skills root, tracks visited real paths, and caps depth.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- goal-skills-core.ts:45-71 - symlink walk reads anywhere; loop -> . hangs.

## Acceptance criteria

- [ ] Symlink outside root skipped.
- [ ] Cycle terminates.
- [ ] Depth cap enforced.
