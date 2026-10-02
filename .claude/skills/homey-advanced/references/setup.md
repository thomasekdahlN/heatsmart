# Setup: new Homey app from scratch

## Prereqs
```bash
npm i -g homey          # Athom CLI
homey login
homey app create        # choose: SDK 3, TypeScript, Homey Pro (local). id = com.<you>.<app>
```
Node 22 in CI; Homey Pro runtime is Node 16+ → keep `@tsconfig/node16`, `es2021` target.

## Dependencies
```bash
npm i -D typescript @tsconfig/node16 "@types/homey@npm:homey-apps-sdk-v3-types" @types/node \
  eslint@^7 eslint-config-athom @typescript-eslint/parser @typescript-eslint/eslint-plugin vitest
npm i homey-api        # only if you must read/control other apps' devices & zones
```
- `eslint-config-athom` requires **ESLint 7** — do not upgrade to 8/9.
- `husky` was installed in the reference project but no hooks were defined; skip unless you add a `pre-commit` running the verify gate.

## Files to copy (from `homey-dev-kit/templates/`)
| File | Purpose |
|---|---|
| `tsconfig.json` | strict, node16, outDir `.homeybuild/`, excludes `test` |
| `vitest.config.ts` | `test/**/*.test.ts`, node env |
| `.eslintrc.json` | athom/homey-app + TS overrides (relaxes `camelcase`, `no-explicit-any`, import rules for TS) |
| `.gitignore` | `env.json`, `node_modules`, `.homeybuild` |
| `test/helpers/mockHomey.ts` | settings + i18n + timer mock |
| `lib/i18n.ts` | typed runtime i18n (`t(homey, key, vars)`) |
| `.github/workflows/*.yml` | validate (lint+test+homey validate), version, publish |
| `scripts/build-app-images.sh` | macOS `sips` → 250×175 / 500×350 / 1000×700 app images from one source image |
| `skills-lock.json` | pins `dvflw/homey-app-skill` |

package.json scripts:
```json
"build": "tsc", "lint": "eslint --ext .js,.ts --ignore-path .gitignore .",
"test": "vitest run", "test:watch": "vitest"
```

## `.homeycompose/app.json` minimum (store-ready)
`id`, `version`, `compatibility: ">=12.4.0"`, `sdk: 3`, `runtime: "nodejs"`, `platforms: ["local"]`, `name`/`description` (en + others), `category`, `brandColor`, `images.{small,large,xlarge}`, `author`, `permissions` (only what you use, e.g. `homey:manager:api`), `api` (endpoints for settings UI), optional `contributing.donate`.

Document in README *why* each permission is needed — reviewers ask.

## Store assets
- `assets/icon.svg`: **no `<style>` blocks, no background `<rect>`, inline `fill` attributes only, strip Illustrator attrs** — Homey's renderer ignores CSS and supplies the brandColor circle itself.
- App images exactly 10:7: 250×175, 500×350, 1000×700 (driver images are different: 75/500/1000 square). Use `scripts/build-app-images.sh`.
- `README.txt`: plain text only — no markdown, no URLs, 1–2 paragraphs, no feature bullet lists. Translations: `README.no.txt`, `README.nl.txt`, …
- `.homeychangelog.json`: `{ "1.2.3": { "en": "…", "no": "…" } }`.

## CI/CD (GitHub Actions)
- `homey-app-validate.yml`: on push/PR → Node 22, `npm ci`, lint, test; then `athombv/github-action-homey-app-validate` at `level: verified`.
- `homey-app-version.yml`: manual dispatch (patch/minor/major + changelog) → bumps, commits, tags, creates GitHub release.
- `homey-app-publish.yml`: manual dispatch → `athombv/github-action-homey-app-publish`.
- Secret needed: `HOMEY_PAT` (personal access token from https://tools.developer.homey.app/me).

## Release
1. verify gate green, tested on a real Homey Pro
2. `homey app validate --level publish`
3. version bump (workflow or CLI) → publish → in the developer tools: Test release first, then submit for certification.
4. Verified Developer subscription is only needed for `"platforms": ["cloud"]`.

## Pre-submission checklist
- [ ] icon.svg + 3 app images · brandColor · name/description en · category · author
- [ ] README.txt compliant · changelog entry
- [ ] `validate --level publish` passes · tests green · tried on real hardware
- [ ] Generated `app.json` is committed and in sync with `.homeycompose`

## Optional: Claude Code integration
- `.claude/skills/homey-advanced/` (this skill) + `npx skills add dvflw/homey-app-skill`.
- `.claude/settings.local.json`: `{"permissions":{"allow":["Bash(npx homey *)"]}}`.
- Homey MCP server (list_devices, list_zones, flows) is handy for inspecting a live Homey while developing.
