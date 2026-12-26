# 10: Panel RPC/selection correctness

**What to build:** RPC selection maps by index not label text; records are re-fetched after awaits; elapsed ticks; listeners are unsubscribed on reload.

**Blocked by:** 02 (Registry records mutate in place)

**Status:** ready-for-agent

## Findings

- job-panel.ts:247,251,258-260; subagent-panel.ts:244,248,254-257 - indexOf label collision; stale snapshot after await.
- both panels - no timer; frozen elapsed.
- subagent-panel.ts:283, job-panel.ts:286 - listeners never unsubscribed.

## Acceptance criteria

- [ ] Duplicate labels select the right record.
- [ ] Finished-during-dialog record is not aborted.
- [ ] Elapsed updates while running.
- [ ] Reload does not duplicate handlers.
