# 27: BTW concurrency/safety

**What to build:** Concurrent /btw calls do not race; context is truncated to a budget; output sanitized; RPC widget cleared; overlay fits short terminals.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- btw.ts:175,226,232,242 - no re-entrancy guard.
- btw.ts:180-192 - no history truncation.
- btw.ts:9,232,237 - ANSI injection.
- btw.ts:232 - RPC widget never cleared.
- btw.ts:32-34,66-68 - overlay overflow.
- btw.ts:204 - live ctx.model.
- btw.ts:83-85 - copy() failure no render.
- btw-core.ts:90 - questionPreview max <= 0.

## Acceptance criteria

- [ ] Second concurrent call rejected/ignored.
- [ ] Long session truncated.
- [ ] Output sanitized.
- [ ] Short terminal fits.
