# 26: Image paste robustness

**What to build:** Bad clipboard bytes do not throw unhandled; previews separated; token matching uses boundaries; images attach in text order.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- image-paste.ts:44-58 - uncaught throw.
- image-paste-core.ts:55-58 - previews merge.
- image-paste.ts:76-82 - clearPendingImages unconditional; stale preview.
- image-paste-core.ts:40-53 - substring includes.
- image-paste-core.ts:63-78 - id order not text order; dedupe drops tokens.

## Acceptance criteria

- [ ] Corrupt clipboard returns null.
- [ ] Multiple previews separated.
- [ ] Literal [Image #1] not treated as token.
- [ ] Order matches text.
