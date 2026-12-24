# pi-extensions

Our extension collection for **Pi** (`D:\projects\ai\omp\pi`).

Goal: run Pi the normal way, keep Pi source untouched, and add the features we
need as our own extensions.

## Status

Planning only. No extensions are implemented yet.

## Decisions already made

- **Extension-only.** Do not change Pi source code. Install Pi normally and
  maintain our own extensions/config/skills.
- **Project trust: `never` by default.** Project `.pi` resources do not load
  unless explicitly trusted with `/trust` or `--approve`.
- **First milestone:** StrixFold provider + `searsearch`.
- **Repo:** `D:\projects\ai\omp\pi-extensions`.

## Repo layout

```text
pi-extensions/
  README.md
  AGENTS.md
  docs/
    PLAN.md          module plan, phases, testing, risks
    FINDINGS.md      facts from Pi/StrixFold/previous work
    DECISIONS.md     decisions and consequences
    GOAL_PROMPT.md   detailed /goal prompt template
  .gitignore
```

## What we are building

| Module | Purpose |
| --- | --- |
| `strixfold-provider` | StrixFold provider config, wire model id `ds41-flash`, optional API key, DeepSeek compat, image preprocessing. |
| `searsearch` | SearXNG custom tool; curl first on Windows, fetch fallback. |
| `subagents` | `task` tool, agent definitions, max 2 parallel queue, `implementer` thinking off/blocking. |
| `goal` | Long-running goal loop: `/goal`, continuation, budget, stall detection, footer status. |
| `metrics` | Session tokens, cache hit %, subagents, context usage in footer/status. |
| `image-budget` | Image count tracking, configurable limit, cache-aware eviction. |
| `compaction` | High-quality handoff/soft compaction via Pi's compaction hook. |
| `fork-rewind` | Quick fork/rewind from user messages and agent turns using Pi's fork/tree APIs. |
| `skills` | Migrate the workspace `.opencode` skills into Pi user-level skills. |
| `trust-config` | `defaultProjectTrust: "never"` and user-level-only agents/skills. |

## Next step

Read [`docs/PLAN.md`](docs/PLAN.md) and start Phase 0: provider + searsearch.
