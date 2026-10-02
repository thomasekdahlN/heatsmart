---
name: homey-advanced
description: Advanced Homey Apps SDK v3 (TypeScript, Homey Pro local) development — project setup, homey-api usage, flow-card design, testing with vitest, i18n, CI/release, and known platform pitfalls. Use when creating or modifying a Homey app, flow cards (.homeycompose), settings UI, api.ts, or when publishing to the Homey App Store.
---

# Advanced Homey app development (SDK v3, TypeScript)

Distilled from McCallister Guard (a ~55 kB `app.ts` security app with state machine, flow cards, camera snapshots, settings dashboard, 3 languages). Complements the generic `homey-app` skill (`npx skills add dvflw/homey-app-skill`) — that one covers SDK API surface; this one covers **workflow, architecture and traps**.

Details live in `references/`:
- `setup.md` — scaffold, deps, config files, CI, release, store checklist
- `architecture.md` — module layout, homey-api, listeners, timers, settings, api.ts, settings UI
- `flow-cards.md` — compose JSON rules, run-listeners, autocomplete, tokens, backwards compat
- `i18n.md` — the four i18n surfaces and the typed runtime `t()`
- `testing.md` — mockHomey, fake timers, what to cover
- `pitfalls.md` — platform limits and bugs we actually hit (read before debugging)

## Ground rules

1. **Never edit root `app.json`.** It is generated. Edit `.homeycompose/app.json` and `.homeycompose/flow/**`, then run `homey app build` / `homey app run` and commit the regenerated `app.json` (CI validates it).
2. **Verify gate before every commit:** `npx tsc --noEmit && npm run lint && npx vitest run`. Before release: `homey app validate --level publish` (CI uses `verified`).
3. **Logic goes in `lib/` modules that take `homey` (and `homeyApi`) via constructor** so they are unit-testable with `test/helpers/mockHomey.ts`. `app.ts` only wires modules, flow cards and listeners.
4. **Every user-visible string is localized** (compose JSON: `en` required + others; runtime strings: `lib/i18n.ts` `t()`; settings UI: `Homey.__()`). Unsupported languages fall back to `en`.
5. **Every async side effect in a listener is `.catch()`ed** and logged. One unhandled rejection in a capability listener must never kill the app.
6. **Wrap each flow-card registration in its own try/catch** so a single bad card id cannot stop `initListeners()` from running.
7. **Cards must tolerate missing args** (flows saved before an arg was added): `!args.zone || args.zone.id === state.zoneId`.
8. Use conventional commits (`feat(flow):`, `fix(camera):`, `docs:`, `chore(release):`). Bump with `homey app version` or the version workflow — it updates `.homeychangelog.json`.

## Workflow for a new feature

1. Sketch the state/transition in `lib/<Module>.ts` + type additions in `lib/types.ts`.
2. Write the vitest test first (fake timers for delays) → implement.
3. Add/modify flow card JSON in `.homeycompose/flow/...` (all languages, `titleFormatted` with every arg as `[[name]]`).
4. Register the run-listener in `app.ts` (try/catch, null-safe).
5. Add user-facing strings to `lib/i18n.ts` and `locales/*.json`.
6. `homey app run` against a real Homey Pro; read logs; then verify gate; commit.
7. Update README (flow examples) and `README.txt` (+ `README.<lang>.txt`) if user-visible.

## Quick commands

```bash
homey app run                         # live on your Homey (logs streamed)
homey app run --remote                # (if supported by CLI) run against remote Homey
homey app validate --level publish
homey app version patch|minor|major   # bumps + changelog prompt
homey app publish                     # draft upload; then promote in tools.developer.homey.app
npx tsc --noEmit && npx vitest run
```
