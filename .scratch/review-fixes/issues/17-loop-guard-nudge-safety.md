# 17: Loop guard nudge safety

**What to build:** Nudge text wraps untrusted content, drops suggestedNudge, caps length, branches wording on verdict status, and uses the captured model for provider checks.

**Blocked by:** 01 (Shared terminal text sanitizer)

**Status:** ready-for-agent

## Findings

- loop-guard-core.ts:397, thinking-loop-core.ts:170 - raw LLM/user text in steer message.
- loop-guard-core.ts:397 - objective loses untrusted wrapper.
- loop-guard-core.ts - wording wrong for stuck.
- btw.ts:204 - uses live ctx.model.

## Acceptance criteria

- [ ] Injected text wrapped and capped.
- [ ] stuck wording differs.
- [ ] Provider check uses captured model.
