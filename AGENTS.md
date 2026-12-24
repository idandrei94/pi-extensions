# AGENTS.md — working in pi-extensions

This repo holds our extensions for Pi. It is not a Pi fork.

## Ground rules

- Do not modify Pi source code. Build extensions, config snippets, and skills
  only. If a hook is missing, stop and ask before considering a source patch.
- Do not commit or push to git without explicit user approval.
- Do not put real API keys or credentials in this repo. Use environment
  variables (`TIRITH_API_KEY`, etc.).
- Keep project trust at `never` by default. Do not enable project `.pi`
  resources without explicit user approval.
- Subagent extensions must load user-level agents only by default. Project
  agents require explicit opt-in and trust.
- Use plain, direct language. Separate hard facts from assumptions.
- When a task is done, state what changed, what was verified, and what remains.

## Workflow

1. Read `docs/PLAN.md`, `docs/FINDINGS.md`, and `docs/DECISIONS.md`.
2. Analyze the relevant Pi extension API and examples.
3. Propose the change; wait for confirmation when it is not explicitly asked.
4. Implement the smallest extension that meets the requirement.
5. Validate with tests and a live Pi run.
6. Ask before committing or pushing.

## Where things live

| Path | What it is |
| --- | --- |
| `docs/PLAN.md` | Module plan, phases, testing, risks. |
| `docs/FINDINGS.md` | Facts from Pi, StrixFold, and previous work. |
| `docs/DECISIONS.md` | Decisions and consequences. |
| `docs/GOAL_PROMPT.md` | Detailed `/goal` prompt template. |

## Pi locations

- Pi checkout: `D:\projects\ai\omp\pi`
- Pi agent dir: `~/.pi/agent/`
- Global extensions: `~/.pi/agent/extensions/`
- Global skills: `~/.pi/agent/skills/`
- Global settings: `~/.pi/agent/settings.json`
- Global models: `~/.pi/agent/models.json`
- Project resources: `.pi/` (blocked by default with `defaultProjectTrust:
  "never"`)

## Validation

- Unit tests for extension logic (Vitest or Node test runner).
- Live StrixFold run: provider, model id, sampling, thinking, searsearch.
- Mock OpenAI server for image eviction and request payload checks.
- RPC/print-mode tests for goal, subagents, metrics, compaction, fork/rewind.

## Security notes

- Pi extensions run with full OS permissions. Only install extensions from
  this repo or other trusted sources.
- Project trust is not a sandbox. It only gates project resource loading.
- Standalone `AGENTS.md`/`CLAUDE.md` load regardless of project trust in Pi.
- Keep the system prompt, tool set, and thinking effort stable during a
  session; changing them breaks StrixFold's prompt cache.
