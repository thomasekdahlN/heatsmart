# Architecture patterns that worked

## Layout
```
app.ts            wiring only: init modules, register flow cards, device listeners, lifecycle
api.ts            thin HTTP handlers for settings UI → delegate to app methods
lib/types.ts      shared types, SETTINGS_KEYS, VALID_TRANSITIONS, defaults
lib/<Module>.ts   one class per concern; ctor(homey, [homeyApi], eventLog, getSettings)
lib/i18n.ts       runtime string table
settings/index.html  vanilla JS dashboard, no build step
```
Pass `getSettings: () => Settings` (a closure) into modules instead of copying settings, so edits apply live.

## homey-api (access to other apps' devices/zones)
```ts
import { HomeyAPI } from 'homey-api';
this.homeyApi = await (HomeyAPI as any).createAppAPI({ homey: this.homey }); // needs homey:manager:api
const devices = await this.homeyApi.devices.getDevices();     // Record<id, Device>
const zones   = await this.homeyApi.zones.getZones();
device.makeCapabilityInstance('alarm_contact', (value) => { ... }); // live listener
await device.setCapabilityValue({ capabilityId: 'onoff', value: true });
```
- `getDevices()` is expensive: **cache** (zone-name cache refreshed on `homey.setInterval` every 60 s), and reuse the list inside long-running tasks instead of re-fetching.
- Use `this.homey.setTimeout/setInterval` (not globals) so Homey clears them on uninit. Keep timer handles and clear them in `onUninit`.
- Classify devices by **capability priority**, in one function (`sensorType(device)`), and have listener registration mirror it. A door sensor with `alarm_contact` + `alarm_motion` must register only one listener — registering both caused phantom alarms (see pitfalls).
- Skip devices without `Array.isArray(device.capabilities)`.
- Typings for homey-api are poor → `as any` at the boundary, strict types inside your modules.

## State machines
- Explicit `Mode` union + `VALID_TRANSITIONS` table; reject invalid transitions with a localized message.
- Persist mode + changedAt in `homey.settings`; on boot **restore, don't re-run** transitions (restart-safe). Schedulers act only on edge transitions (check once a minute, compare previous/next).
- `force` flag for privileged callers (dashboard) vs. flow cards (guarded) — flows from smart locks etc. must not be able to disarm silently.
- Remember the pre-alarm mode (`previousArmedMode`) so stopping an alarm restores it.
- Timers (exit/entry delay) live in the state machine, testable with fake timers.

## Time & timezone
Homey Pro's Node runs in **UTC**. For schedule windows use `this.homey.clock.getTimezone()` + `Intl.DateTimeFormat(..., {timeZone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'})`; never `new Date().getHours()`.

## Logging / user feedback channels
- `this.log` → CLI/dev; EventLog (persisted in settings, 14-day retention, dashboard-visible); `homey.notifications.createNotification({excerpt})` → Timeline (text only); push via flow tokens + Pushover/Telegram.
- Dedup noisy sources with a `Map<key, lastTs>` + window (we used 15 min) before writing log/timeline.
- Timeline/notification calls are best-effort: `.catch(() => {})`.

## Platform capabilities you can't do from code (design around them)
See `pitfalls.md` → "Platform limits". Pattern: **expose triggers, global tokens and mode changes; let users build flows**.

## Global flow tokens
`await this.homey.flow.createToken(id, {type:'string'|'image'|…, title, value})` in `onInit`; update with `token.setValue()`. Good for bundled media URLs, current mode, etc.

## Images / snapshots
- `const img = await this.homey.images.createImage(); img.setStream(async (stream) => fs.createReadStream(p).pipe(stream));` — **`setPath()` does not exist** in SDK v3.
- Store snapshots under `/userdata`, cap count, clean up oldest, validate filenames with a strict regex before serving from `api.ts` (`/^[0-9]+-[0-9a-f]+\.jpg$/i`) to avoid path traversal.
- Camera snapshot URL resolution order: manual override setting → `homeyApi.images.getImages()` matched by `ownerUri` `homey:device:<id>` → legacy `device.images[0].url` → skip silently.

## api.ts + settings UI
- Declare endpoints in `.homeycompose/app.json` → `"api": { "getStatus": {"method":"GET","path":"/status"}, … }`; handler names must match.
- Handler: `module.exports = { async getStatus({ homey, query, body }) { return (homey.app as MyApp).getStatus(); } }`; define a narrow `AppRef` interface rather than `any`.
- UI: `<script src="/homey.js" data-origin="settings">`, call `Homey.ready()`, use `Homey.api('GET','/status')`, `Homey.__('key')` for i18n. Get the language from a backend endpoint (`homey.i18n.getLanguage()`) when you need it before locale files load.
- **No `window.confirm()/alert()`** — suppressed in Homey's WebView. Use a two-step button (first click changes label, second within 3 s confirms).
- Validate/clamp every settings payload server-side in `saveSettings`.

## Lifecycle
`onInit` order: homeyApi → eventLog → caches → modules → flow cards (try/catch each) → device listeners → schedulers → health check timer. `onUninit`: clear intervals/timeouts, stop engines (lights off, etc.).

## Health checks
Periodic check that armed sensors still report (`device.available`); emit a trigger + notification once per outage (dedup).
