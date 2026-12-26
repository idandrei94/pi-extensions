# 33: CA handling

**What to build:** CA path re-resolved per call; missing API reported; cert validated; searsearch CA handling appends to default store rather than replacing.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- ca.ts:5,14,26,29,34 - applied flag; misleading return.
- ca.ts:15 + searsearch-core.ts:91-101 - no cert validation.
- searsearch.ts:76, searsearch-core.ts:87-101 - --cacert/ca: replace default store.

## Acceptance criteria

- [ ] Changed CA path applied on reload.
- [ ] Missing TLS API returns undefined.
- [ ] Invalid PEM rejected.
- [ ] Public-CA SearXNG works with private CA configured.
