# 25: Paste expand undo/marker safety

**What to build:** Undo after expansion keeps markers valid; expanded content cannot be re-expanded as a marker; cursor offset matches normalized text; renumbering matches the editor.

**Blocked by:** None (can start immediately)

**Status:** done

## Findings

- paste-expand.ts:34-84 - undo restores cleared map.
- paste-expand.ts:52-57 - inserted content contains marker-like text.
- paste-expand.ts:63-72 - cursor ignores tab/CRLF normalization.
- paste-expand.ts:47-50 - renumber guard diverges.

## Acceptance criteria

- [ ] Undo leaves markers resolvable.
- [ ] Content with [paste #1 ...] does not re-expand.
- [ ] Cursor lands correctly with tabs/CRLF.

## Comments

- Undo finding verified as not a bug: Pi's `UndoStack.push` deep-clones the snapshot (`structuredClone`), so the snapshot keeps its own copy of the paste map. Undo restores both text and pastes consistently.
- Marker-like text inside expanded content is neutralized with a zero-width space so a later click cannot treat it as a real marker.
