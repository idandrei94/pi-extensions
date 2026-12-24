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
  until completed, paused, blocked, or out of budget.
- **Continuation**: a hidden prompt sent after a settled run to keep an active
  goal moving.
- **Stall**: consecutive goal rounds without new tool activity.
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
