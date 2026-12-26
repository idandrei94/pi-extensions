# 22: Image eviction keying

**What to build:** Image keys are stable across branch/messages indexing; eviction preserves the prompt-cache prefix.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- images.ts:288-306 vs 57-78 - key index mismatch.
- images.ts:298-306 - eviction breaks cache prefix.

## Acceptance criteria

- [ ] Synthetic message without timestamp still evicted.
- [ ] Eviction documented/implemented to keep prefix stable.
