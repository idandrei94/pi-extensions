# Decisions

## ADR-001: Extension-only, no Pi source changes

- **Status:** accepted
- **Context:** Pi already has an extension system covering tools, commands,
  events, providers, compaction, fork/tree, and status/footer. The user wants
  to install Pi normally and maintain our own extensions.
- **Decision:** build features as extensions in this repo. Do not modify Pi
  source. If a required hook is missing, stop and ask before considering a
  patch.
- **Consequences:**
  - Pi stays on upstream history and can be updated normally.
  - Features depend on Pi's public extension API.
  - Some features may need payload/message rewriting instead of core changes.

## ADR-002: Project trust defaults to `never`

- **Status:** accepted
- **Context:** Pi has `defaultProjectTrust` with `ask`, `always`, `never`.
  Project `.pi` resources can execute code/extensions.
- **Decision:** set `defaultProjectTrust: "never"` in user settings. Project
  `.pi` resources load only after explicit `/trust` or `--approve`.
- **Consequences:**
  - Project `.pi` settings, MCP, extensions, skills, prompts, themes, and
    system prompt files do not load by default.
  - Standalone `AGENTS.md`/`CLAUDE.md` still load; treat folder instructions as
    untrusted input.
  - Trust is not a sandbox.

## ADR-003: First milestone is provider + searsearch

- **Status:** accepted
- **Context:** Need a working StrixFold session and web search before building
  larger features.
- **Decision:** Phase 0 builds `strixfold-provider` and `searsearch`.
- **Consequences:**
  - Validate model id, optional API key, sampling, thinking, and SearXNG first.
  - Later modules build on the same extension collection.

## ADR-004: Repo is `D:\projects\ai\omp\pi-extensions`

- **Status:** accepted
- **Context:** User chose a new repo in the workspace for the extension
  collection.
- **Decision:** use `D:\projects\ai\omp\pi-extensions`.
- **Consequences:**
  - Pi checkout remains at `D:\projects\ai\omp\pi`.
  - Extensions are installed from this repo into `~/.pi/agent/extensions/`.

## ADR-005: Skills are user-level

- **Status:** accepted
- **Context:** Project trust is `never`, so project `.pi/skills` do not load.
  The workspace `.opencode` skills must remain available.
- **Decision:** copy/flatten the workspace `.opencode` skills into
  `~/.pi/agent/skills/<name>/SKILL.md`.
- **Consequences:**
  - Skills load in every project.
  - OpenCode-specific references need adapting for Pi.
  - Project-level skills stay blocked unless explicitly trusted.

## ADR-006: Subagents load user-level agents only by default

- **Status:** accepted
- **Context:** Pi's trust list does not include `.pi/agents`, so project agents
  would not be blocked by `defaultProjectTrust: "never"`.
- **Decision:** the subagent extension loads `~/.pi/agent/agents/` only by
  default. Project `.pi/agents` requires explicit opt-in and trust.
- **Consequences:**
  - Project agents do not load accidentally.
  - User-level agents are the normal path.

## ADR-007: Use Pi's `models.json` compat plus payload rewriting

- **Status:** accepted
- **Context:** Pi supports `models.json` provider/model config, `compat`,
  `samplingParams`, and `before_provider_request`.
- **Decision:** configure StrixFold with `models.json`/provider registration and
  use `before_provider_request` for the wire model id and any missing DeepSeek
  compat fields.
- **Consequences:**
  - No Pi source patch for provider behavior.
  - Must verify Pi's optional API key behavior and DeepSeek V4.1 compat.

## ADR-008: One extension package with feature modules

- **Status:** accepted
- **Context:** The plan listed ten modules. Shared config, image-error state,
  and event ordering are easier to keep consistent in one load unit.
- **Decision:** deliver one Pi extension package, `extensions/pi-harness/`, with
  `index.ts` wiring feature modules under `src/`.
- **Consequences:**
  - One directory to install and reload.
  - Modules still map one-to-one to the planned features and are tested
    individually where pure logic exists.

## ADR-009: Trust the private CA in-process

- **Status:** accepted
- **Context:** Pi's provider requests and Node fetch fail TLS unless the mkcert
  root CA is trusted. Node 24 exposes `tls.setDefaultCACertificates()`.
- **Decision:** the extension loads the CA (from env or `~/bin/mkcert-rootCA.pem`)
  and adds it to Node's default CA store at load. SearXNG also passes the CA
  explicitly to curl and Node HTTPS.
- **Consequences:**
  - Pi works without requiring `NODE_EXTRA_CA_CERTS` on Node 24.
  - Older Node versions still need `NODE_EXTRA_CA_CERTS`.
  - The CA path is configurable via env.

## ADR-010: Image budget eviction plus image-error compaction

- **Status:** accepted
- **Context:** StrixFold rejects requests with more than 32 images across all
  messages, and any later request that includes the error-triggering message is
  rejected again.
- **Decision:** proactively evict oldest images in steps (25% of budget) with
  eviction memory until compaction/tree change. If StrixFold still returns the
  image-limit error, set a pending image-error flag in `message_end` (without
  rewriting the persisted error message) and let the `agent_before_settle`
  fallback append a compaction draft plus a `context_edit` that omits the error
  message. The compaction hook excludes the trigger message from summary and
  kept context.
- **Consequences:**
  - Normal sessions stay under the limit without server errors.
  - Image errors recover automatically and do not poison later requests.
  - Evicted images stay dropped until the prefix epoch moves, preserving cache.
  - The image transform is shared with `/btw`, which bypasses the agent loop's
    `context` hook; the analytics panel and `/metrics` report the effective
    (post-eviction) count, not the raw branch count.

## ADR-011: Handoff/soft custom compaction

- **Status:** accepted
- **Context:** Pi's default compaction is a single prompt. oh-my-pi and
  deepseek-harness use structured handoff/soft summaries with fact preservation.
- **Decision:** implement `session_before_compact` with a handoff prompt then a
  soft fallback, split-turn handling, file-operation tags, goal objective
  preservation, and budget-aware conversation fitting.
- **Consequences:**
  - Compaction preserves exact paths, errors, facts, and active goal objective.
  - If both methods fail, Pi's default compaction is used as fallback.

## ADR-012: Goal tool plus continuation loop

- **Status:** accepted
- **Context:** OpenCode `/goal` uses a reviewer LLM call per round. The plan
  called for a goal tool/command and stall detection.
- **Decision:** implement `/goal` commands, a `goal` tool for
  complete/blocked/pause/status, hidden kickoff/continuation messages on
  `agent_settled`, stall detection based on tool activity, and footer status.
  `/goal pause` and the `goal` tool's `pause` action abort the running agent.
  Goal state is persisted on state changes (create, round end, pause, complete),
  not on every assistant message. A goal runs until the agent marks it complete,
  the user pauses/clears it, or stall detection pauses it. There is no token
  budget and no round cap; token usage is tracked for reporting only.
- **Consequences:**
  - No extra reviewer LLM call per round.
  - The model must call the goal tool with evidence to complete a goal.
  - Goal state persists in session entries and survives resume/fork.
  - Legacy `budget-limited` states load as paused.

## ADR-013: Read global settings directly at extension load

- **Status:** accepted
- **Context:** `pi.getSettings()` is not available during extension loading.
- **Decision:** read `<agent-dir>/settings.json` directly in the extension
  factory; `/reload` re-reads it. Custom harness config lives under `harness`.
- **Consequences:**
  - Provider registration can use configured values at load.
  - Project settings are not read for harness config (project trust is never).

## ADR-014: Light system prompt plus a small harness section

- **Status:** accepted
- **Context:** The user wants a light, unopinionated system prompt and a global
  `AGENTS.md` like OpenCode.
- **Decision:** ship `config/SYSTEM.md` as a short preamble; add a dynamic
  `<harness>` section via `before_agent_start` with question, search, subagent,
  image, cache, and goal notes. Global instructions live in
  `~/.pi/agent/AGENTS.md`; the installer copies `~/.config/opencode/AGENTS.md`
  when present.
- **Consequences:**
  - Pi's default docs/tools/rules preamble is replaced.
  - The harness section is stable within a session, preserving prompt cache.

## ADR-015: Fork/rewind commands and built-in per-workspace history

- **Status:** accepted
- **Context:** Pi has `/fork` for user messages and `/tree`; sessions are stored
  per working directory by default.
- **Decision:** add `/fork-at` (any user message or assistant turn; before/at for
  user messages) and `/rewind` (tree navigation with editor text restored). Keep
  Pi's default per-workspace session directory.
- **Consequences:**
  - Forking from assistant turns is available.
  - No custom session storage layer is needed.

## ADR-016: In-extension subagent semaphore and depth guard

- **Status:** accepted
- **Context:** Pi's subagent example spawns child `pi` processes with no shared
  queue across tool calls.
- **Decision:** use a shared FIFO `Semaphore` in the extension (default max 2),
  spawn child `pi --mode json -p --no-session` processes with agent model/tools/
  thinking, and set `PI_HARNESS_SUBAGENT_DEPTH`/`PI_HARNESS_DISABLE_SUBAGENTS` so
  children do not register `task`.
- **Consequences:**
  - Parallel tasks and separate `task` calls share the same concurrency limit.
  - Recursion depth is 1.
  - Child usage is recorded via `pi.appendUsage` and aggregated in metrics.

## ADR-017: Repo installs the bundle, not Pi itself

- **Status:** accepted
- **Context:** The repo must not silently install new system software.
- **Decision:** the repo contains the extension bundle, config, agents, skills,
  installer, and tests. The installer writes to `~/.pi/agent`; Pi itself is
  installed separately by the user.
- **Consequences:**
  - The repo stays portable and does not manage Pi versions.
  - Tests use a throwaway Pi runtime path or `PI_CLI`.

## ADR-018: `/settings` harness menu via editor interception

- **Status:** accepted
- **Context:** Pi's built-in `/settings` is hardcoded in the TUI and cannot be
  extended without patching Pi. The user wants a `/settings` menu for all
  harness parameters.
- **Decision:** in TUI mode the extension installs a `CustomEditor` subclass
  that intercepts `/settings` before Pi's built-in handler and opens a
  searchable harness settings menu. The menu covers provider, subagents,
  images, goal, compaction, metrics, and key Pi settings, and includes an item
  to open Pi's built-in settings menu. In RPC mode `/settings` and
  `/harness-settings` use a select/input fallback. Changes write to
  `~/.pi/agent/settings.json` and reload the extension.
- **Consequences:**
  - No Pi source patch is needed.
  - Pi's built-in settings remain reachable from the menu.
  - `/settings` in TUI opens the harness menu; `/harness-settings` is an alias.

## ADR-019: Pi installed globally on this machine

- **Status:** accepted
- **Context:** The user explicitly asked to install Pi globally.
- **Decision:** install `@earendil-works/pi-coding-agent@1.11.0` globally with
  npm; the repo installer still only manages the harness bundle in
  `~/.pi/agent`.
- **Consequences:**
  - `pi` is available on PATH (`C:\Program Files\nodejs\pi.cmd`).
  - The repo remains portable; global Pi version is managed by npm.

## ADR-020: Right-side analytics overlay panel

- **Status:** accepted
- **Context:** Footer status keys were cramped, duplicated, and hard to read.
- **Decision:** render analytics in a non-capturing TUI overlay anchored
  top-right (`width: 50`, visible on terminals at least 130x24) with verbose
  lines for model, context, images, tokens, cache hit, PP/TG speeds, TTFT, last
  turn, subagents, and goal status. Use words (`input`, `output`, `cache read`,
  `cache write`) instead of arrows/R/W. `ctrl+alt+a` toggles the panel and the
  shortcut is shown in the footer; `/metrics` also toggles it. RPC mode keeps
  the report widget.
- **Consequences:**
  - Pi's built-in footer is left uncluttered except for the shortcut hint.
  - The panel does not capture keyboard focus, so the editor remains usable.
  - On narrow terminals the panel is hidden automatically.

## ADR-021: Forest theme centered on #0f5930

- **Status:** accepted
- **Context:** The user wants a greenish Pi theme centered on the dark forest
  green `#0f5930`.
- **Decision:** ship `themes/forest.json` (dark appearance), built from the
  Refactoring UI palette 20 (green, cool-grey, light-blue, purple, red,
  yellow), with `#0f5930` as the user message / selection background and the
  green scale for accents, borders, and thinking levels. Set `"theme":
  "forest"` in `config/settings.json`; the installer copies `themes/*.json` to
  `~/.pi/agent/themes/`.
- **Consequences:**
  - Pi loads the theme from the user themes directory.
  - The theme is a plain JSON file, so it can be edited without touching code.

## ADR-022: Clipboard image paste attaches the image with a thumbnail preview

- **Status:** accepted
- **Context:** Pi's built-in clipboard paste writes the image to a temp file and
  inserts the path as text. The user wants `ctrl+v` to attach the image directly
  and show a tiny preview, like OpenCode.
- **Decision:** override `onPasteImage` on the harness editor. Read the clipboard
  image via `getNativeClipboard()`, convert BMP to PNG with Photon, store it as
  a pending image, insert a `[Image #N]` token, and render a 48-col half-block
  truecolor thumbnail above the editor via `ctx.ui.setWidget`. An `input` hook
  swaps tokens for image blocks on submit and clears the preview. An empty
  bracketed paste (`\x1b[200~\x1b[201~`, what Windows Terminal sends for Ctrl+V
  with an image on the clipboard) also triggers the paste. The editor clears
  its text on submit before the `input` hook runs, so pending images are not
  synced while submitting.
- **Consequences:**
  - Pasting attaches the image instead of a temp path.
  - The preview works in truecolor terminals without image protocols (Windows
    Terminal).
  - Photon is loaded via `createRequire(process.argv[1])` because extensions
    cannot resolve Pi's nested dependencies directly.

## ADR-023: Click a paste marker to expand it inline

- **Status:** accepted
- **Context:** Pi collapses large pastes into `[paste #N +X lines]` markers and
  only expands them on submit. The user wants to click a marker to see the
  actual content in the editor.
- **Decision:** override `handleMouse` on the harness `CustomEditor`. On a left
  click on a content row, let the base editor position the cursor, then expand
  the paste marker under the cursor via `src/paste-expand.ts`: replace the
  marker with its content, renumber the remaining pastes/markers, keep the
  cursor after the expanded content, and restore the paste registry after
  `setText` clears it. The pure expansion logic is unit-tested.
- **Consequences:**
  - Works in fullscreen TUI mode (the default), where mouse clicks are reported
    to components. Regular TUI mode has no mouse events.
  - `ctrl+z` restores the marker because `setText` pushes an undo snapshot.
  - Other markers stay valid and keep their content on submit.
  - Relies on private `Editor` fields (`pastes`, `pasteCounter`, `state`,
    `renderedVisibleLineCount`) through the instance; a Pi update could change
    them.

## ADR-024: Loop guard for active goals

- **Status:** accepted
- **Context:** Long goal runs can get stuck repeating the same investigation
  without progress. The ctrl+v image-paste session showed ~40 read-only steps
  before the user interrupted. A pure static detector is noisy; a pure LLM
  check is expensive.
- **Decision:** while a goal is active, reconstruct the last
  `windowSteps` (default 20) assistant steps from the session branch and score
  static signals (read-only ratio, repeated read targets, near-duplicate
  commands, duplicate results, consecutive text similarity, steps since
  progress). Above `staticThreshold` (default 0.5), or every `backstopRounds`
  (default 3) rounds, run a 400k thinking-off LLM review with
  `cacheRetention: "none"`. On `looping`/`stuck`, send a real user message
  (`pi.sendUserMessage`) with the nudge text, a brief summary of the window,
  and the looping topic; steer mid-round when the agent is running. Keep
  nudging with a `cooldownSteps` (default 10) cooldown and never pause the goal
  automatically. `needs_user` nudges the model to call `goal` with action
  `blocked`.
- **Consequences:**
  - Only runs for active goals.
  - Static layer is cheap and skips the LLM when there is clear progress.
  - A steer nudge changes the conversation prefix and invalidates the prompt
    cache from that point; acceptable only when a loop is detected.
  - "Keep nudging" means a stuck goal can run indefinitely; the user can still
    `/goal pause`.
  - Thresholds and weights are calibrated on one real transcript and may need
    tuning.

## ADR-025: `/btw` side questions use one-shot `complete()`, not a session fork

- **Status:** accepted
- **Context:** opencode's `/btw` calls `session.generate`, which sends the
  session's prompt, history and tool declarations in one LLM call with no tool
  loop and no history mutation. A real Pi fork (`ctx.fork` or a child `pi`
  process) would switch or persist a session and let the model run tools.
- **Decision:** implement `/btw` as a one-shot `ctx.modelRegistry.complete()`
  over the current session projection, with thinking off and the question
  appended as a user message. Pass `onPayload` with the StrixFold rewrite
  because `complete()` bypasses `before_provider_request`. Show the answer in a
  centered markdown overlay (TUI) or a `btw-answer` widget (RPC). Record no
  usage and write nothing to the session.
- **Consequences:**
  - The session and its prompt cache prefix are untouched; the same prompt and
    tools let StrixFold reuse the cached prefix.
  - A model that calls a tool returns no text; `/btw` shows a warning instead
    of running the tool.
  - Overlays have no layout height, so the view scrolls a manual window of the
    markdown body instead of using `ScrollView`.
  - Usage from `/btw` is not counted in `/metrics` or session totals.
  - `/btw` applies the same image eviction and grid preprocessing as the main
    loop so its prefix matches the cached prefix and stays under the 32-image
    limit.

## ADR-026: Streaming thinking-loop analyzer for active goals

- **Status:** accepted
- **Context:** ADR-024's step-based guard missed a real thinking doom loop in
  the AE2 session. The loop was an 83k-char thinking block with no tool calls,
  so `extractSteps` skipped it; the round-based backstop never fired because
  the agent ran one continuous turn (rounds stayed 0); and the static
  threshold of 0.5 was never reached during the loop. The LLM reviewer was
  never asked.
- **Decision:** add a non-LLM streaming analyzer that samples
  `thinking_delta` on `message_update`. Every `sampleEveryChars` (default 800,
  ~200 tokens) it scores the last `windowWords` (default 400) words: 4-gram and
  6-gram repeat rate plus moving-average type-token ratio, combined into a 0–1
  loop likelihood. When `sustainedSamples` (default 3) consecutive samples
  exceed `threshold` (default 0.5), send a steer nudge quoting the most
  repeated phrase, then wait `cooldownSamples` (default 20). Reset the buffer
  on `agent_start` and session events. Keep it goal-scoped, thinking-only, and
  separate from the step-based guard.
- **Consequences:**
  - Catches loops inside a single turn with no tool calls or rounds involved.
  - No LLM cost; per-delta work is one buffer append, analysis runs only every
    `sampleEveryChars`.
  - Thresholds are calibrated on one session and may need tuning.
  - Code-heavy or non-English thinking shifts word statistics.
  - The nudge is a steer message, so it changes the conversation prefix and
    invalidates the prompt cache from that point.

## ADR-027: `/skill:<name>` references inside `/goal`

- **Status:** accepted
- **Context:** Pi expands `/skill:<name>` only when the text starts with it
  (`agent-session.ts:_expandSkillCommand`). A goal objective that mentions
  `/skill:tdd` mid-sentence is not expanded, and skills with
  `disable-model-invocation: true` are not listed in the system prompt's
  `<available_skills>` block. Goal runs also lose skill content after
  compaction.
- **Decision:** parse `/skill:<name>` tokens from the objective, resolve them
  from user-level skill dirs (`<agentDir>/skills`, `~/.agents/skills`) and
  trusted project dirs (`<cwd>/.pi/skills`, `<cwd>/.agents/skills`), and embed
  each SKILL.md body (frontmatter stripped) as a `<skill name="..." location="...">`
  block. Inject the blocks once in the kickoff prompt (start) and once in the
  continuation prompt (resume), not in later auto-continuation rounds. After
  `session_compact` with an active goal, send one `goal-post-compact` message
  with the objective and skill blocks: `deliverAs: "steer"` when compaction
  happened mid-run (`ctx.signal` set), or a deferred `triggerTurn: true` when
  manual compaction ran while idle. Missing skills warn and the goal continues.
- **Consequences:**
  - The objective text stays verbatim, including the `/skill:<name>` token.
  - Skill files are re-read at each injection point, so edits are picked up on
    resume/compaction.
  - Project skills stay gated by `ctx.isProjectTrusted()`.
  - A resume after a start injects the skill blocks again by design; the
    post-compaction message also repeats the objective that the compaction
    summary already preserves.
  - The post-compaction turn changes the conversation prefix and invalidates
    the prompt cache from that point.

## ADR-028: Review-finding fixes

- **Status:** accepted
- **Context:** A code review produced confirmed findings across the pure modules
  and the Pi runtime. Regression tests live in `tests/review-findings.test.mjs`
  (unit), `tests/mock-review-findings.mjs` (fixed findings), and
  `tests/mock-open-findings.mjs` (open findings, run in Docker).
- **Decision:** fix the confirmed findings:
  - goal: require evidence to complete, default usage fields, singular round
    footer, persist on state changes only, goal tool pause aborts.
  - goal skills: top-level frontmatter name, escape skill block attributes.
  - loop guard: fix `--rm` classification, unicode jaccard, robust verdict
    parsing, strict threshold, payload rewrite, cooldown on failure, concurrent
    review guard.
  - thinking loop: `topRepeatedNgram` count, per-window sampling in one delta,
    `windowWords: 0`.
  - images: clamp zero dimensions, convert small GIFs, omit the error message
    from the fallback compaction, drop the persisted overflow hint.
  - metrics: decodeMs guard, `formatPercent`, `getBranch()` for reconstruct.
  - prompt history: filter internal loop-guard nudges.
  - searsearch: empty results message, prefer an existing CA candidate.
  - semaphore: allow `max: 0`.
  - submit intercept: exact `/settings` and `/harness-settings`.
  - ca: set `applied` only after success.
  - settings menu: add thinking-loop settings, refuse to overwrite invalid
    `settings.json`, skip nudges in history.
  - compaction: payload rewrite, goal objective in turn-prefix summary,
    truncate oversized previous summary.
  - subagents: reject `cwd` outside the project, ignore model
    `confirmProjectAgents: false`, cap output, add `timeoutMs`, kill the
    descendant process tree on abort.
  - config: clamp numeric settings, block prototype pollution.
  - question: pass the abort signal to dialogs.
  - btw: 120s timeout/abort.
  - installer: sanitize skill names, preserve existing settings.
- **Consequences:**
  - All unit tests and mock-harness scenarios pass.
  - Image-error recovery now relies on the `agent_before_settle` fallback rather
    than Pi's overflow detection, so the persisted error message stays clean.
  - Subagents have a configurable timeout (`harness.subagents.timeoutMs`,
    default 600000) and kill their descendant process tree on abort.

## ADR-029: `/agents` subagent panel

- **Status:** accepted
- **Context:** Subagents run as child Pi processes and their progress is only
  visible through the `task` tool result. The user wants to track subagents,
  see their status/stats, and inspect their work.
- **Decision:** keep subagents in `--mode json -p` (observe only, no steering).
  Add an in-memory registry (`subagent-registry.ts`) that `subagents.ts`
  updates on start/stream/finish, with a bounded history (last 20 finished).
  Add a `/agents` command (`subagent-panel.ts`) that opens a TUI overlay
  listing subagents (active by default, `ctrl+a` toggles history) with status,
  agent, task, turns, tokens, elapsed, and model. `enter` opens a compact
  activity view (tool calls, tool results, final text; thinking skipped), `x`
  aborts a running subagent, `esc` goes back/closes. A footer status shows
  `⠖ N agents` while subagents run, and a finished subagent posts
  `↳ Agent finished · task`. RPC mode uses a select/notify fallback.
- **Consequences:**
  - Subagent runs are observable without changing how they are spawned.
  - Steering is not available because print-mode children do not accept input.
  - Registry state is in-memory only; it is not persisted across sessions.

## ADR-030: Background jobs

- **Status:** accepted
- **Context:** The agent needs to run long shell commands without blocking the
  turn, and the user wants a `/jobs` panel and a footer count like `/agents`.
- **Decision:** add a `job` tool (start/list/output/abort) that runs shell
  commands in the background. `harness.jobs.maxConcurrency` (default 4) limits
  concurrent jobs; extras queue and the session is poked when a queued job
  starts. While a job runs, the session is woken every
  `healthCheckIntervalMs` (default 5 min) to check its health; jobs have a hard
  timeout of `hardTimeoutMs` (default 30 min) and output is capped at
  `maxOutputBytes` (default 256 KB). A finished job wakes the session with a
  `<background-result kind="shell" id="..." state="..." exit="...">` message.
  `/jobs` opens a bordered panel (active by default, `ctrl+a` toggles history)
  with status, command, elapsed, exit code, and output; `x` aborts a running
  job. The footer shows `⠖ N jobs`.
- **Consequences:**
  - Long commands do not block the agent turn.
  - Queued jobs do not get health-check wakes; they poke the session when they
    start.
  - Job state is in-memory only; it is not persisted across sessions.
  - The process-tree kill helper is shared with subagents.

## ADR-031: Review backlog as local tickets

- **Status:** accepted
- **Context:** A full review of the bundle produced ~70 actionable findings
  across 41 files plus 7 failing edge-case tests. Implementing them all in one
  pass is too large and risks half-done changes.
- **Decision:** record the findings as 35 tickets in the local markdown tracker
  at `.scratch/review-fixes/issues/`, numbered in dependency order with the
  prefactor tickets first (`01` sanitizer, `02` registry mutation, `03` config
  loading). Keep the 7 failing edge-case tests in ticket `35`. No source fixes
  were applied in this pass.
- **Consequences:**
  - Each ticket is a small vertical slice that can be picked up independently.
  - Dependent tickets declare their blockers in a `Blocked by:` line.
  - The four new `tests/edge-cases-*.test.mjs` files are kept; the 7 tests that
    expose bugs are marked `test.skip` with ticket references until their
    tickets land.

## ADR-032: Review fixes implemented

- **Status:** accepted
- **Context:** The 35 review tickets under `.scratch/review-fixes/issues/`
  needed implementation, testing, and closure.
- **Decision:** implement all 35 tickets. Extract pure logic into small modules
  (`terminal-text`, `config-core`, `subagent-paths`, `subagent-output`,
  `job-output`, `image-keys`, `image-dimensions`, `compaction-cut`,
  `compaction-fit`, `compaction-utils`, `metrics-calc`, `fork-core`,
  `question-core`, `prompt-core`, `settings-core`, `btw-core`) so each fix is
  unit-testable without the Pi runtime. Keep the Pi integration tests green.
- **Consequences:**
  - 376 unit tests pass, 0 skipped; all 8 mock Pi integration suites pass.
  - Pure modules are testable in plain Node; Pi-dependent wiring stays thin.
  - Subagent status is persisted in the usage `note` field (`agent|status`) so
    metrics reconstruct completed/failed counts after reload.

## ADR-033: Non-blocking subagents with health pokes

- **Status:** accepted
- **Context:** Subagents were killed after `harness.subagents.timeoutMs`
  (default 600000 ms = 10 min) because `task` ran the child synchronously and
  held the main agent turn for the whole run. Long subagent runs were therefore
  capped at 10 minutes and could not be observed or steered while running. The
  user wants subagents to behave like background jobs: no short timeout, a
  5-minute health poke on the main agent, and a finish notification.
- **Decision:** make `task` non-blocking, mirroring the `job` tool.
  - Config: replace `subagents.timeoutMs` with `subagents.healthCheckIntervalMs`
    (default 300000 = 5 min) and `subagents.hardTimeoutMs` (default 3600000 =
    60 min). An existing `timeoutMs` is mapped to `hardTimeoutMs` when
    `hardTimeoutMs` is absent. Both clamp to `1000..86400000`.
  - Tool: `task` gains `action: "start" | "list" | "output" | "abort"` and `id`.
    `start` validates synchronously (project agents, mode count, unknown agent,
    cwd containment, parallel limit) and returns ids immediately. The child
    runs in the background.
  - Messages: `<subagent-started>` when a queued subagent starts,
    `<subagent-health>` every `healthCheckIntervalMs` while running,
    `<subagent-result>` when a subagent finishes, and
    `<subagent-group-result>` when a parallel group or chain is fully done.
    Delivery uses the same `pi.sendMessage(..., { triggerTurn: true })` helper
    as jobs.
  - Registry: add `timed_out` to `SubagentStatus` and `runningAt` to
    `SubagentRecord` so elapsed excludes queue time.
  - Remove the unused `blocking` agent frontmatter field.
- **Consequences:**
  - Subagents are no longer killed at 10 minutes; the default hard timeout is
    60 minutes. Jobs keep their 30-minute default.
  - The main agent turn is no longer held by a subagent run.
  - Live progress is no longer streamed into the tool result (`onUpdate` is
    gone). Progress is visible in `/agents` and in the health pokes, which
    carry turns and token usage.
  - The tool-call abort signal no longer reaches the child. Abort is via the
    `abort` action or the `/agents` panel `x` key.
  - Chain steps start one at a time in the background; the chain reports the
    first step id immediately and the group result lists every step id.

## ADR-034: Judgement-call cleanup (ticket 37)

- **Status:** accepted
- **Context:** Three judgement calls from the review needed verification before
  changing anything: duplicated sampling, unused overflow-hint helpers, and the
  process-group assumption in `killProcessTree`.
- **Decision:**
  - Sampling: `model.samplingParams` is the single source of truth. Pi applies
    it in the agent loop and in `modelRegistry.complete()` via
    `resolveSamplingParams`. `rewriteStrixfoldPayload` now only rewrites the
    wire model id and removes `tool_choice`, leaving sampling untouched so
    per-request overrides work.
  - Overflow hint: removed `withOverflowHint` and `stripOverflowHint` and their
    test. The `agent_before_settle` fallback compaction replaced that path.
  - Process tree: `killProcessTree` takes `{ detached?: boolean }` (default
    true) and exposes a pure `killTargets` helper. Callers pass
    `{ detached: process.platform !== "win32" }` to match how they spawn.
- **Consequences:**
  - One sampling source; no duplicate enforcement in the payload hook.
  - No dead exports in `image-error.ts`.
  - The detached-group assumption is explicit and unit-tested; a non-detached
    caller cannot signal an unrelated process group.
  - 385 unit tests pass; mock core, review-findings, jobs, and btw suites
    confirm sampling, image-error fallback, and abort behavior.

## ADR-035: Raise the HTTP idle timeout for cold prefills

- **Status:** accepted
- **Context:** `UND_ERR_BODY_TIMEOUT` fired 14 times in sessions, each at
  303.6-306.7 s with 0 tokens. Pi's global undici dispatcher uses
  `httpIdleTimeoutMs` (default 300 s) as `bodyTimeout`, which is armed at
  response headers and only refreshed by body bytes. A mid-session tool-set
  change breaks StrixFold's exact-prefix cache, so the next request is a cold
  prefill of the whole context; at ~1-1.5k PP t/s a 450k-635k token prefill
  exceeds 300 s.
- **Decision:** set `httpIdleTimeoutMs: 1250000` (1250 s) in
  `config/settings.json` (and the installed `~/.pi/agent/settings.json`).
  At a conservative 800 PP t/s, a full 1M-token cold prefill is ~1250 s.
- **Consequences:**
  - Cold prefills up to a full 1M context complete instead of aborting at
    300 s. A truly hung connection still times out after ~21 min.
  - The SDK request timeout also becomes 1250 s, since it falls back to the
    same setting when `retry.provider.timeoutMs` is unset.
  - `/settings` shows the value as `1250 sec` (not one of the preset choices).
  - Keeping the tool set stable within a session is still the cheaper fix:
    it avoids the cold prefill entirely.

## ADR-036: Subagent wrap-up ping and no stale health pings

- **Status:** accepted
- **Context:** Subagents run as `pi --mode json -p` children with no steering
  channel. When a subagent hit the hard timeout, the main session received
  stale `<subagent-health state="running">` pings that had been queued as
  follow-ups while the main agent was busy. The main agent then woke up for a
  subagent that was already `timed_out`.
- **Decision:**
  - Raise `harness.subagents.hardTimeoutMs` to 3600000 (60 min) in
    `config-core.ts`, `config/settings.json`, and `~/.pi/agent/settings.json`.
  - Add a child-side inbox (`subagent-inbox.ts`): the parent passes
    `PI_HARNESS_SUBAGENT_INBOX` and writes a wrap-up message to the file when
    the warning timer fires. The child polls the file and calls
    `pi.sendUserMessage(message, { deliverAs: "steer" })`.
  - Warn at `max(10% of the timeout, 5 minutes)` before the hard timeout.
  - Skip health pings when the session is busy (`ctx.isIdle()` is false) or
    when the subagent is timed out or aborted. Clear the health timer when the
    timeout fires or an abort starts.
  - Add a settle fallback after SIGKILL so the promise always resolves and the
    record is marked `timed_out` even if the process never exits.
  - Apply the health-ping and settle fixes to `jobs.ts` as well.
- **Consequences:**
  - Subagents get a chance to wrap up and report before being killed.
  - No stale health pings are queued for a subagent that has already finished.
  - A hung process that survives SIGKILL no longer keeps the record `running`
    forever.
