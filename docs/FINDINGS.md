# Findings

Facts collected from the Pi repo, StrixFold docs, and the previous omp work.
Assumptions and unknowns are marked.

## Pi extension system

Facts from `pi/packages/coding-agent/docs/extensions.md`:

- Extensions are TypeScript modules loaded from `~/.pi/agent/extensions/*.ts`
  or `*.js`, subdirectories with `index.ts`/`index.js`, or packages with a
  `pi.extensions` manifest. Project-local `.pi/extensions` loads only after
  project trust.
- Extensions can:
  - register tools (`pi.registerTool` / `defineTool`);
  - register commands (`pi.registerCommand`);
  - register shortcuts and flags;
  - subscribe to lifecycle events (`pi.on`);
  - register providers (`pi.registerProvider`);
  - register MCP servers;
  - send messages (`pi.sendMessage`, `pi.sendUserMessage`);
  - persist state (`pi.appendEntry`);
  - set footer status/widgets (`ctx.ui.setStatus`, `ctx.ui.setWidget`,
    `ctx.ui.setFooter`);
  - fork/rewind (`ctx.fork`, `ctx.navigateTree`);
  - trigger compaction (`ctx.compact`).
- Relevant hooks:
  - `project_trust`
  - `before_agent_start`
  - `agent_start`, `agent_end`, `agent_before_settle`, `agent_settled`
  - `message_start`, `message_update`, `message_end`
  - `tool_call`, `tool_result`, `tool_execution_*`
  - `context`, `context_with_system`
  - `before_provider_headers`, `before_provider_request`,
    `after_provider_response`
  - `session_before_compact`, `session_compact`, `session_compact_failed`
  - `session_before_fork`, `session_before_tree`, `session_tree`
- `context` fires before each LLM call and lets an extension modify messages
  non-destructively. `context_with_system` runs after `context` and owns the
  full transcript including system messages.
- `before_provider_request` fires after the provider payload is built; returning
  a new payload replaces it for the request. This is the hook for wire model id
  rewriting and missing compat fields.
- `session_before_compact` can return a custom compaction summary.
- `ctx.fork(entryId, { position: "before" | "at" })` and
  `ctx.navigateTree(targetId, options)` exist for fork/rewind.
- `ctx.getContextUsage()` returns context usage.
- `ctx.modelRegistry` exposes provider/model/auth resolution and
  `streamSimple`/`complete`.

## Pi project trust

Facts from `pi/packages/coding-agent/docs/security.md` and
`pi/packages/coding-agent/src/core/project-trust.ts`,
`trust-manager.ts`, `settings-schema.ts`:

- `defaultProjectTrust` is a global setting with values `"ask"` (default),
  `"always"`, `"never"`.
- Resolution order:
  1. CLI `--approve` / `--no-approve` override.
  2. If no trust-requiring project resources exist, trust defaults true.
  3. Extensions can handle `project_trust`; first yes/no wins.
  4. Saved decision in `~/.pi/agent/trust.json` (closest parent).
  5. `defaultProjectTrust`: `always` trusts, `never` rejects, `ask` prompts in
     interactive mode; non-interactive `ask`/`never` skip protected resources.
- Trust-requiring resources:
  - `.pi/settings.json`
  - `.pi/mcp.json`
  - `.pi/extensions`
  - `.pi/skills`
  - `.pi/prompts`
  - `.pi/themes`
  - `.pi/SYSTEM.md`
  - `.pi/APPEND_SYSTEM.md`
  - `.agents/skills` in cwd or ancestors
- A bare `.pi` directory does not require trust.
- Context files such as `AGENTS.md` and `CLAUDE.md` load regardless of trust.
- Trust is not a sandbox; tools still run with OS permissions.
- Pi config dir is `.pi` (`CONFIG_DIR_NAME = pkg.piConfig?.configDir || ".pi"`).
- **Gap:** `.pi/agents` is not in the trust-requiring list. Pi's trust would not
  block project agents by itself. Our subagent extension must default to
  user-level agents only.

## Pi provider/model configuration

Facts from `pi/packages/coding-agent/docs/models.md`,
`models-configuration.md`, `custom-provider.md`, and
`pi/packages/ai/src/api/openai-completions.ts`:

- `models.json` supports:
  - `baseUrl`, `api`, `apiKey` (literal, `$ENV`, `${ENV}`, or `!command`),
    `headers`, `authHeader`, `compat`, `models`, `modelOverrides`.
  - Model fields: `id`, `name`, `reasoning`, `input`, `contextWindow`,
    `maxTokens`, `cost`, `thinkingLevelMap`, `samplingParams`,
    `samplingParamsByThinkingLevel`, `compat`.
- `compat` for `openai-completions` includes:
  - `supportsReasoningEffort`
  - `maxTokensField`
  - `requiresReasoningContentOnAssistantMessages`
  - `thinkingFormat` (`openai`, `openrouter`, `deepseek`, `ant-ling`,
    `together`, `baseten`, `zai`, `qwen`, `chat-template`,
    `qwen-chat-template`, `string-thinking`)
  - `supportsUsageInStreaming`
  - `supportsFinishReason`
  - `requiresThinkingAsText`
  - `sessionAffinityFormat`, `promptCacheKeyMode`,
    `supportsLongCacheRetention`, etc.
- Pi's `openai-completions` code already handles `reasoning_content`,
  DeepSeek-style thinking, and cached token usage. It has a `deepseek` provider
  and DeepSeek model catalog.
- `pi.registerProvider(name, config)` supports `baseUrl`, `apiKey`, `api`,
  `headers`, `authHeader`, `models`, `refreshModels`, `oauth`, `streamSimple`,
  or a complete pi-ai `Provider`.
- **Unknown to verify:** whether Pi's DeepSeek compat covers all StrixFold V4.1
  fields (`reasoning_effort: none`, `top_k`, DSML healing, reasoning replay
  requirements). If not, rewrite payload in `before_provider_request`.
- **Unknown to verify:** how Pi behaves when `apiKey` is `$TIRITH_API_KEY` and
  the variable is unset. If it rejects the model, use a custom provider auth or
  no-auth sentinel.

## Pi subagents

Facts from `pi/packages/coding-agent/examples/extensions/subagent`:

- The example spawns a separate `pi` process per subagent.
- Modes: single, parallel (`tasks`), chain (`chain`).
- Default limits: max 8 tasks, 4 concurrent.
- Agents are loaded from `~/.pi/agent/agents/` by default; project agents
  `.pi/agents/*.md` load only with `agentScope: "both"` or `"project"`.
- Interactive confirmation is required for project-local agents unless the
  session trust context reports trusted.
- The example reports usage (turns, tokens, cost, context) per subagent.
- We can adapt it to max 2 concurrent with a semaphore queue, 400k model,
  thinking high, and `implementer` thinking off/blocking.

## Pi compaction

Facts from `pi/packages/coding-agent/docs/extensions.md` and
`compaction.md`:

- `session_before_compact` receives `preparation`, `branchEntries`,
  `customInstructions`, `reason`, `willRetry`, `signal`.
- It can cancel (`{ cancel: true }`) or return a custom compaction
  (`summary`, `firstKeptEntryId`, `tokensBefore`, optional `usage`).
- `session_compact` and `session_compact_failed` report outcomes.
- Pi's built-in compaction is a single prompt; custom compaction is the hook
  for handoff/soft methods.

## Pi fork/rewind

Facts from `pi/packages/coding-agent/docs/extensions.md`:

- `ctx.fork(entryId, options)` supports `position: "before" | "at"`.
  `"before"` requires a user message; `"at"` accepts any entry.
- `ctx.navigateTree(targetId, options)` moves the leaf; supports `summarize`
  and `customInstructions`.
- `session_before_fork` and `session_before_tree` hooks exist.
- Pi already has `/tree` and fork support; only convenience commands/UI may be
  needed.

## Pi images

Facts:

- `context` hook can modify messages before each LLM call.
- `context_with_system` can modify the full transcript including system
  messages.
- `before_provider_request` can rewrite provider payloads.
- Pi depends on `@silvia-odwyer/photon-node` and has an image resize worker.
- **Unknown:** exact image block shape in `context` messages and the best
  resize API available to extensions. Verify before implementing image
  preprocessing.

## Pi status/metrics

Facts from `pi/packages/coding-agent/docs/extensions.md`:

- `ctx.ui.setStatus(key, text)` sets footer status.
- `ctx.ui.setFooter(...)` can replace the footer entirely.
- `ctx.getContextUsage()` returns context usage.
- `message_end` events carry assistant usage.
- Pi's built-in footer already shows some usage; our metrics module can add
  cache hit %, subagents, and goal status.

## Pi skills and prompts

Facts:

- Pi supports skills and prompt templates as resources.
- Project `.pi/skills` and `.pi/prompts` are trust-gated.
- User-level skills live under `~/.pi/agent/skills/`.
- The workspace local `.opencode/skills` contains skills nested under
  `engineering/` and `productivity/`. They need flattening/adaptation for Pi.
  Do not list or document individual skills here; the harness exposes them.
- Pi expands `/skill:<name>` only when the text starts with it
  (`agent-session.ts:_expandSkillCommand`). A `/skill:<name>` token in the
  middle of a goal objective is not expanded by Pi.
- Skills with `disable-model-invocation: true` are filtered out of the
  system prompt's `<available_skills>` block (`skills.ts:formatSkillsForPrompt`),
  so they can only be reached by reading the filesystem or by explicit
  injection.
- Pi loads user skills from `<agentDir>/skills` and `~/.agents/skills`, and
  project skills from `<cwd>/.pi/skills` and `<cwd>/.agents/skills` (trust-gated).
- Goal skill injection resolves those dirs directly, not the system prompt,
  so `disable-model-invocation` skills still work when referenced.

## StrixFold facts (from previous work)

- Endpoint: `https://minastirith.danslab.home.net:12346/v1`.
- Wire model: `ds41-flash`.
- Context window: `1046510` (`/health`); deployment `CONTEXT 1048527`.
- `MAX_IMAGES=32`; `MAX_IMAGE_TOKENS=65536`.
- DeepSeek V4.1 image rule: 14px patch, 3:1 merge, 1024-token cap,
  544x544 floor, 2 MiB target, JPEG q85.
- Tool turns sample with `temperature 0.6`, `top_k 40`.
- Thinking off via `reasoning_effort: none` or
  `chat_template_kwargs.enable_thinking: false`.
- Prompt cache: exact-prefix match at 2048-token boundaries, LRU (8 GiB RAM,
  256 GiB disk). Keep system prompt, tools, and thinking effort stable.
- `STREAMS=4`, `PARALLEL=4`: main + at most 2 parallel subagents = 3 streams.
- SearXNG: `https://searxng.danslab.home.net`; JSON format enabled.
- Windows TLS: Node/Bun fetch needs the mkcert root CA via
  `NODE_EXTRA_CA_CERTS`; curl needs `--ssl-no-revoke` on Windows.

## Reusable previous work

- `searsearch.js` logic (curl first, fetch fallback, formatting) can be ported
  to a Pi custom tool.
- `strixfold-model-id.js` logic can be ported to Pi's
  `before_provider_request`.
- `strixfold-images.js` logic (DeepSeek grid resize + content cache) can be
  ported to Pi's `context` hook, using an extension-available image library.
- Previous host tests (goal, subagents, searsearch, metrics, image eviction,
  compaction, fork/rewind) can be adapted to Pi's RPC/print modes.

## Gaps to verify in Phase 0

1. Pi optional API key behavior when `TIRITH_API_KEY` is unset.
2. Pi DeepSeek compat coverage for StrixFold V4.1 (reasoning replay, DSML
   healing, `reasoning_effort: none`, `top_k`).
3. Image block shape in Pi's `context` hook and available resize library.
4. Whether Pi has any built-in web search tool (we found none in the tool
   list; confirm with `pi --help`/tool list).
5. Exact extension install method (symlink vs copy vs settings paths).

## Implementation findings (Pi 1.11.0, live StrixFold)

Facts verified while implementing and testing `extensions/pi-harness`:

- **Extension loading:** `pi.getSettings()` throws `Extension runtime not
  initialized. Action methods cannot be called during extension loading.` in
  the factory. The extension reads `~/.pi/agent/settings.json` directly at load
  and `/reload` re-reads it. `pi.registerProvider()` is queued during load and
  works with `pi --list-models`.
- **Provider config:** `pi.registerProvider("tirith", ...)` with
  `api: "openai-completions"`, `thinkingFormat: "deepseek"`,
  `supportsReasoningEffort: true`, `maxTokensField: "max_tokens"`,
  `requiresReasoningContentOnAssistantMessages: true`,
  `requiresNonNullAssistantContent: true`, `supportsDeveloperRole: false`,
  `samplingParams: { temperature: 0.6, top_k: 40 }` works live. Pi sends
  `thinking: { type: "enabled" }` + `reasoning_effort: "high"` for thinking on
  and `thinking: { type: "disabled" }` for thinking off. Pi replays
  `reasoning_content` from thinking blocks on subsequent requests.
- **API key:** not required today; StrixFold accepts requests without auth.
  The `apiKey` field is kept for future use. It defaults to the sentinel `N/A`
  so Pi registers the provider and sends `Bearer N/A` (accepted by the server).
  When `TIRITH_API_KEY` (or `PI_HARNESS_API_KEY`) is set, the env override
  replaces the sentinel and Pi sends `Authorization: Bearer <key>`. Verified:
  with `TIRITH_API_KEY` unset the provider registers and live requests work;
  with it set the header carries the key.
- **CA trust:** Node 24 exposes `tls.setDefaultCACertificates()` and
  `tls.getCACertificates("default")`. Calling `setDefaultCACertificates([...default,
  mkcertRootCA])` at extension load makes Pi's provider requests and Node HTTPS
  trust the private CA without `NODE_EXTRA_CA_CERTS`. SearXNG also works via
  curl `--ssl-no-revoke --cacert` and a Node HTTPS fallback with `ca`.
- **Pi RPC:** RPC mode has no `ready` frame; `get_state` confirms startup.
  `get_state` does not expose tools or the system prompt; mock-server payload
  inspection was used to verify them. `navigateTree` in RPC mode returns only
  `{ cancelled }` (no `editorText`), so `/rewind` extracts the user text from the
  entry and calls `ctx.ui.setEditorText()`. Fork via `ctx.fork()` did not emit a
  `session_start` frame to the RPC client in our test; the `withSession` notify
  confirmed completion and `get_state` showed the new session id.
- **Pi compaction:** `prepareCompaction()` returns `undefined` when there is
  nothing to summarize (e.g. a fresh session whose only message is the poisoned
  image prompt). Overflow recovery only runs if `isContextOverflow()` matches
  the assistant error message. The extension does not append an overflow hint
  to the StrixFold image-limit error; it evicts the latest image message in
  `message_end` and, if Pi cannot prepare a cut point, appends a `compaction`
  draft in `agent_before_settle` with `continue: true`.
- **StrixFold image-limit error:** the server returns HTTP 400 with
  `image input: the request carries N images (its earlier turns' included), more
  than the 32 this server takes in one request (--vision-max-images)`. Live
  testing confirmed that after compaction excludes the trigger message, the
  retry succeeds and the model sees only the checkpoint summary.
- **Image preprocessing:** Pi's `resizeImage` is exported from
  `@earendil-works/pi-coding-agent` and uses Photon. With
  `images.autoResize: false`, the extension resizes at the provider boundary
  using the DeepSeek V4.1 grid rule (14px patch, 3:1 downsample, 1024-token cap,
  2 MiB target, JPEG q85) and caches by content hash. A 1600x1600 PNG became
  1302x1302 PNG in the mock test.
- **Image eviction:** Pi's `context` hook receives a deep copy of messages.
  Eviction keys are `<messageKey>#<blockIndex>#<sha256>`; evicted keys stay
  dropped across requests and clear on `session_compact`/`session_tree`.
  33 images -> 25 sent; a text-only follow-up still sends 25. The analytics
  panel and `/metrics` report the effective (post-eviction) count, not the raw
  branch count.
- **Subagents:** child `pi --mode json -p --no-session` processes load the same
  extension. Setting `PI_HARNESS_SUBAGENT_DEPTH`/`PI_HARNESS_DISABLE_SUBAGENTS`
  prevents the child from registering `task`. A shared FIFO semaphore enforces
  max concurrency; mock testing observed max 2 active children for 3 parallel
  tasks. `--model tirith/deepseek-v4.1-flash-400k --thinking off` produced
  `thinking: { type: "disabled" }`, `temperature: 0.6`, `top_k: 40` for
  `implementer`, with zero reasoning tokens live.
- **Goal:** `pi.sendMessage({ customType, content, display: false }, { triggerTurn: true })`
  starts a hidden kickoff/continuation turn. `agent_settled` is the right
  continuation trigger; a short delay avoids racing user input. Stall detection
  pauses after `maxStalls` consecutive rounds without tool activity. Goal state
  persists via `pi.appendEntry("goal-state", { goal })` and is reconstructed from
  the branch.
- **Metrics:** StrixFold's final stream chunk carries a `tensorfold` object
  (`tokens_per_second`, `seconds`, `prefill_seconds`, `time_to_first_token`),
  visible through `provider_stream_event`. PP speed uses uncached input /
  prefill seconds; TG speed uses `tokens_per_second` (or output / decode time).
  Overall PP/TG average only turns that have timing data, so historical turns
  loaded by `reconstruct()` without telemetry do not inflate the averages.
- **Per-workspace history:** Pi's default session dir is
  `~/.pi/agent/sessions/--<encoded-cwd>--/`; verified with a persisted RPC
  session.
- **Skills:** Pi's skills prompt tells the model to read `SKILL.md` with the
  `read` tool. The installer adapts OpenCode "Skill tool" references to that
  flow.
- **System prompt:** `<agent-dir>/SYSTEM.md` replaces Pi's default preamble,
  tools/rules, and docs sections. A `before_agent_start` handler adds a
  `<harness>` section with dynamic question/image/subagent/cache/goal notes.
  `<agent-dir>/AGENTS.md` is loaded as global context; workspace `AGENTS.md`
  loads regardless of project trust.
- **Project trust:** `defaultProjectTrust: "never"` blocked a malicious project
  `.pi/extensions` command/tool and project `.pi/settings.json` model override
  in both live and mock tests.

## Paste markers and mouse clicks (Pi 1.11.0)

Facts verified while adding click-to-expand for paste markers:

- Pi's `Editor` (`packages/tui/src/components/editor.ts`) collapses large pastes
  (> 10 lines or > 1000 chars) into a marker like `[paste #1 +20 lines]` or
  `[paste #1 1234 chars]` and stores the content in a private `pastes` map
  (`Map<number, string>`). `getExpandedText()` expands all markers; `submitValue()`
  expands them on submit.
- The marker regex is `/\[paste #(\d+)( (\+\d+ lines|\d+ chars))?\]/g`. Markers
  are merged into atomic grapheme segments only for ids present in `pastes`.
- `Editor.handleMouse` handles left `click` events: it maps the clicked visual
  row/column to a logical line and grapheme index and sets the cursor. Because
  markers are atomic segments, clicking anywhere on a marker snaps the cursor to
  the marker start. Verified with the real `Editor`: a click on
  `[paste #1 +12 lines]` set the cursor to column 0.
- Mouse events reach components only in fullscreen (alt-screen) TUI mode.
  `TuiMainScreen` (regular mode) has no mouse handling; `tuiMode` defaults to
  `"fullscreen"` in `settings-defaults.ts`. In fullscreen, `TuiAltScreen`
  synthesizes a `click` on press+release without movement and dispatches it to
  the component layout.
- `Editor.setText()` pushes an undo snapshot and clears `pastes`/`pasteCounter`.
  The harness editor restores the remaining pastes after calling `setText`, so
  `ctrl+z` restores the pre-expansion marker and registry.

## Loop guard (Pi 1.11.0)

Facts from the Pi session `2026-12-24T20-36-35-421Z_01a2a9c5-...jsonl` and the
Pi extension API:

- The ctrl+v image-paste loop (messages 618–700) was 40 read-only `bash` steps
  alternating Pi and OpenCode source, with 0 edits/tests and the user
  interrupting at 701. The thumbnail loop (765–775) was 5 read-only steps and
  the user interrupted at 776. The progressing segment (708–764) had 15 bash,
  10 edit, and 4 question calls.
- Running `computeStaticSignals` on the real transcript (window 20) gives:
  loop 1 `suspicion 0.55`, loop 2 `0.50`, progress `0.25`, progress 2 `0.26`.
  Threshold 0.5 separates them.
- `pi.sendUserMessage(content, { deliverAs: "steer" })` sends a real user
  message and, while streaming, delivers it after the current assistant turn's
  tool calls, before the next LLM call. When idle, `pi.sendUserMessage(content)`
  triggers a turn.
- `ctx.modelRegistry.complete(model, context, options)` accepts `maxTokens`,
  `signal`, `cacheRetention`, and `sessionId`. With the harness provider's
  `thinkingFormat: "deepseek"` and `model.thinkingLevelMap.off` undefined,
  omitting `reasoningEffort` sends `thinking: { type: "disabled" }`
  (`packages/ai/src/api/openai-completions.ts:851`), i.e. thinking off.
- `ctx.modelRegistry.find(provider, modelId)` resolves the 400k reviewer model.

## `/btw` side questions (Pi 1.11.0)

Facts verified while adding `/btw`:

- opencode's `/btw` (`opencode/packages/tui/src/feature-plugins/prompt/btw.tsx`)
  is not a session fork. It calls `session.generate`, which sends the session's
  system prompt, history and tool declarations plus the question in one LLM
  call, runs no tool loop, and does not mutate history.
- Pi has no built-in `/btw`. `pi.registerCommand("btw", ...)` is free.
- `ctx.modelRegistry.complete(model, context, options)` accepts a `Context`
  with `systemPrompt`, `messages` and `tools`. `normalizeContext()` folds the
  prompt and tools into a leading system message
  (`packages/ai/src/utils/transcript.ts`).
- Pi's agent only prepends the system prompt when the transcript does not
  already start with one (`packages/agent/src/agent.ts:86`). After compaction
  the projection starts with a system message carrying the prompt and tool
  declarations, so `/btw` mirrors that and passes no extra prompt or tools.
- `ctx.sessionManager.buildSessionProjection().messages` +
  `convertToLlm()` gives the LLM-shaped history. `ctx.getSystemPrompt()` gives
  the current chained prompt. `pi.getAllTools()` filtered by
  `pi.getActiveTools()` gives the active tool declarations.
- **`complete()` bypasses `before_provider_request`.** That hook is wired as
  `onPayload` on the Agent's stream function in `sdk.ts`, not on the model
  runtime. Direct `complete()` calls send the catalog model id unless the
  caller passes `onPayload` in the options. `/btw` passes
  `rewriteStrixfoldPayload`; loop-guard's `complete()` does not, so its review
  requests send `deepseek-v4.1-flash-400k` as the model id.
- `ctx.ui.custom()` overlays render the component's `render(width)` directly
  and slice to `maxHeight`; they do not give the component a layout height, so
  `ScrollView` cannot be used inside an overlay. `/btw` renders a manual window
  of the markdown body.
- In RPC mode `ctx.ui.custom()` returns `undefined`; `/btw` falls back to a
  `btw-answer` widget above the editor.
- **`complete()` also bypasses the agent loop's `context` hook.** That hook is
  wired as `transformContext` on the Agent in `sdk.ts`, so direct `complete()`
  calls never run image eviction or grid preprocessing. `/btw` builds from
  `buildSessionProjection().messages` and must apply the same image transform
  explicitly. Clone the projection first: it holds references to the session's
  stored messages (`sessionEntryToContextMessages` returns `entry.message`
  directly). Without the transform `/btw` sent 35 raw images and got a 400 from
  StrixFold's 32-image limit.
- Mock test confirmed `/btw` sends the same system prompt and tool declarations
  as the main session, `model: "ds41-flash"`, `temperature: 0.6`, `top_k: 40`,
  `thinking: { type: "disabled" }`, the question as the last user message, and
  no session entries added.

## Thinking-loop guard (Pi 1.11.0)

Facts from the AE2 session
`~/.pi/agent/sessions/--D--projects-ai-ae2--/2026-12-25T13-19-10-462Z_01a2ad5a-fa7d-71d0-8603-e9fce7118005.jsonl`
and the Pi extension API:

- The step-based loop guard missed a thinking doom loop. The session had 130
  assistant steps with tool calls, goal `rounds` stayed 0 the whole time, and
  the goal was paused by the user at 387,855 tokens.
- Only 2 LLM reviews ran (steps 24 and 34) and no nudge was ever sent. Static
  suspicion during the loop window was 0.257; the session max was 0.526, never
  during the loop.
- The actual loop was an 83,483-char / 16,057-word thinking block in one
  assistant message (jsonl line 404), with 4-gram repeat rate 0.979 and usage
  all zeros (the message was aborted). `extractSteps` skipped it entirely
  because it had no tool calls, so the step-based signals never saw it.
- The round-based backstop never fired: `advanceGoalRound` only runs in the
  continuation timer after `agent_settled`, and the agent ran one continuous
  turn until the user stopped it.
- `\brm\s` in `WRITE_RE` matches `docker run --rm`, so read-only docker
  inspection commands were classified as `write` = progress, resetting
  `stepsSinceProgress`.
- Cooldown swallowed the second peak: reviews fired at steps 24 and 34,
  suspicion crossed 0.5 again at steps 35–36, but `cooldownSteps: 10` blocked a
  review until step 44, by which time suspicion had dropped to ~0.47.
- Streaming thinking is available to extensions: `message_update` carries
  `assistantMessageEvent`, and the OpenAI-compatible adapter emits
  `thinking_delta` (`packages/ai/src/api/openai-completions.ts:530`), forwarded
  at `packages/coding-agent/src/core/agent-session.ts:1447-1453`.
  `metrics.ts:465` already listens to this event.
- `pi.sendUserMessage(content, { deliverAs: "steer" })` works while the agent
  is streaming (`packages/coding-agent/src/core/extensions/types.ts:1824`).
- Measured on the session's step-based thinking (30,265 words, 400-word
  samples at stride 100): 4-gram repeat rate separates the loop window
  (0.32–0.44) from the baseline (mostly < 0.15). MATTR-50 is weak (loop
  0.55–0.61 vs baseline 0.60–0.70). Sentence duplicate rate and new-word rate
  were useless (0 and ~0).
- Replaying the real 83k-char block through `appendThinking` fires at char
  3,600 (~4% in) with `loopLikelihood 0.94` and top phrase `"let me check the"`
  (11x).
- With `threshold 0.5` and `sustainedSamples 3`, the session produces two
  firing runs: samples 242–247 (steps 96–97) and 296–301 (steps 124–128). Both
  were genuine dithering passages. Cooldown 20 samples still allows the second
  to fire (gap 49 samples).

## Review findings and fixes

A code review plus unit and Pi mock-harness regression tests confirmed and
fixed these findings:

- `goal-state`: `completeGoal` requires evidence; `goalTokenCost` defaults
  missing fields; `goalFooterText` uses singular "1 round".
- `goal-skills-core`: frontmatter `name:` matches top-level only; skill block
  attributes are escaped.
- `loop-guard-core`: `--rm` is not classified as a write; jaccard is
  unicode-aware; verdict parsing extracts the first balanced JSON object and
  parses string confidence; the static threshold is strict `>`.
- `thinking-loop-core`: `topRepeatedNgram` returns count 0 with no repeats;
  `appendThinking` samples per `sampleEveryChars` in one delta and handles
  `windowWords: 0`.
- `image-grid`: zero/negative dimensions clamp to 1px instead of throwing.
- `image-paste-core`: a detached registry keeps removed images recoverable
  after undo.
- `metrics-calc`: `decodeMs` is 0 when `ttft >= wall`; `formatPercent` drops
  `.0`.
- `prompt-history`: internal loop-guard nudges are filtered.
- `searsearch-core`: empty results return "No results found."; `resolveCaPath`
  prefers an existing candidate.
- `semaphore`: allows `max: 0`.
- `submit-intercept`: exact `/settings` and `/harness-settings` only.
- `ca`: `applied` is set only after success.
- `settings-menu`: thinking-loop settings added; invalid `settings.json` is not
  overwritten; nudges are skipped in live history.
- `loop-guard`: passes `onPayload`; cooldown only after a verdict;
  `checkRoundEnd` guards `reviewInFlight`.
- `compaction`: passes `onPayload`; passes `goalObjective` to the turn-prefix
  summary; truncates oversized `previousSummary`.
- `subagents`: rejects `cwd` outside the project; ignores model
  `confirmProjectAgents: false`; caps output; adds `timeoutMs`; kills the
  descendant process tree on abort.
- `config`: clamps numeric settings; blocks prototype pollution.
- `goal`: rejects `complete` without evidence; tracks the post-compact timer;
  goal tool pause aborts.
- `metrics`: `reconstruct` uses `getBranch()`.
- `question`: passes the abort signal to dialogs.
- `btw`: 120s timeout/abort.
- `installer`: sanitizes skill names; preserves existing settings.
- `images`: small GIFs are converted; the image-error fallback omits the error
  message and no longer persists the fake overflow hint.

## Subagent panel

- Subagents are spawned as `--mode json -p` child processes; the parent parses
  `message_end` lines. Print mode consumes stdin for the prompt and then closes
  it, so there is no stdin steering channel. Steering is done through a
  file-based inbox instead: the parent passes `PI_HARNESS_SUBAGENT_INBOX`, the
  child's `subagent-inbox.ts` polls the file every 500 ms, and calls
  `pi.sendUserMessage(text, { deliverAs: "steer" })`.
- `pi.sendUserMessage(..., { deliverAs: "steer" })` works while the child is
  streaming and queues the message into the active run (`agent-session.ts`).
  The extension action wrapper catches rejections and emits an extension error.
- The `/agents` panel reads an in-memory registry updated by `subagents.ts`;
  the RPC fallback uses `ctx.ui.select` + `ctx.ui.notify`.
- `task` is non-blocking: it validates synchronously, registers the record, and
  returns ids immediately. The child runs in the background and the session is
  poked with `<subagent-started>`, `<subagent-health>` (every 5 minutes),
  `<subagent-result>`, and `<subagent-group-result>` messages.
- Subagent elapsed time is measured from `runningAt` (when the semaphore slot is
  acquired), not `startedAt`, so queue time is excluded.
- `pi.sendMessage(..., { triggerTurn: true })` works from a timer callback after
  the tool returned, as long as the `ctx` captured in `execute` is kept.
- Health pings are queued as `followUp` messages when the session is streaming
  (`agent-session.ts` `sendCustomMessage`). They can be delivered after the
  subagent already finished or timed out, so the main agent sees stale
  `<subagent-health state="running">` messages. Skipping the ping when
  `ctx.isIdle()` is false avoids the queue entirely.
- The wrap-up ping fires `max(10% of the hard timeout, 5 minutes)` before the
  timeout (`subagent-timeout.ts`). With the 60-minute default that is 6 minutes
  left, at 54 minutes.

## Background jobs

- `job` runs shell commands via `spawn(command, { shell: true, detached: ... })`
  and captures bounded stdout/stderr.
- A finished job wakes the session with a `<background-result>` custom message
  (`pi.sendMessage(..., { triggerTurn: true })`); a queued job pokes the session
  with `<background-started>` when it starts.
- Running jobs wake the session every 5 minutes with `<background-health>`; the
  hard timeout is 30 minutes.
- `/jobs` uses the same bordered overlay pattern as `/agents`; RPC mode uses a
  select/notify fallback.

## Installing and reloading

- The host Pi loads the extension from `~/.pi/agent/extensions/pi-harness`, a
  copy made by `scripts/install.mjs` (`npm run install-harness`). Editing files
  in `extensions/pi-harness` does not change what the host renders until the
  installer runs again.
- `diff -rq extensions/pi-harness ~/.pi/agent/extensions/pi-harness` shows
  whether the host copy is stale.
- The installer also copies `agents/`, `themes/`, and `skills/`, and merges
  `config/settings.json`. `SYSTEM.md` and `AGENTS.md` are kept unless `--force`
  is passed.
- Overlay panels (`/jobs`, `/agents`, `/btw`) frame their content with
  `frameLines`. `{ padding: 1 }` adds one blank row above and below and one
  space column on each side; callers render content at `width - 4` and pad each
  line with `truncateToWidth(line, innerWidth, "...", true)` so the right
  border lines up.

## Review backlog (2026-12-26)

A full two-axis review of the bundle (all 20 commits since `4131577`) was run
with code-review subagents and test-only subagents. Code review covered all 41
source files and produced ~16 high, ~55 medium, and the rest low/smell
findings. Test-only subagents wrote four edge-case test files
(`tests/edge-cases-*.test.mjs`, 61 tests) and 7 of those tests fail against the
current code; they are marked `test.skip` with a ticket reference so the suite
stays green.

The findings are tracked as 35 tickets under
`.scratch/review-fixes/issues/` (local markdown tracker). Prefactor tickets
`01` (shared terminal text sanitizer), `02` (registry records mutate in place),
and `03` (config loading safety) gate the dependent tickets. Ticket `35` covers
the 7 failing edge-case tests.

Baseline test state at the time of the review: 217 unit tests pass. With the
new edge-case files: 278 tests, 271 pass, 7 skipped.

## Review fixes (2026-12-26)

All 37 tickets under `.scratch/review-fixes/issues/` are implemented and closed.
Unit tests: 385 pass, 0 fail, 0 skipped. Pi integration tests all pass:
`mock-core`, `mock-advanced`, `mock-goal-skills`, `mock-review-findings`,
`mock-agents`, `mock-jobs`, `mock-btw`, `settings-menu`. Live StrixFold tests
all pass: `live-smoke`, `live-image-error`, `live-implementer`,
`live-compaction`, `live-goal-skills`, `live-btw`.

### Gotchas & key learnings

- Pi's `UndoStack.push` deep-clones snapshots (`structuredClone`), so the paste
  undo snapshot keeps its own copy of the paste map. The review's "undo restores
  the cleared map" finding was a false positive.
- Pi's `navigateTree` returns `editorText` for user messages; use it and only
  set the editor when it is empty, otherwise rewind clobbers a draft.
- `pi.events.on` returns an unsubscribe function; store it and call it on
  `session_shutdown` to avoid duplicate handlers after reload.
- `pi.appendUsage` persists only `kind/provider/model/usage/note` (no status).
  Subagent completion status is encoded in `note` as `agent|status` so metrics
  can reconstruct completed/failed counts after reload.
- Pi applies `model.samplingParams` in both the agent loop and
  `modelRegistry.complete()` via `resolveSamplingParams`, so sampling belongs
  on the registered models only. The payload rewrite must not overwrite it, or
  per-request overrides are lost.
- `killProcessTree` signals `-pid` only for a detached child that leads its own
  process group. Non-detached callers must pass `{ detached: false }` so the
  parent's process group is never targeted.
- The `withOverflowHint`/`stripOverflowHint` helpers were dead code: the
  `agent_before_settle` fallback compaction replaced the overflow-hint path.
- Prompt caching is prefix-based. Evicting the oldest images rewrites the prefix
  once; keeping the evicted set stable afterwards keeps the prefix stable.
- `Math.max(0, NaN)` is NaN, so guard numeric fields with `Number.isFinite`
  before clamping.
- Node strip-only TypeScript does not support parameter properties
  (`constructor(private x: number)`); use explicit fields.
- Windows file symlinks need privileges; directory junctions work for tests.
- `--cacert` / Node `ca:` replace the default root store. Append the private CA
  to `tls.rootCertificates` and try curl without `--cacert` first so public-CA
  endpoints still work.

## Image-error compaction fixes

- The `agent_before_settle` fallback commits entries via `_commitBoundaryDrafts`,
  which emits `entry_appended` only. It never emits `session_compact`, so the
  pending image-error flag was never cleared and the fallback ran twice (two
  compaction entries and two `context_edit` entries). Clear the flag when the
  fallback returns its entries.
- `firstKeptAfterError` fell back to the trigger entry when the error assistant
  entry was the last entry. `buildContextEntries` then kept the trigger message
  (with its images replaced by eviction placeholders), so the retry request
  still contained the error-triggering prompt text. The fallback now uses the
  error assistant entry id, which the following `context_edit` deletes, leaving
  an empty kept range.

## Cold-prefill body timeout (`UND_ERR_BODY_TIMEOUT`)

- `UND_ERR_BODY_TIMEOUT` is undici's `BodyTimeoutError`. Pi sets `bodyTimeout`
  and `headersTimeout` on the global dispatcher to `httpIdleTimeoutMs`
  (default `300000` ms) in `packages/coding-agent/src/core/http-dispatcher.ts`.
- The body timer is armed when response headers arrive and refreshed only when
  body bytes arrive. StrixFold sends the SSE headers immediately, then nothing
  while it prefills, so a prefill longer than the timeout destroys the socket.
- It surfaces as `terminated: Body Timeout Error (UND_ERR_BODY_TIMEOUT)`:
  undici errors the body with `TypeError('terminated', { cause })` and Pi's
  `withCauseDetail` appends the deepest cause and its code.
- The OpenAI SDK timeout does not apply to streaming bodies (its timer is
  cleared once headers arrive), so undici's `bodyTimeout` is the only body
  deadline. `retry.provider.timeoutMs` only moves the SDK timeout.
- Trigger seen in sessions: a mid-session tool-set change (session resumed
  after the harness added a tool) breaks StrixFold's exact-prefix cache, so the
  next request is a full cold prefill of ~450k-635k tokens. At ~1-1.5k PP t/s
  that exceeds 300 s.
- Session evidence: 14 occurrences, all 303.6-306.7 s with 0 tokens. Each
  session's first failure follows a `system` message with `toolsAdded`; the
  rest are auto-retries (`terminated`/`timeout` match the retryable pattern)
  and goal continuations.
- Fix: `httpIdleTimeoutMs: 1250000` (1250 s) in `config/settings.json`. At a
  conservative 800 PP t/s, a full 1M-token cold prefill is ~1250 s.
