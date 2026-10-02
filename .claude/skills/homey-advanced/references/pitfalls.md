# Pitfalls & platform limits (each one cost real debugging time)

## Platform limits
| Want | Reality | Do instead |
|---|---|---|
| Play media on Chromecast etc. from app code | Other apps' flow cards aren't callable | Fire trigger / expose global media tokens; user wires the flow |
| Start a specific flow by id | No API for 3rd-party apps | Change mode / fire trigger; flow listens |
| Auto-create flows | `homey:manager:api` gives read-only flows | Document flow recipe in README |
| `image.setPath()` | Doesn't exist in SDK v3 | `image.setStream(cb)` and pipe a read stream |
| Push notification with image | `createNotification` is text-only | `snapshot` image token in a trigger + Pushover/Telegram flow |
| `window.confirm/alert` in settings | Suppressed in Homey WebView | Two-step confirm button |
| `HomeyAPI.images.getImage()` | Only `getImages()` (plural) exists; `device.images[]` are empty stubs | Match `ownerUri` from `getImages()`; allow manual URL override |
| Local time via `new Date().getHours()` | Homey Pro runs UTC | `homey.clock.getTimezone()` + `Intl.DateTimeFormat` |
| CSS `<style>` in `icon.svg` | Renderer ignores it → white square | Inline `fill`, no background rect |
| Verified Developer needed? | Only for `platforms:["cloud"]` | Local (Homey Pro) apps don't need it |

## Bugs we shipped & fixed
1. **Dual-capability sensor double-fire.** A device with both `alarm_contact` and `alarm_motion` got two listeners; the motion handler saw "entry delay active" and escalated instantly. → One classification function; register exactly one listener per device mirroring it. In "resident present" modes never let a second sensor bypass the entry delay.
2. **Flow cards break old flows.** New required arg → `args.zone.id` TypeError for existing flows. → Null-safe run-listeners (absent = wildcard).
3. **One failing registration killed everything after it** (including sensor listeners). → try/catch per card.
4. **`titleFormatted` validator failures:** missing `[[arg]]`, `[[token]]` used as arg, missing on trigger with args. Run `homey app validate --level publish` after each card edit.
5. **Generated `app.json` out of sync** with `.homeycompose` → CI fails. Rebuild and commit it.
6. **Mode flapping from smart-lock flows** (disarm at night when someone comes home) → redirect to the less-permissive mode within the schedule window; only `force` (dashboard/scheduler) can fully disarm.
7. **Log spam** (same sensor repeatedly) → dedup window per source key.
8. **Raw enum keys in user text** (`armed_perimeter`) → always map mode → localized label via `t()`.
9. **Destructive UI buttons silently doing nothing** (`confirm()` suppressed).
10. **Restart re-triggering transitions** → persist state, restore without side effects, schedulers edge-detect.

## Debug tips
- `homey app run` streams `this.log`/`this.error`; prefix logs with `[module]`; log `[warn]` for swallowed errors instead of silent catches where the failure matters.
- Inspect real device capabilities with the Homey MCP (`list_devices`) before assuming a capability exists.
- When a flow card "does nothing": check `registerRunListener` return (must be truthy), card id spelling vs file name, and that `trigger()` token names match the JSON exactly (missing/extra token → rejection).
- Use `/tmp`-free tests: all state through the mock's `_store`.
