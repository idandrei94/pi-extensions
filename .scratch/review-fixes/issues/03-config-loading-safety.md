# 03: Config loading safety

**What to build:** loadConfig never mutates DEFAULT_CONFIG, validates section shapes, clamps env overrides with the same bounds as settings, and derives model ids from the configured provider id.

**Blocked by:** None (can start immediately)

**Status:** done

## Findings

- config.ts:204,207,219,238,251 - shallow merge mutates DEFAULT_CONFIG; env overrides and API key leak into module state.
- config.ts:257-277 - env overrides bypass clamps.
- config.ts:203-204 - no shape validation; subagents: null crashes extension load.
- config.ts:85 - default API key falls back to literal N/A.
- provider.ts:30-62 + config.ts:99,132 - hardcoded provider id in model strings.

## Acceptance criteria

- [ ] Reloading without env vars restores defaults.
- [ ] Bad section shapes fall back to defaults instead of throwing.
- [ ] Env overrides respect the same min/max as settings.
- [ ] Missing API key surfaces a clear error, not Bearer N/A.

## Comments

- The default `apiKey` was reverted to the `N/A` sentinel: Pi refuses to register the provider when the key resolves to undefined, and StrixFold accepts `Bearer N/A`. `TIRITH_API_KEY` / `PI_HARNESS_API_KEY` env vars still override it when set. Verified live: provider registers and requests work with no key.
