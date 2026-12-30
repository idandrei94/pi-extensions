---
name: strixfold
description: StrixFold endpoint facts, wire model id, sampling, thinking, image limits, prompt cache, and subagent rules.
---
# StrixFold endpoint

- Provider id: `tirith` (OpenAI-compatible `openai-completions`).
- Base URL: `https://minastirith.danslab.home.net:12346/v1`.
- Wire model id: `ds41-flash`. Local catalog ids are `deepseek-v4.1-flash` (1M context) and `deepseek-v4.1-flash-400k` (400k context, subagents); the provider extension rewrites the wire model id.
- API key: not required. The server accepts requests without auth. `TIRITH_API_KEY` is supported for future use; when set it is sent as `Authorization: Bearer <key>`.
- Sampling: tool turns use `temperature: 0.6` and `top_k: 40`; the server supplies a fresh seed.
- Thinking: on at `high` for the main model and subagents; `implementer` runs with thinking off. Keep the thinking level stable during a session.
- Prompt cache: exact-prefix match at 2048-token boundaries. Keep the system prompt, tool set, and thinking effort stable; put changing text in the newest user message; trim history rarely and deeply.
- Images: at most 32 images per request across all messages (configurable via `harness.images.budget`). Do not load more than 10 images at once. Each image is resized to the DeepSeek V4.1 grid (14px patch, 3:1 downsample, 1024-token cap, 2 MiB target, JPEG q85). Older images are evicted in steps and stay dropped until compaction.
- Web search: use the `searsearch` tool only. It queries the self-hosted SearXNG instance and trusts the private CA.
- Subagents: use the `task` tool. At most 2 run in parallel; extra tasks queue. Subagents use the 400k model with thinking high, except `implementer` (thinking off). They run in the background with a 60-minute hard timeout; shortly before it (10% of the timeout or 5 minutes, whichever is longer) the child is steered with a wrap-up message.
- Goal mode: `/goal <objective>` starts a persistent goal; use the `goal` tool to mark it complete only after verifying the objective with evidence, or blocked when user input is needed.
