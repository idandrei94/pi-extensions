# 29: Question tool correctness

**What to build:** Sentinel labels do not collide with real options; abort checked between questions; duplicate labels selectable; text sanitized.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- question.ts:86-127 - sentinel label collision.
- question.ts:104-127 - abort not checked between questions.
- question.ts:88-96 - duplicate labels.
- question.ts:141-150 - raw text.

## Acceptance criteria

- [ ] Option named Done selecting works.
- [ ] Abort stops remaining questions.
- [ ] Duplicate labels both selectable.
