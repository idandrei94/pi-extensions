# 12: Goal skill parsing/frontmatter

**What to build:** /skill:<name> matches real skill names and not URLs; frontmatter stripping requires a full closing fence; unquote does not mangle quoted objectives.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- goal-skills-core.ts:19-24 - regex matches URLs, breaks on _/uppercase.
- goal-skills-core.ts:83,95 - unclosed fence leaks YAML; \n---x matches.
- goal-state.ts:156-161 - greedy unquote mangles "a" and "b".

## Acceptance criteria

- [ ] https://x/skill:foo not matched.
- [ ] my_skill and Foo work.
- [ ] Unclosed frontmatter treated as malformed.
- [ ] Quoted objective preserved.
