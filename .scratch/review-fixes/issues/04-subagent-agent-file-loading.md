# 04: Subagent agent-file loading hardening

**What to build:** Agent discovery only reads files whose real path stays inside the agents directory; cwd containment resolves symlinks; the confirm dialog lists exactly the agents that can run; headless mode refuses project agents.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Findings

- subagents.ts:124 - symlinked agent file read; exfiltration.
- subagents.ts:676 - lexical cwd check bypassable via symlink; ..data false reject.
- subagents.ts:688 vs 672-684 - confirmed agents differ from resolved agents.
- subagents.ts:688 - no confirmation in headless mode.

## Acceptance criteria

- [ ] Symlink pointing outside the agents dir is skipped.
- [ ] Symlink inside cwd pointing outside is rejected.
- [ ] Confirm list matches the runnable set.
- [ ] Headless run refuses project agents.
