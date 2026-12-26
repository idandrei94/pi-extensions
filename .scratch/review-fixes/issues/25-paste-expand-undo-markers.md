# 25: Paste expand undo/marker safety

**What to build:** Undo after expansion keeps markers valid; expanded content cannot be re-expanded as a marker; cursor offset matches normalized text; renumbering matches the editor.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- paste-expand.ts:34-84 - undo restores cleared map.
- paste-expand.ts:52-57 - inserted content contains marker-like text.
- paste-expand.ts:63-72 - cursor ignores tab/CRLF normalization.
- paste-expand.ts:47-50 - renumber guard diverges.

## Acceptance criteria

- [ ] Undo leaves markers resolvable.
- [ ] Content with [paste #1 ...] does not re-expand.
- [ ] Cursor lands correctly with tabs/CRLF.
