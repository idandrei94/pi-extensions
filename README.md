# pi-extensions

Our extension collection for **Pi** (`D:\projects\ai\omp\pi`).

Goal: run Pi the normal way, keep Pi source untouched, and add the features we
need as our own extensions.

## Status

Implemented and installed into `~/.pi/agent` on this machine. Pi 1.11.0 is
installed globally (`npm install -g @earendil-works/pi-coding-agent@1.11.0`);
`pi --version` reports `1.11.0` and `pi --list-models` shows the `tirith`
models.

## What is in the bundle

| Path | What it is |
| --- | --- |
| `extensions/pi-harness/` | One Pi extension package with feature modules. |
| `extensions/pi-harness/src/provider.ts` | `tirith` provider, wire model id `ds41-flash`, sampling, thinking. No API key required; optional `TIRITH_API_KEY` is kept for future auth. |
| `extensions/pi-harness/src/searsearch.ts` | `searsearch` tool backed by self-hosted SearXNG; curl first, Node HTTPS fallback with our CA. |
| `extensions/pi-harness/src/subagents.ts` | `task` tool, semaphore queue (default max 2), single/parallel/chain, user-level agents only. |
| `extensions/pi-harness/src/subagent-registry.ts` | In-memory registry of subagent runs (status, usage, messages, abort handle, bounded history). |
| `extensions/pi-harness/src/subagent-panel.ts` | `/agents` panel: list subagents with status/stats, open a compact activity view, abort a running one; footer count. |
| `extensions/pi-harness/src/subagent-panel-core.ts` | Pure panel logic: status glyphs, stats/elapsed formatting, filtering, compact activity lines. |
| `extensions/pi-harness/src/subagent-inbox.ts` | Child-side inbox: polls the `PI_HARNESS_SUBAGENT_INBOX` file and steers the child with the wrap-up message. |
| `extensions/pi-harness/src/subagent-timeout.ts` | Pure wrap-up timing: `max(10% of the timeout, 5 minutes)` before the hard timeout. |
| `extensions/pi-harness/src/jobs.ts` | `job` tool: background shell jobs with queue, health checks, hard timeout, and finish notifications. |
| `extensions/pi-harness/src/job-registry.ts` | In-memory registry of background jobs (status, output, exit code, abort handle, bounded history). |
| `extensions/pi-harness/src/job-panel.ts` | `/jobs` panel: list jobs with status/stats, open output, abort a running job; footer count. |
| `extensions/pi-harness/src/job-panel-core.ts` | Pure job panel logic: status glyphs, stats, filtering, output lines. |
| `extensions/pi-harness/src/process-tree.ts` | Shared process-tree kill helper (POSIX process group when detached + descendants, Windows taskkill). |
| `extensions/pi-harness/src/goal.ts` | `/goal` commands, goal tool, continuation loop, stall detection, footer status, `/skill:<name>` injection. |
| `extensions/pi-harness/src/goal-skills-core.ts` | Pure goal-skill logic: `/skill:<name>` parsing, SKILL.md resolution, frontmatter stripping, `<skill>` block formatting. |
| `extensions/pi-harness/src/loop-guard.ts` | Loop detection during active goals: static signals plus a 400k thinking-off LLM review, then a steer nudge user message. |
| `extensions/pi-harness/src/loop-guard-core.ts` | Pure loop-guard logic: step extraction, static signals, suspicion score, review prompt, verdict parsing, nudge text. |
| `extensions/pi-harness/src/thinking-loop-core.ts` | Pure streaming-thinking analyzer: n-gram repeat rate, vocabulary variety, loop likelihood, nudge text. |
| `extensions/pi-harness/src/metrics.ts` | Session/turn tokens, cache hit %, PP/TG speeds, context usage, image count, subagent usage, `/metrics`. |
| `extensions/pi-harness/src/images.ts` | Image count budget (default 32), cache-aware stepped eviction, DeepSeek grid preprocessing, image-error compaction. |
| `extensions/pi-harness/src/image-paste.ts` | Clipboard image paste: attaches the image to the prompt (no temp path), renders a half-block preview above the editor. |
| `extensions/pi-harness/src/paste-expand.ts` | Click a `[paste #N +X lines]` marker in the editor to expand it inline to its content. |
| `extensions/pi-harness/src/compaction.ts` | Handoff/soft compaction with goal objective preservation and image-error trigger exclusion. |
| `extensions/pi-harness/src/fork.ts` | `/fork-at` from any user/assistant entry and `/rewind`. |
| `extensions/pi-harness/src/btw.ts` | `/btw` one-shot side question from the session context; overlay answer, nothing written to the session. |
| `extensions/pi-harness/src/btw-core.ts` | Pure `/btw` logic: context building, answer text, overlay layout and scroll. |
| `extensions/pi-harness/src/question.ts` | `question` clarification tool with options and free-form answers. |
| `extensions/pi-harness/src/prompt.ts` | Adds a small dynamic `<harness>` section to the system prompt. |
| `extensions/pi-harness/src/settings-menu.ts` | `/settings` menu for all harness parameters and key Pi settings; saves to `settings.json` and reloads. |
| `config/settings.json` | Default settings: StrixFold provider/model, trust `never`, compaction, custom `harness` config. |
| `config/SYSTEM.md` | Light, unopinionated system prompt replacing Pi's default preamble. |
| `config/AGENTS.md` | Fallback global instructions; install copies `~/.config/opencode/AGENTS.md` when present. |
| `agents/` | User-level agents: `task`, `explore`, `general`, `reviewer`, `implementer`. |
| `themes/` | Pi theme JSON. `themes/forest.json` is a dark green theme centered on `#0f5930`, built from Refactoring UI palette 20. Install copies it to `~/.pi/agent/themes/`. |
| `skills/` | Pi-ready skills: flattened workspace skills plus `skills/strixfold/`, with OpenCode "Skill tool" wording already rewritten to Pi's read-the-SKILL.md flow. Copy verbatim to `~/.pi/agent/skills/`. Install can also sync from `D:\projects\ai\omp\.opencode\skills` (transformed on install). |
| `scripts/install.mjs` | Installs the bundle into `~/.pi/agent` (or `--agent-dir`). |
| `scripts/pi-harness.ps1` | Optional Windows launcher that exports the private CA env vars. |
| `tests/` | Unit tests, mock OpenAI server tests, and live StrixFold tests. |

## Feature map

- **Web search:** `searsearch` tool only. Uses `SEARXNG_URL` or
  `https://searxng.danslab.home.net`. The extension trusts the private CA
  in-process via Node 24 `tls.setDefaultCACertificates()` and also passes the CA
  to curl/Node HTTPS explicitly.
- **Background jobs:** `job` tool (start/list/output/abort) runs shell commands in
  the background. Up to `harness.jobs.maxConcurrency` (default 4) run at once;
  extras queue and the session is poked when a queued job starts. While a job
  runs the session is woken every `healthCheckIntervalMs` (default 5 min) to
  check its health; jobs have a hard timeout of `hardTimeoutMs` (default 30 min)
  and output is capped at `maxOutputBytes` (default 256 KB). A finished job wakes
  the session with a `<background-result>` message. `/jobs` opens a bordered
  panel (active by default, `ctrl+a` toggles history) with status, command,
  elapsed, exit code, and output; `x` aborts a running job. The footer shows
  `⠖ N jobs`.
- **Subagent panel:** `/agents` opens a list of subagents (active by default,
  `ctrl+a` toggles recent history) with status glyph, agent, task, turns,
  tokens, elapsed, and model. `enter` opens a compact activity view (tool
  calls, tool results, final text; thinking is skipped), `x` aborts a running
  subagent, `esc` goes back/closes. The footer shows `⠖ N agents` while
  subagents run, and a finished subagent posts `↳ Agent finished · task`.
  RPC mode uses a select/notify fallback.
- **Subagents:** `task` tool (start/list/output/abort) with
  single/parallel/chain modes. It is non-blocking: `start` validates, spawns the
  child, and returns ids immediately. A shared FIFO semaphore enforces
  `harness.subagents.maxConcurrency` (default 2); extras queue and the session
  is poked with `<subagent-started>` when a queued subagent starts. While a
  subagent runs the session is woken every `healthCheckIntervalMs` (default
  5 min) with `<subagent-health>`; subagents have a hard timeout of
  `hardTimeoutMs` (default 60 min). Shortly before the timeout (10% of the
  timeout or 5 minutes, whichever is longer) the child is steered with a
  wrap-up message so it can report what it finished and what it left out. A
  finished subagent wakes the session with
  `<subagent-result>`, and a parallel group or chain sends one
  `<subagent-group-result>` when it is fully done. Agents load from
  `~/.pi/agent/agents` only by default; project agents require
  `harness.subagents.allowProjectAgents` and project trust, and the confirmation
  dialog cannot be disabled by the model. A `cwd` outside the project is
  rejected. Subagent children run on `deepseek-v4.1-flash-400k` with thinking
  high; `implementer` runs thinking off. Recursion depth is 1 (child does not
  register `task`). Abort kills the descendant process tree.
- **Theme:** `themes/forest.json` is a dark green theme centered on `#0f5930`,
  built from the Refactoring UI palette 20 (green, cool-grey, light-blue,
  purple, red, yellow). `settings.json` sets `"theme": "forest"`. Install
  copies the theme to `~/.pi/agent/themes/`.
- **Prompt caching:** stable system prompt/tools/thinking, no `tool_choice`,
  exact-prefix-friendly image eviction memory, cache-aware DeepSeek image
  preprocessing, and compaction that keeps recent tokens and preserves facts.
- **Compaction:** `session_before_compact` handler tries `handoff` then `soft`.
  It preserves goal objective, file lists, exact facts/paths/errors, and handles
  split turns. If StrixFold rejects an image limit error, the error-triggering
  message is excluded from compaction and from the retried context.
- **Provider:** only `tirith` (OpenAI-compatible StrixFold). Wire model id is
  rewritten to `ds41-flash`; tool turns sample `temperature 0.6`, `top_k 40`;
  thinking high/off. No API key is required; optional `TIRITH_API_KEY` is
  supported if auth is added later.
- **Prompt history:** up/down arrows browse previous prompts, including slash
  commands and `!` bash commands. History persists across sessions in
  `~/.pi/agent/prompt-history.json` (last 100 unique entries, newest first) and
  is seeded from the current session's user messages and bash executions.
- **Analytics:** a right-side TUI overlay panel (non-capturing, shown when the
  terminal is at least 130x24) with a thin solid gray block border and verbose
  session/turn metrics: model, context usage with a fill bar and a marker at
  the compaction threshold, image count, tokens, cache hit %, overall and
  per-turn PP/TG speeds, TTFT, wall time, subagent usage, and goal status.
  Labels use words (`input`, `output`, `cache read`, `cache write`) instead of
  arrows/R/W. `ctrl+alt+a` toggles the panel; the shortcut is shown in the
  footer. `/metrics` also toggles it; in RPC mode `/metrics` shows the report
  widget. The old `metrics` / `metrics-turn` footer statuses are removed.
- **Clipboard image paste:** `ctrl+v` / `alt+v` reads the clipboard image and
  attaches it to the prompt as an image block instead of inserting a temp file
  path. The editor shows a `[Image #N]` token and a half-block thumbnail
  preview above the editor; the `input` hook swaps the token for the image on
  submit. BMP clipboard data is converted to PNG with Photon. Ctrl+V works even
  when Windows Terminal sends an empty bracketed paste.
- **Expand paste markers:** clicking a `[paste #N +X lines]` / `[paste #N N
  chars]` marker in the editor expands it inline to the actual content. The
  remaining markers are renumbered and stay valid, the cursor lands after the
  expanded content, and `ctrl+z` restores the marker. Requires fullscreen TUI
  mode (the default), where Pi reports mouse clicks to the editor.
- **Images:** context keeps at most `harness.images.budget` (default 32) images.
  When over budget, oldest images are evicted in steps (default 25% of budget)
  and stay dropped until compaction/tree change. Images are resized to the
  DeepSeek V4.1 grid (14px patch, 3:1 downsample, 1024-token cap, 2 MiB target,
  JPEG q85) with a content-hash LRU cache. The analytics panel and `/metrics`
  show the effective (post-eviction) count. `/btw` applies the same eviction and
  preprocessing so it sends the same prefix. The system prompt tells the model
  not to load more than 10 images at once.
- **Goal:** `/goal <objective>`, `/goal`, `pause`, `resume`, `clear`,
  `complete`; `goal` tool for complete/blocked/pause/status; continuation on
  `agent_settled`; stall detection; footer status; persisted via `goal-state`
  custom entries on state changes (not per assistant message). The goal tool
  `pause` action aborts the running agent. `/skill:<name>` tokens in the
  objective resolve user-level (and trusted project) SKILL.md files; their
  content is injected once at start/resume and once right after compaction.
- **Loop guard:** while a goal is active, the harness watches the last
  `harness.loopGuard.windowSteps` (default 20) assistant steps. Cheap static
  signals (read-only ratio, repeated read targets, near-duplicate commands,
  duplicate results, consecutive text similarity, steps since progress) score
  suspicion. Above `staticThreshold` (default 0.5), or every
  `backstopRounds` (default 3) rounds, a 400k thinking-off LLM review returns
  `progressing` / `looping` / `stuck` / `needs_user` plus the looping topic and
  a brief summary. On `looping`/`stuck` the harness sends a real user message
  (`pi.sendUserMessage`) with the nudge text, the summary, and the topic; it
  steers mid-round when the agent is running. It keeps nudging (cooldown
  `cooldownSteps`, default 10) and never pauses the goal automatically.
- **Thinking loop guard:** while a goal is active, the harness also samples the
  streaming thinking text on `message_update` (`thinking_delta`). Every
  `harness.loopGuard.thinkingLoop.sampleEveryChars` (default 800, ~200 tokens)
  it scores the last `windowWords` (default 400) words: 4-gram and 6-gram
  repeat rate plus moving-average type-token ratio, combined into a 0-1 loop
  likelihood. When `sustainedSamples` (default 3) consecutive samples exceed
  `threshold` (default 0.5), it sends a steer nudge quoting the most repeated
  phrase, then waits `cooldownSamples` (default 20) before nudging again. This
  catches loops inside a single turn with no tool calls or rounds involved.
- **Fork/rewind:** `/fork-at` lists user messages and assistant turns and forks
  before/at the selected point; `/rewind` navigates the tree and restores user
  text to the editor.
- **Side questions (`/btw`):** `/btw <question>` (or `/btw` alone to prompt)
  sends the session's system prompt, history and active tool declarations plus
  the question to the current model in one `complete()` call. Thinking is off,
  no tool loop runs, and nothing is written to the session. The answer opens in
  a centered markdown overlay: `j/k` or arrows scroll, `PgUp/PgDn` page, `g/G`
  jump, `c` copies, `esc` closes. In RPC mode the answer shows as a `btw-answer`
  widget above the editor.
- **Per-workspace history:** Pi stores sessions under
  `~/.pi/agent/sessions/<encoded-cwd>/` by default. No override is needed.
- **Question tool:** `question` with `questions[]`, options, free-form answers,
  and multi-select; system prompt strongly encourages using it for clarifications.
- **Settings menu:** `/settings` opens the harness settings menu. In TUI mode a
  custom editor wrapper intercepts `/settings` before Pi's built-in handler and
  opens a searchable menu covering provider, subagents, images, goal,
  compaction, metrics, and key Pi settings. It includes an item to open Pi's
  built-in settings menu. In RPC mode `/settings` (and `/harness-settings`)
  provides a select/input menu fallback. Changes are written to
  `~/.pi/agent/settings.json` and the extension reloads automatically.
- **System prompt:** light `SYSTEM.md` plus a small dynamic `<harness>` section.
  Global instructions live in `~/.pi/agent/AGENTS.md` (install copies
  `~/.config/opencode/AGENTS.md` when present).
- **Project trust:** `defaultProjectTrust: "never"`. Project `.pi` settings,
  extensions, skills, prompts, themes, and system prompt files do not load by
  default. Standalone `AGENTS.md`/`CLAUDE.md` still load as context (Pi behavior).

## Install

```powershell
node scripts/install.mjs
# or into another agent dir:
node scripts/install.mjs --agent-dir C:\path\to\agent
```

The installer:
- copies `extensions/pi-harness` to `<agent-dir>/extensions/pi-harness`;
- copies `agents/*.md` to `<agent-dir>/agents`;
- copies the repo `skills/` bundle verbatim into `<agent-dir>/skills/<name>/`
  (it is already Pi-ready) and optionally syncs the workspace
  `.opencode/skills` (default `D:\projects\ai\omp\.opencode\skills`, or
  `--skills-source`), transforming OpenCode "Skill tool" references to Pi's
  read-the-SKILL.md flow on install;
- merges `config/settings.json` into `<agent-dir>/settings.json` (backs up an
  existing file to `settings.json.bak`);
- installs `SYSTEM.md` and `AGENTS.md` if missing (use `--force` to replace).

## Configuration

Custom harness settings live under `harness` in `settings.json`:

```json
{
  "harness": {
    "subagents": { "maxConcurrency": 2, "maxParallelTasks": 8, "allowProjectAgents": false, "healthCheckIntervalMs": 300000, "hardTimeoutMs": 3600000 },
    "jobs": { "maxConcurrency": 4, "healthCheckIntervalMs": 300000, "hardTimeoutMs": 1800000, "maxOutputBytes": 262144 },
    "images": { "budget": 32, "evictionStepPercent": 25, "maxImagesPerPrompt": 10 },
    "goal": { "maxStalls": 3, "maxObjective": 4000 },
    "compaction": { "methodOrder": ["handoff", "soft"], "maxSummaryTokens": 16384 },
    "provider": { "baseUrl": "...", "wireModelId": "ds41-flash" }
  }
}
```

Environment overrides: `PI_HARNESS_PROVIDER_BASE_URL`,
`PI_HARNESS_WIRE_MODEL_ID`, `PI_HARNESS_API_KEY` (optional, not needed today),
`PI_HARNESS_SUBAGENTS_MAX_CONCURRENCY`, `PI_HARNESS_IMAGE_BUDGET`,
`PI_HARNESS_IMAGE_EVICTION_STEP`, `PI_HARNESS_MAX_IMAGES_PER_PROMPT`,
`PI_HARNESS_GOAL_MAX_STALLS`, `SEARXNG_URL`,
`TIRITH_API_KEY` (optional, not needed today).

## Validation

Run from this repo:

```powershell
npm test                 # unit tests (385 tests)
npm run test:mock        # mock OpenAI server scenarios
npm run test:mock:review # review-finding regression scenarios
npm run test:mock:agents # /agents subagent panel scenario
npm run test:mock:jobs   # background job scenarios
node tests/mock-open-findings.mjs  # open-finding scenarios (Docker/Linux)
node tests/mock-btw.mjs  # /btw payload and no-session-mutation checks
node tests/live-btw.mjs  # live /btw against StrixFold
node tests/settings-menu.mjs  # /settings menu persistence + reload (RPC fallback)
npm run test:live        # live StrixFold scenarios (requires Pi CLI + StrixFold; no API key needed)
```

The mock tests need a base agent dir installed at
`%TEMP%\opencode\pi-harness-agent` (or `PI_HARNESS_TEST_AGENT_DIR`). The live
tests use `PI_CLI` or the throwaway Pi runtime path
`%TEMP%\opencode\pi-runtime\node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js`.

Verified in this workspace:
- Unit tests: 385/385 pass (including the review-finding, subagent-panel, and job-panel tests).
- Review-finding mock scenarios: all pass.
- Open-finding mock scenarios: all pass in a disposable Docker container.
- Mock core scenarios: provider payload/model/sampling/thinking, optional API
  key, question tool, image eviction (33 -> 25, stays 25), DeepSeek grid resize
  (1600x1600 -> 1302x1302), image-error compaction and fallback, subagent queue
  max 2, implementer thinking off.
- Mock advanced scenarios: goal continuation/completion/stall, handoff
  compaction with known facts, `/fork-at`, `/rewind`, per-workspace session path.
- Goal skills: mock test confirmed the skill block appears once in the kickoff
  and resume prompts, not in auto-continuation rounds, and once in the
  post-compaction message. Live StrixFold test confirmed a
  `disable-model-invocation` skill (`handoff`) was injected and quoted by the
  model.
- `/btw`: mock test confirmed the same system prompt and tool declarations as
  the main session, wire model id `ds41-flash`, sampling `0.6`/`40`, thinking
  disabled, the question appended as the last user message, and no session
  entries added. Live test answered from context and added nothing to the
  session, with and without arguments.
- Settings menu RPC test: `/settings` changed `harness.subagents.maxConcurrency`
  from 2 to 3, saved `settings.json`, reloaded, and showed the updated value.
- Analytics panel: right-side non-capturing overlay in TUI; `/metrics` toggles
  it; RPC report widget still works.
- Global Pi: `pi --version` -> `1.11.0`; `pi --list-models` shows both `tirith`
  models; live prompt via global `pi` returned `GLOBAL_PI_OK`.
- Live StrixFold: basic turns, cacheRead > 0 on second turn, `searsearch`,
  `task`/explore, image color turn, `/goal` completion, `/metrics` report,
  live image-error recovery excluding the trigger message, live implementer
  thinking off, live compaction preserving facts and goal objective.

## Known limitations / assumptions

- Pi 1.11.0 is installed globally on this machine. The repo installer still
  only installs the harness bundle into `~/.pi/agent`.
- Pi's compaction threshold is configured via `reserveTokens` (131072 for 1M,
  65536 for 400k) and `keepRecentTokens` (40000), not a percentage.
- DSML healing is not implemented as a Pi extension; live tool calls worked
  without it. If raw DSML tool markup appears, a healing layer would be needed.
- Pi's `navigateTree` RPC wrapper returns only `{ cancelled }`; `/rewind`
  extracts the user text from the entry and calls `setEditorText` itself.
- Standalone workspace `AGENTS.md`/`CLAUDE.md` load as context regardless of
  project trust (Pi behavior). Project `.pi` extensions/settings are blocked by
  `defaultProjectTrust: "never"`.
- The private CA is trusted in-process only when Node 24's
  `tls.setDefaultCACertificates()` is available; older Node versions need
  `NODE_EXTRA_CA_CERTS`.

## Review backlog

A full review of the bundle (all 20 commits since `4131577`) was tracked as 37
tickets under `.scratch/review-fixes/issues/`. All 37 tickets are implemented
and closed. The review covered all 41 source files and added four edge-case
test files (`tests/edge-cases-*.test.mjs`, 61 tests). Unit tests: 385 pass, 0
fail, 0 skipped. All 8 mock Pi integration suites pass. See `docs/FINDINGS.md`
and ADR-031/ADR-032/ADR-034 in `docs/DECISIONS.md`.
