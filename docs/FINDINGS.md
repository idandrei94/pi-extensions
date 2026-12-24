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
