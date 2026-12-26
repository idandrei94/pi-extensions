# 09: Panel rendering safety

**What to build:** Panels render sanitized text, handle large output without stack overflow, and keep multi-line commands/tasks out of headers.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- job-panel-core.ts:69,73 - push(...split) RangeError at ~131k lines.
- job-panel.ts:126, subagent-panel.ts:124 - multi-line header breaks the box.

## Acceptance criteria

- [ ] 200k-line output renders without throwing.
- [ ] Header uses first line only.
- [ ] Sanitizer applied (from 01).
