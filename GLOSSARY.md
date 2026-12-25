# Glossary

- **Harness**: the Pi runtime plus this extension bundle, configured for the
  StrixFold endpoint.
- **StrixFold**: the OpenAI-compatible model server at
  `minastirith.danslab.home.net:12346`.
- **Wire model id**: the model name sent to StrixFold (`ds41-flash`), distinct
  from the local catalog model ids used by Pi.
- **Prompt cache**: StrixFold's exact-prefix cache; a warm prefix avoids
  recomputing earlier tokens.
- **Cache hit**: prompt tokens served from the prompt cache (`cacheRead`).
- **PP speed**: prefill speed, uncached input tokens divided by prefill time.
- **TG speed**: decode/generation speed, output tokens divided by decode time.
- **Subagent**: a child Pi session spawned by the `task` tool with its own
  context window and agent definition.
- **Subagent queue**: the FIFO wait list for subagents when the concurrency
  limit is full.
- **Concurrency limit**: the maximum number of subagents running at once
  (default 2).
- **Agent definition**: a Markdown file in `~/.pi/agent/agents/` describing a
  subagent's name, tools, model, thinking level, and prompt.
- **Goal**: a persistent objective for the session, advanced by continuations
  until completed, paused, or blocked.
- **Continuation**: a hidden prompt sent after a settled run to keep an active
  goal moving.
- **Stall**: consecutive goal rounds without new tool activity.
- **Goal skill reference**: a `/skill:<name>` token in a goal objective. The
  harness resolves the SKILL.md and injects its content once at start/resume
  and once right after compaction.
- **Compaction**: replacing older conversation history with a structured
  checkpoint summary to free context.
- **Handoff**: the primary compaction summary method; a structured document
  preserving goal, constraints, progress, decisions, critical context,
  verification, and next steps.
- **Soft compaction**: the fallback compaction method used when handoff fails.
- **Image budget**: the maximum number of images kept in one provider request
  (default 32).
- **Eviction memory**: the set of image occurrences already dropped from
  context; they stay dropped until compaction or tree navigation changes the
  prefix.
- **Image error**: StrixFold's rejection of a request carrying more images than
  its configured limit.
- **Error-triggering message**: the message whose images caused the image error;
  it must be excluded from compaction and the retried context.
- **Fork point**: a user message or assistant turn from which a new session is
  branched.
- **Rewind**: moving the session leaf to an earlier point in the same session
  tree.
- **Project trust**: Pi's gate for loading project-local `.pi` resources;
  default is `never`.
- **Global instructions**: user-level instructions in
  `~/.pi/agent/AGENTS.md`, loaded in every workspace.
- **Paste marker**: Pi's placeholder for a large paste, e.g.
  `[paste #1 +20 lines]` or `[paste #1 1234 chars]`; the content is stored in
  the editor's paste registry and expanded on submit.
- **Paste expansion**: replacing a paste marker in the editor with its actual
  content by clicking it; the remaining markers are renumbered.
- **Loop guard**: the harness check that watches recent assistant steps during
  an active goal and detects repeated investigation without progress.
- **Static signals**: cheap code-computed loop indicators (read-only ratio,
  repeated read targets, near-duplicate commands, duplicate results,
  consecutive text similarity, steps since progress).
- **Loop review**: the 400k thinking-off LLM call that classifies the recent
  steps as `progressing`, `looping`, `stuck`, or `needs_user` and returns the
  looping topic and a brief summary.
- **Nudge**: a real user message sent by the loop guard with the nudge text,
  the summary, and the looping topic; steered mid-round when the agent is
  running.
