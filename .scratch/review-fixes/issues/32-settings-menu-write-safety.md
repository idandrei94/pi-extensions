# 32: Settings menu write safety

**What to build:** Settings writes re-read and merge under a lock; atomic write with permissions; failures surfaced; parse errors surfaced; API key masked; values sanitized.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- settings-menu.ts:641,652-666,893-906 - stale snapshot/whole-file overwrite.
- settings-menu.ts:665 - non-atomic, no permissions.
- settings-menu.ts:893-906 - silent write failure.
- settings-menu.ts:641-650 - parse errors swallowed.
- settings-menu.ts:63-68 - API key plaintext.
- settings-menu.ts:153 - ANSI injection.
- settings-menu.ts:678-690 - setPath clobbers non-object.
- settings-menu.ts:1265 - idle check skipped.

## Acceptance criteria

- [ ] Concurrent Pi write not lost.
- [ ] Write failure notified.
- [ ] API key masked.
- [ ] Corrupt file reported.
