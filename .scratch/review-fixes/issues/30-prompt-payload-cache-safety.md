# 30: Prompt/payload cache safety

**What to build:** Payload rewrite only for StrixFold models; prompt harness section snapshotted at session start.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- payload.ts:25-27 - rewrites any model.
- prompt.ts:11-12 - live config changes system prompt mid-session.
- prompt.ts:11 - hardcoded model claim.

## Acceptance criteria

- [ ] Non-StrixFold request untouched.
- [ ] Settings change does not alter system prompt mid-session.
- [ ] Prompt text derives from config.
