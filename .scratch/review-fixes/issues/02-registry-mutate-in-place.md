# 02: Registry records mutate in place

**What to build:** updateJob/finishJob and updateSubagent/finishSubagent mutate the existing record instead of replacing it, so holders of a record (abort closures, panels, metrics) never see stale fields.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- job-registry.ts:54,61 and subagent-registry.ts - copy-on-write replaces records; stale status in abort closure.

## Acceptance criteria

- [ ] Records are mutated in place.
- [ ] A holder keeps seeing current status after update/finish.
- [ ] Existing registry tests still pass.
