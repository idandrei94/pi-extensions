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
