# 24: Image resize cache and parsing

**What to build:** Resize cache is cleared on session boundaries and capped by bytes; JPEG parser handles standalone markers; token floor consistent.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- images.ts:159,167 - ~256 MB cache never cleared.
- images.ts:100-118 - JPEG standalone markers misparsed.
- image-grid.ts:137-140 vs 161-181 - minPixels floor inconsistent.
- image-error.ts:30-37 - dead withOverflowHint.

## Acceptance criteria

- [ ] Cache cleared on session start/compact.
- [ ] RST/TEM markers skipped correctly.
- [ ] Token floor consistent.
