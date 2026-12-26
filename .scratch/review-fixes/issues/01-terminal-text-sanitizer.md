# 01: Shared terminal text sanitizer

**What to build:** A single helper strips ANSI escape sequences and C0/C1 control characters (keeping newlines where the caller needs them) before any untrusted text is rendered to the terminal. All renderers use it.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- job-panel-core.ts:69,73, subagent-panel-core.ts:96,100, job-panel.ts:126, subagent-panel.ts:124 - raw untrusted command/task/output rendered; ESC[2J, OSC title, hide-cursor execute.
- btw-core.ts:88-90,124,127 - question preview and answer body unstripped.
- question.ts:141-150, fork.ts:36-40 - model/session text unstripped.
- settings-menu.ts:153 (via SettingsList truncateToWidth) - settings string values unstripped.
- searsearch-core.ts:57-80 - titles/snippets/answers unstripped.

## Acceptance criteria

- [ ] Helper strips ESC/CSI/OSC and C0/C1 controls, preserves newlines when requested.
- [ ] Panels, /btw, question, settings, searsearch render through it.
- [ ] Unit tests cover ESC[2J, OSC title, lone \r, and unicode.
