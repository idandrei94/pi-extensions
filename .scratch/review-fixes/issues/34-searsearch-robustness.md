# 34: Searsearch robustness

**What to build:** Per-page failures keep partial results; result cap counted correctly; scheme allowlist; buffering capped; errors surfaced.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- searsearch.ts:125-135 - one page failure discards all.
- searsearch-core.ts:73 - string scan cap.
- searsearch-core.ts:36-44 - no scheme allowlist.
- searsearch.ts:28-31 - unbounded buffering.
- searsearch.ts:84-89 - silent fallback.

## Acceptance criteria

- [ ] Page 4 failure keeps pages 1-3.
- [ ] Cap counts results not string matches.
- [ ] file:// rejected.
- [ ] Oversized response aborted.
