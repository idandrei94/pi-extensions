# 08: Job output handling

**What to build:** Output cap is enforced in bytes with a streaming UTF-8 decoder and safe truncation boundaries.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- jobs.ts:94-105 - char count not bytes; per-chunk utf8 decode splits multibyte; slice cuts surrogate pairs.

## Acceptance criteria

- [ ] Cap enforced in bytes.
- [ ] Multibyte chars split across chunks decode correctly.
- [ ] Truncation never splits a surrogate pair.
