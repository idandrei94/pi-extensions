# 06: Job abort/status consistency

**What to build:** Aborting a queued-then-running job kills the process, releases the slot, clears timers, and finishes once. Abort escalates to SIGKILL.

**Blocked by:** 02 (Registry records mutate in place)

**Status:** ready-for-agent

## Findings

- jobs.ts:222-233 + job-registry.ts:54 - stale status in abort closure; slot leak; double notification.
- jobs.ts:231 - abort has no SIGKILL escalation.

## Acceptance criteria

- [ ] Abort of a promoted job kills the process and releases the slot.
- [ ] Timers cleared; one notification.
- [ ] Process ignoring SIGTERM is killed.
