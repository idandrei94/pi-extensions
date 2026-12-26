# 20: Metrics aggregation

**What to build:** Subagent turns sum correctly; reconstruct restores completed/failed; live and reload use the same token field.

**Blocked by:** 02 (Registry records mutate in place)

**Status:** ready-for-agent

## Findings

- metrics.ts:397-408,514-524 - turns always 2.
- metrics.ts:395-409 - completed/failed not restored.
- metrics.ts:405 vs 522 - different token fields.

## Acceptance criteria

- [ ] turns equals run count.
- [ ] Reload shows ok/fail counts.
- [ ] Token totals match live vs reload.
