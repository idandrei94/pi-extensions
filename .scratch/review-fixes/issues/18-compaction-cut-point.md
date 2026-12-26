# 18: Compaction cut-point correctness

**What to build:** Moving the cut point never drops messages unsummarized; when the trigger is in the kept tail, dropped messages are added to the summary; when the whole context fits, the recent conversation is preserved; fallback handles the image trigger.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- compaction.ts:395-400 - kept messages dropped; whole-context case drops recent conversation; backward move duplicates.
- compaction.ts:502-505 - fallback re-sends poisoned message.
- compaction.ts:185-192,131 - front-drop loses original request.

## Acceptance criteria

- [ ] No message lost or duplicated at the cut.
- [ ] Image trigger removed even on fallback.
- [ ] First user message kept.
