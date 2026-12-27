# Plan: Pi-based harness via extensions

## Status: implemented

All phases are implemented in one extension package, `extensions/pi-harness/`,
with config, agents, skills, installer, and tests in this repo. It is installed
into `~/.pi/agent` on this machine. See `README.md` for the delivered feature
map and validation results.

Delivered deviations from the original module split:
- One extension package (`extensions/pi-harness/index.ts`) with feature modules
  under `src/` instead of ten separate extension directories. This keeps shared
  config, image-error state, and event wiring in one load unit.
- `strixfold-provider` also registers `cache_warming_decision` to stop cache
  warming for the free StrixFold cache.
- `compaction` tries `handoff` then `soft`, preserves the active goal objective,
  and excludes the StrixFold image-limit trigger message from summary and kept
  context.
- `image-budget` also performs DeepSeek grid preprocessing and handles the
  StrixFold image-limit error by triggering overflow compaction (with an
  `agent_before_settle` fallback when Pi cannot prepare a cut point).
- `goal` uses a goal tool (`complete`/`blocked`/`pause`/`status`) plus
  continuation and stall detection instead of a separate reviewer LLM call.
  `/goal pause` also aborts the running agent. There is no token budget and no
  round cap; a goal runs until the agent marks it complete or the user stops it
  (stall detection still pauses a stuck goal).
- `fork-rewind` adds `/fork-at` and `/rewind`; per-workspace history is Pi's
  built-in session directory.
- `question` is a custom tool with options, free-form answers, and multi-select.
- `trust-config` is settings (`defaultProjectTrust: "never"`) plus user-level
  agents/skills; standalone workspace `AGENTS.md`/`CLAUDE.md` still load as
  context per Pi behavior.
- A `/settings` harness menu was added after the initial plan: TUI intercepts
  `/settings` via a custom editor wrapper and opens a searchable menu for all
  harness parameters plus key Pi settings; RPC uses a select/input fallback.
  Changes save to `settings.json` and reload.
- Prompt history was added after the initial plan: up/down arrows browse
  previous prompts (including slash and `!` bash commands), persisted across
  sessions in `~/.pi/agent/prompt-history.json` (last 100 unique entries) and
  seeded from the current session.
- A forest theme (`themes/forest.json`) was added after the initial plan,
  centered on `#0f5930` and built from Refactoring UI palette 20.
- Clipboard image paste was added after the initial plan: `ctrl+v` / `alt+v`
  attaches the clipboard image to the prompt, shows a half-block preview above
  the editor, and swaps `[Image #N]` tokens for image blocks on submit.
- Paste marker expansion was added after the initial plan: clicking a
  `[paste #N +X lines]` / `[paste #N N chars]` marker in the editor expands it
  inline to its content, renumbers the remaining markers, and keeps the paste
  registry valid. Requires fullscreen TUI mode (the default).
- A loop guard was added after the initial plan: while a goal is active, the
  harness scores static repetition signals over the last 20 assistant steps,
  runs a 400k thinking-off LLM review above the threshold or every few rounds,
  and sends a steer user-message nudge with a brief summary and the looping
  topic. It keeps nudging with a cooldown and never pauses the goal.
- A streaming thinking-loop analyzer was added after the step-based guard missed
  a single-turn thinking doom loop: it samples `thinking_delta` every ~200
  tokens, scores 4-gram/6-gram repeat rate and vocabulary variety over the last
  400 words, and sends a steer nudge when the loop likelihood stays above the
  threshold for 3 consecutive samples.
- A review pass fixed confirmed findings across the pure modules and the Pi
  runtime. Regression tests are in `tests/review-findings.test.mjs`,
  `tests/mock-review-findings.mjs`, and `tests/mock-open-findings.mjs`.
- A `/agents` subagent panel was added after the initial plan: it lists
  subagents with status/stats, opens a compact activity view, aborts a running
  subagent, and shows a footer count. Subagents stay in print mode (observe
  only).
- Background jobs were added after the initial plan: a `job` tool runs shell
  commands in the background (max 4 concurrent, extras queue), wakes the session
  every 5 minutes while running, has a 30-minute hard timeout, and notifies the
  session with a `<background-result>` message when finished. `/jobs` shows the
  panel and the footer shows the running job count.
- Subagents became non-blocking after the initial plan: `task` gained
  `action: start/list/output/abort` and returns ids immediately. The session is
  poked with `<subagent-started>`, `<subagent-health>` every 5 minutes,
  `<subagent-result>`, and one `<subagent-group-result>` per parallel group or
  chain. The 10-minute kill timer was replaced by `healthCheckIntervalMs`
  (5 min) and `hardTimeoutMs` (30 min).
- Pi 1.11.0 is installed globally on this machine (`npm install -g
  @earendil-works/pi-coding-agent@1.11.0`).

## Goal

Run Pi normally and add the features we need as our own extension collection.
No Pi source changes unless a required hook is missing and the user explicitly
approves a patch.

## Constraints

- Only an OpenAI-compatible endpoint is needed (StrixFold).
- No API key is required today. The `apiKey` field is kept for future auth;
  support `TIRITH_API_KEY` when set.
- No permission system for now; sandbox later.
- Project trust default: `never`. Project `.pi` resources do not load unless
  explicitly trusted.
- Keep the skills currently configured in workspace local
  `D:\projects\ai\omp\.opencode\skills`.
- Keep the system prompt, tool set, and thinking effort stable during a
  session so StrixFold's prompt cache stays warm.
- No Pi source changes.

## Architecture

- **Repo:** `D:\projects\ai\omp\pi-extensions` holds modules, config snippets,
  skills, and tests.
- **Install:** symlink or copy each module into `~/.pi/agent/extensions/<name>`
  (global) so it loads in every project. Project-local `.pi/extensions` stays
  blocked by trust.
- **Config:** `~/.pi/agent/settings.json` and `~/.pi/agent/models.json`.
- **Skills:** copy/flatten the workspace `.opencode` skills into
  `~/.pi/agent/skills/<name>/SKILL.md` (user-level, not project-level).
- **Agents:** user-level agents in `~/.pi/agent/agents/` only by default.
- **No Pi fork:** Pi checkout stays upstream; extensions use Pi's public
  extension API.

## Modules

### 1. `strixfold-provider` (Phase 0)

Purpose: configure StrixFold and make Pi's OpenAI-completions client speak
StrixFold's DeepSeek V4.1 wire format.

Approach:

- Register provider `tirith` with `api: "openai-completions"`, base URL
  `https://minastirith.danslab.home.net:12346/v1`, and models:
  - `deepseek-v4.1-flash` (1M context, `maxTokens: 128000`)
  - `deepseek-v4.1-flash-400k` (400k context, `maxTokens: 65536`)
- API key: not required today. Keep an optional `apiKey` field
  (`$TIRITH_API_KEY`) for future auth; verify Pi's behavior when the variable
  is unset. The server accepts requests without an Authorization header.
- `before_provider_request`: rewrite `payload.model` to `ds41-flash` for the
  `tirith` provider. This keeps local catalog ids DeepSeek-classified while
  the wire id is correct.
- DeepSeek compat: use `models.json`/provider `compat` fields where Pi supports
  them (`thinkingFormat: "deepseek"`, `supportsReasoningEffort`,
  `requiresReasoningContentOnAssistantMessages`, `maxTokensField: "max_tokens"`,
  `samplingParams: { temperature: 0.6, top_k: 40 }`). If Pi lacks a field
  StrixFold needs, add it in `before_provider_request` (payload rewrite) rather
  than patching Pi.
- Image preprocessing: use the `context` hook to resize image blocks at the
  provider boundary. Reuse the DeepSeek grid rule (14px patch, 3:1 merge,
  1024-token cap, 544x544 floor, 2 MiB target, JPEG q85) and cache resized
  bytes by image content. Use `photon-node` or a small image library available
  to extensions; verify Pi's image block shape first.
- Optional: `before_provider_headers` to add `Authorization: Bearer <key>`
  only when `TIRITH_API_KEY` is set.

Verify:

- `pi --list-models` shows `tirith/*`.
- Live request reaches StrixFold with model `ds41-flash`.
- `reasoning_effort: high` returns reasoning; thinking off sends
  `reasoning_effort: none` (or Pi's equivalent).
- Tool calls work with `temperature: 0.6`, `top_k: 40`.
- No key set -> request succeeds without auth; key set -> Bearer header.

### 2. `searsearch` (Phase 0)

Purpose: SearXNG web search, replacing any other web search.

Approach:

- Register a custom tool `searsearch` via `pi.registerTool` / `defineTool`.
- Port the existing `searsearch.js` logic:
  - `SEARXNG_URL` env override, default `https://searxng.danslab.home.net`.
  - curl first with `--ssl-no-revoke` on win32, fetch fallback.
  - JSON output with ranked results, infoboxes, corrections, suggestions.
- Pi has no built-in `web_search` tool in the tool list we checked, so no
  built-in tool needs disabling. Confirm with `pi --help`/tool list.

Verify:

- Live SearXNG query returns numbered results.
- Tool appears in Pi's tool list and can be called by the model.

### 3. `subagents` (Phase 1)

Purpose: first-class subagents with max 2 parallel, 400k model, thinking high,
same sampling, plus `implementer` thinking off/blocking.

Approach:

- Adapt Pi's `examples/extensions/subagent` (spawns child `pi` processes).
- Register a `task` tool with single/parallel/chain modes.
- Enforce a semaphore queue of 2 concurrent subagents; extra tasks wait.
- Agent definitions in `~/.pi/agent/agents/`:
  - `task`, `explore`, `general`, `reviewer`: 400k model, thinking high.
  - `implementer`: 400k model, thinking off, blocking, same sampling.
- Load user-level agents only by default. Project agents require explicit
  opt-in and trust.
- Aggregate usage (turns, tokens, cache, context) per subagent.
- Ensure recursion depth 1 (subagents cannot spawn further subagents).

Verify:

- Three tasks in one batch -> max active 2, third starts after one completes.
- `implementer` creates/edits a file, main turn receives result inline,
  subagent usage has `reasoningTokens: 0` and no thinking blocks.
- Subagent uses `deepseek-v4.1-flash-400k` and thinking high.

### 4. `goal` (Phase 2)

Purpose: long-running goal loop like OpenCode `/goal`.

Approach:

- State persisted via `pi.appendEntry` (goal id, objective, status, tokens,
  time, continuation count).
- `/goal` command: create, show, pause, resume, clear, complete.
- Continuation on `agent_settled` / `agent_end`: if active and not complete,
  send a hidden continuation via `pi.sendUserMessage` or `pi.sendMessage`.
- Stall detection: if no new tool activity/progress after N continuations,
  pause and report.
- Footer status via `ctx.ui.setStatus`.
- `/skill:<name>` tokens in the objective resolve SKILL.md files and inject
  their content once at start/resume and once right after compaction.
- Use the detailed prompt template in [`GOAL_PROMPT.md`](GOAL_PROMPT.md).

Verify:

- `/goal <objective>` creates active goal; first turn runs; continuation
  starts after a yield.
- Goal tool/command marks complete; goal clears.
- Round/stall limits pause the goal.

### 5. `metrics` (Phase 2)

Purpose: usage metrics in footer/status.

Approach:

- Track `message_end` usage (`input`, `output`, `cacheRead`, `cacheWrite`,
  `reasoningTokens`, cost).
- Track subagent usage from the subagents module.
- Show session tokens, cache hit %, subagents, context usage via
  `ctx.ui.setStatus` or `ctx.ui.setFooter`.
- Use `ctx.getContextUsage()` for context occupancy.

Verify:

- First turn shows input/output; second turn shows cacheRead > 0.
- Subagent usage appears separately.
- Context usage matches Pi's context window.

### 6. `image-budget` (Phase 3)

Purpose: track images in context, configurable limit, drop old images without
breaking the prompt cache where possible.

Approach:

- `context` hook: count image blocks in messages; if over budget, drop oldest
  images in steps (e.g. 25% of budget).
- Keep an eviction memory per session so evicted images do not return until
  the prefix epoch moves (compaction/rewrite).
- Configurable via settings/env (e.g. `imageCountBudget`, `evictionStep`).
- Cache-aware: keep recent images and avoid rewriting the cached prefix when
  possible; fallback is fork + compaction.

Verify (mock OpenAI server):

- 33 images -> 25 remain (8 dropped, 25% of 32).
- Text-only follow-up still sends 25 images; evicted images stay dropped.
- Live image turn answers correctly.

### 7. `compaction` (Phase 4)

Purpose: high-quality compaction.

Approach:

- Use `session_before_compact` to provide a custom summary.
- Implement handoff-first, soft fallback prompts (structured summary with
  goal, constraints, progress, decisions, next steps, critical context).
- Preserve key facts and acceptance checks; test with known secret codes.
- Use `session_compact`/`session_compact_failed` for status.

Verify:

- Manual compaction on a >40k-token session produces a summary containing
  known facts.
- Compaction events fire; tokensBefore reported.
- Summary quality review by user.

### 8. `fork-rewind` (Phase 4)

Purpose: efficient fork/rewind from user messages and individual agent turns.

Approach:

- Pi already has `ctx.fork(entryId, { position: "before" | "at" })` and
  `ctx.navigateTree(targetId, options)`.
- Add commands/shortcuts for fork from current/selected user or assistant
  entry, and rewind.
- Use `session_before_fork`/`session_before_tree` hooks if needed.

Verify:

- Fork from assistant turn keeps user+assistant prefix, excludes later turns.
- Fork from user turn keeps only the user message.
- Rewind returns the user text and moves the leaf.

### 9. `skills` (Phase 5)

Purpose: keep the workspace `.opencode` skills.

Approach:

- Copy/flatten `D:\projects\ai\omp\.opencode\skills\**\SKILL.md` into
  `~/.pi/agent/skills/<name>/SKILL.md`.
- Update OpenCode-specific references to Pi's skill invocation/read paths.
- Keep `disable-model-invocation` semantics; Pi supports skills and prompt
  templates.
- Add a `strixfold` skill for endpoint facts if useful.

### 10. `trust-config` (Phase 5)

Purpose: block project resources by default.

Approach:

- Set `defaultProjectTrust: "never"` in `~/.pi/agent/settings.json`.
- Document `/trust` and `--approve` for explicit project trust.
- Subagent extension loads user-level agents only by default.
- Skills are user-level in `~/.pi/agent/skills`, not project-level.

### 11. `btw` (Phase 6)

Purpose: ask a quick side question about the conversation without adding it to
the session.

Approach:

- `/btw <question>` (or `/btw` to prompt) builds the transcript from
  `ctx.sessionManager.buildSessionProjection()` + `convertToLlm()`, the current
  prompt from `ctx.getSystemPrompt()`, and the active tool declarations from
  `pi.getAllTools()` filtered by `pi.getActiveTools()`.
- One `ctx.modelRegistry.complete()` call with thinking off, no tool loop, and
  `onPayload` applying the StrixFold rewrite (`complete()` bypasses
  `before_provider_request`).
- Answer opens in a centered markdown overlay with scroll and copy; RPC mode
  shows a `btw-answer` widget.
- Nothing is written to the session.

Verify:

- Same system prompt and tool declarations as the main session request.
- Wire model id `ds41-flash`, sampling `0.6`/`40`, thinking disabled.
- Session entry count unchanged after `/btw`.

## Phases

| Phase | Modules | Exit criteria |
| --- | --- | --- |
| 0 | `strixfold-provider`, `searsearch` | Live StrixFold session works; searsearch works. |
| 1 | `subagents` | Max-2 queue, implementer thinking off/blocking verified. |
| 2 | `goal`, `metrics` | Goal loop and usage metrics verified. |
| 3 | `image-budget` | 33 images -> 25, eviction memory verified. |
| 4 | `compaction`, `fork-rewind` | Summary quality, fork/rewind verified. |
| 5 | `skills`, `trust-config` | Workspace skills migrated; trust never; packaging/PATH. |
| 6 | `btw` | Side question answers from context; session unchanged. |

## Testing strategy

- Unit tests for pure logic (tool formatting, eviction, goal state, metrics).
- Live StrixFold tests via Pi print/RPC mode.
- Mock OpenAI server to inspect request payloads (model id, sampling, images).
- RPC tests for goal continuation, subagents, compaction, fork/rewind.
- Manual review for compaction quality.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Pi extension API lacks a hook | Use `before_provider_request`/`context`/`session_before_*`; ask before any Pi patch. |
| Optional API key rejected by Pi | Custom provider auth or no-auth sentinel; verify with live request. |
| DeepSeek V4.1 compat fields missing | Rewrite payload in `before_provider_request`; verify with live StrixFold. |
| Image resize library missing | Use `photon-node` (Pi dependency) or a small extension dependency. |
| Subagent child process lifecycle | Reuse Pi subagent example; add semaphore queue and cleanup. |
| Goal continuation loops | Stall detection, pause/resume; test with RPC. |
| Image eviction breaks cache | Eviction memory + stepped drops; test with mock server. |
| Compaction quality | Structured handoff prompt + known-fact tests; manual review. |
| Project trust does not gate `.pi/agents` | Subagent extension defaults to user-level agents only. |

## Open questions

- Exact Pi extension packaging/install method (symlink vs copy vs settings
  `extensions` paths).
- Whether Pi's `models.json` optional `apiKey` works when `TIRITH_API_KEY` is
  unset, or whether a custom provider auth is needed.
- Which image resize library to use inside the extension.
- Exact goal continuation trigger (`agent_settled` vs `agent_end`) and how to
  avoid duplicate continuations.
- Whether to expose metrics via `setStatus` or a custom footer.
