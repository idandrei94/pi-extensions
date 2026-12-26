# 15: Loop guard config clamping

**What to build:** All loopGuard/thinkingLoop numeric fields are clamped to safe ranges.

**Blocked by:** 03 (Config loading safety)

**Status:** ready-for-agent

## Findings

- thinking-loop-core.ts:142 - sampleEveryChars 0 spins forever.
- config.ts - loopGuard not clamped; backstopRounds 0 -> NaN.

## Acceptance criteria

- [ ] Zero/negative sampleEveryChars, sustainedSamples, cooldownSteps, backstopRounds are clamped.
- [ ] No infinite loop or NaN.
