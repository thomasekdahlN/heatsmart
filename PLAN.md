# HeatSmart: specification and implementation (as built)

Status: **v0.7.18, 2026-10-11.** This document describes what is actually implemented in `heatsmart.ekdahl.no/`, not what was once planned. Ideas that were built and later removed are listed in section 14.

- App id `no.ekdahl.heatsmart`, Homey Pro (local platform), Apps SDK v3, TypeScript, permissions `homey:manager:api` and `homey:manager:geolocation` (reading the Homey's location is refused without the latter: before 0.7.4 the app believed the Homey had no location, so neither the MET fallback nor the sun forecast could run).
- English primary, Norwegian (Homey code `no`) and Dutch (`nl`) as the other languages. Every string has all three (`Lang = 'en' | 'no' | 'nl'`; `normalizeLang` maps nb/nn to `no` and nl, nl-NL, nl-BE to `nl`; anything else is English). Language-dependent formatting is in `lib/i18n.ts`: `formatNumber`/`usesDecimalComma` (Norwegian and Dutch write 21,5), `hourLetter` (h, t, u), `localeOf` (en-GB, nb-NO, nl-NL); the CSV files of Norwegian and Dutch use semicolons. The store text is `README.txt`, `README.no.txt` and `README.nl.txt`; the guide is also copied into `README.nl.md` by `npm run docs`. Dutch was added in 0.7.18.
- Source: <https://github.com/thomasekdahlN/heatsmart> (`main`). Installed on the owner's Homey Pro (2023) with `homey app install`; not yet published in the Homey App Store (see section 1c).
- Tests: 285 unit tests (including a translation check: every settings, runtime and help text, flow card and driver text must exist in English, Norwegian and Dutch (and a Dutch text must keep the {placeholders} of the English one) and Norwegian) (`npm run verify` = `tsc` + `eslint` + `vitest`); validates at `homey app validate --level publish`. Store images are generated placeholders.

## 1. Purpose and principles

HeatSmart lowers the electricity bill in a Norwegian home in two ways: fewer kWh (setpoints follow who is home, weather, open windows, price) and lower peak kW (the monthly capacity tariff, "kapasitetsledd").

- **Director, not thermostat.** HeatSmart only sets the **target temperature** on existing thermostats, physical and virtual. The thermostat (or its own floor-sensor logic) stays in charge of the heating itself. HeatSmart never switches valves or relays.
- **Always explainable.** Every room has an ordered list of reasons; the most decisive one is the headline. Warnings are shown only in the "Why this temperature?" details.
- **Active by default.** HeatSmart controls every room that is added and enabled, as soon as the app is installed. There is no dry-run mode.
- **Manual wins for a limited time.** A change made by hand is respected for a configurable number of hours, then HeatSmart takes over again.
- **Fail safe.** Writes are rounded to the device step, rate-limited and use hysteresis; unreachable thermostats are backed off; a disabled or removed room gets its original setpoint back.

## 1b. Name and graphics

- The app is called **HeatSmart**; it was called Heatmind before (that app's versions ran up to 0.11; HeatSmart is a new app and starts at 0.5). Everything carries the new name: app name and texts, the **app id `no.ekdahl.heatsmart`**, the capability ids (`heatsmart_*`), the folder `heatsmart.ekdahl.no/` and the GitHub repository. To Homey this is a **new app**: devices (house and room), flows and the app's settings of the old `no.ekdahl.heatmind` do not follow. The settings (config, runtime, capacity peaks, savings, log, climate history) and the learned room models were copied over once through the app settings (`learningImport` hands the learning file to the new app at its first start). The old app's devices are still recognised as Heatmind's own (by driver id and `heatmind_*` capabilities) so they are never mistaken for thermostats while the old app is installed.
- Graphics are drawn in `design/*.svg` (a thermostat dial around a house with a flame and a signal dot, on a night-to-ember gradient; the word mark has *Smart* in amber) and turned into PNG by `node scripts/graphics.mjs` (Google Chrome draws, ImageMagick scales): app images 1000×700 / 500×350 / 250×175, device images 1000 / 500 / 75 square. The icons (`assets/icon.svg`, `drivers/*/assets/icon.svg`) are white glyphs on the brand colour `#F2704B`: a house with a flame for the app and the house device, a dial with a flame for rooms.
- **Store rules for devices** (the first certification asked for this): every driver has **its own icon**, different from the app icon (app: house outline with a heart; house device: a filled house with a chimney, windows and a door; room device: a thermostat dial with a thermometer), and its own **device image on a transparent background** that shows the device itself, not the app artwork: a house for the house device and a room (window with sun, radiator, a thermostat on the wall) for the room device, drawn in `design/driver-house.svg` and `design/driver-room.svg`; `scripts/graphics.mjs` renders them with a transparent background. No text on the device images.
- **Timers**: every timer in the app goes through the Homey-managed ones (`this.homey.setTimeout` and friends, passed in as `Timers`), including the event log's delayed save.

- **Homey's legacy settings stylesheet** (`/css/homey.css`, added to every settings page) upper-cases every `label`, strips text fields to a single line and recolours buttons. Its escape hatch is the class `hy-nostyle`: the page gives it to every label, input, select, button and fieldset (once at start, after each render and through a mutation observer), so the page's own styles apply (this also makes the selected mode buttons and the text fields show as designed). Drop-downs in a field are at most 340 px wide and never wider than the screen.

## 1c. Store listing and publishing

- **The first version is 0.5.0.** HeatSmart is a new app to Homey, so the version numbering starts again; `.homeychangelog.json` has a single entry for 0.5.0 ("First version ...").
- **What the listing stresses** (the unique points, written for people who have never seen another name for the app): warm *at* the hour in the table because every room is learned; every decision shown as a sum and logged; a capacity-tariff guard with a fixed fair order that includes the hot water tank, which is never off longer than allowed and stays on as long as it was off; visits on a pattern (custody weeks); spot-price heat storage; open-window detection with or without a sensor; follows Homey (devices added and removed); stays out of the way (only sets the wanted temperature, manual wins, rooms can be taken out). The same points open `README.md` and `README.no.md` ("What makes it different").
- **Where the texts live, and the two kinds of README:** the **store text** is `README.txt`, `README.no.txt` and `README.nl.txt`: by App Store guideline 1.3 (and the reviewer's comment on the first submission, that it was too long and technical and listed features) it is **plain text in two short paragraphs** that say what the app is for, with no list of features, no technical detail, no headers, no Markdown and no URL or domain name; `test/storeReadme.test.ts` checks this. Everything else, the long "what makes it different", the user guide and the technical notes, is in **`README.md`, `README.no.md` and `README.nl.md`** (for GitHub and developers; the guide in them is generated from `lib/help.ts` by `npm run docs`), in the Help tab and in `docs/STORE.md`. `.homeyignore` keeps the Markdown READMEs, `docs/`, `design/`, `scripts/`, `test/` and the tool configuration out of the published app (the CLI reads `.homeychangelog.json` from the project folder, so it is not affected). One-sentence `description` and `tags` are in `.homeycompose/app.json`; the listing and review notes (why `homey:manager:api`, what is sent to which service, safety behaviour, test notes) are in `docs/STORE.md`. A Homey Community topic with the long description can be linked from the manifest (`community`) when there is one.
- **Checks before publishing:** `npm run verify`, then `homey app validate --level publish` (passes; the only warning is that `homey:manager:api` gets a closer review). `homey app review` runs an AI review against the store guidelines and needs `OPENAI_API_KEY` in the environment (it sends the app's source to OpenAI); it has not been run yet.
- **Publishing:** `homey app publish` is interactive: the owner confirms having read the store guidelines, then the version and changelog questions; the upload becomes a draft build in Homey Developer Tools, and the owner decides there when to submit it for review. It has not been published yet.

## 2. Architecture

```
app.ts, api.ts                      wiring, settings-page endpoints
lib/Director.ts                     ties it together: a round every minute + on events, user actions, status, saving
lib/director/rooms.ts               RoomManager: evaluates each room, mode/manual/arrival asks, writes (SetpointWriter), what room devices show, loads for the guard
lib/director/presence.ts            PresenceTracker: persons and house state from user, device or manual source
lib/director/heaters.ts             HeaterController: hot water tanks as guard loads, switch off/on, restore at stop
lib/director/reconcile.ts           DeviceReconciler: follows Homey (removed/added devices and sensors), new rooms, empty rooms
lib/director/discovery.ts           pick-lists for the settings page
lib/director/exports.ts             CSV tables (history, sun, log)
lib/director/{snapshots,timeout,sensors}.ts   shared types (room/house snapshots, events), timers + withTimeout, stuck-motion check
lib/engine/pipeline.ts              pure decision pipeline (room context -> target + reasons)
lib/engine/{climate,thermal,setpoints,window,drop}.ts   curve math, room model use, Home temperature calendars (day of week → calendar), debounce, drop detector
lib/presence/{PresenceModel,schedule}.ts      person/house state, odd/even-week schedules
lib/capacity/{HourAccumulator,peaks,shedPlanner,CapacityGuard}.ts   power limit guard
lib/price/PriceService.ts           spot prices (hvakosterstrommen.no) or fixed price
lib/climate/{ClimateService,met}.ts outdoor sensor + MET forecast
lib/learning/{model,analyze,LearningService}.ts   room model, hourly fit, samples
lib/savings.ts                      savings ledger and estimate
lib/SetpointWriter.ts                writes target temperatures, restore on release
lib/adapters/thermostat.ts          thermostat families, heating-type suggestion, contact-name suggestion, HeatSmart's own devices
lib/gateway/{DeviceGateway,HomeyApiGateway}.ts   the only door to other devices (homey-api)
lib/{config,types,messages,uiMessages,i18n,Reasons,EventLog,time}.ts
drivers/room, drivers/house         room device (tile) and house device
settings/index.html, app.js          settings page, vanilla JS, no build step (the script is linted with the rest)
```

- Logic sits in classes that take a `DeviceGateway`, so the whole app runs against a fake gateway in tests.
- The Director starts quickly (returns when the device list is loaded) and runs the first evaluation in the background, so the settings page is reachable at once. Writes to all rooms run in parallel; a thermostat that fails to answer is not retried for 5 minutes.
- All times use the **Homey time zone** (`homey.clock.getTimezone()`, falling back to UTC); the settings page receives the time zone from the app and formats every time with it. Times on other days show the date (`dd.mm HH:mm`).
- Persisted state: `config`, `runtime` (person timers, overrides, original setpoints), `log`, `climate`, `capacity`, `prices`, `savings` in `homey.settings`; learning samples in `/userdata/learning.json`, written through a temporary file that replaces the old one in one step, with the previous version kept as `learning.json.bak` (a file that cannot be read falls back to the backup; `lib/learning/fileStorage.ts`). Learned data of a room that has left the settings is dropped after a month without samples.
- **The evaluation round does not stop for one failing part**: the device list, the user list, the outdoor temperature and the prices are separate steps that may fail (the device list also has a 30 s limit), and the rooms are evaluated with what is known. A round that has not finished after 5 minutes is given up on and a new one starts. The weather, price and sun services have 25 s each, a write to a device 15 s (`HomeyApiGateway`, which also refuses to write anything but `target_temperature` and `onoff`), so one slow part cannot hold up the rest. When the power guard changes what it has lowered, the round that follows is a **quick round**: it skips reading Homey's users, the weather, the sun and the prices and goes straight to the rooms, the hot water tank and the writes. After a start the power guard waits (at most 2 minutes) for the first evaluation, so it does not release shed rooms it cannot see yet. The loops start even if the tidy-up at start-up fails.
- **When the app stops** (an update, a restart, removal) a hot water tank HeatSmart switched off is switched on again (5 s limit); thermostats keep the setpoint they have. A room removed in the settings takes effect first and is handed back its thermostat afterwards, so a running round cannot write to it again.
- Outside services: one `User-Agent` (`USER_AGENT` in `lib/climate/met.ts`: name and the GitHub address) for MET, Open-Meteo and the price service; positions are sent with two decimals; answers are limited to 2 MB and at most three https redirects are followed. Prices are stored with their price zone, so a change of zone fetches again. The outdoor temperature from the forecast is read for the present hour from the hourly series, not taken from the first entry.
- **Hand-back.** A thermostat that is no longer controlled (switched off in its room, taken out of it, its room switched off or removed, or gone from Homey) gets its original setpoint back (`RoomManager.releaseLeaving`), except one that moved to another room HeatSmart controls. The app cannot tell an uninstall from a restart, so rooms should be removed before uninstalling (the Help says so).
- HeatSmart's own room and house devices are never listed or used as inputs (they look like thermostats but are HeatSmart's output).

## 2b. Diagrams

### How the parts fit together

```mermaid
flowchart LR
  subgraph Homey["Homey Pro"]
    TH["Thermostats\n(physical and virtual)"]
    SE["Sensors: window/door,\nmotion, temperature"]
    PR["People: Homey users,\nSmart Presence, manual"]
    ME["Power meter\n(Tibber Pulse)"]
  end
  subgraph Net["Internet"]
    MET["MET forecast"]
    PRICE["hvakosterstrommen.no\nspot price"]
  end
  GW["DeviceGateway\n(homey-api)"]
  DIR["Director\n(tick every minute + on events)"]
  ENG["Pipeline\n(pure decision per room)"]
  GUARD["CapacityGuard\n(every 10 s)"]
  LEARN["LearningService\n(room model, refit hourly)"]
  SAV["Savings ledger"]
  ACT["SetpointWriter\n(set target temperature)"]
  UI["Settings page,\nroom + house devices,\nflow cards"]
  TH --> GW
  SE --> GW
  PR --> GW
  ME --> GW
  MET --> DIR
  PRICE --> DIR
  GW --> DIR
  DIR --> ENG
  ENG --> DIR
  DIR <--> GUARD
  DIR <--> LEARN
  DIR --> SAV
  DIR --> ACT
  ACT --> GW
  GW --> TH
  DIR --> UI
  UI --> DIR
```

### Start-up and one evaluation round

```mermaid
sequenceDiagram
  participant H as Homey
  participant A as App
  participant D as Director
  participant G as Gateway
  H->>A: onInit
  A->>D: start (background)
  D->>G: load devices, zones, users
  G-->>D: device list
  D->>D: drop own devices, dedupe thermostats,\nprune rooms without a thermostat
  D-->>A: ready (settings page and devices work now)
  loop every minute and on device events
    D->>G: refresh users (full refresh every 5 min)
    D->>D: climate, price, people, house state
    D->>D: pipeline for every enabled room
    D->>G: write target temperatures (rooms in parallel)
    D->>D: log a changed temperature + reason,\nsample for learning, add savings
  end
  loop every 10 s
    D->>D: power guard reads the meter
  end
```

### Decision pipeline for one room

```mermaid
flowchart TD
  A["1. Presence rule\nhouse / people / min people / motion"] --> B["2. Chip override on the room?\nHome, Away, Holiday, Boost"]
  B --> C["3. Base setpoint\nHome: the calendar of the weekday, by hour\nAway / Holiday: one value"]
  C --> D{"4. Room not Home and\nan arrival is expected?"}
  D -- "now is later than arrival minus\nthe room model's heat-up time" --> D1["Preheat to the Home temperature\nof the arrival day"]
  D -- no --> D2
  D1 --> D2{"4b. Room is Home and a later hour of\nthe Home table asks for more?"}
  D2 -- "now is later than that hour minus\nthe room model's heat-up time" --> D3["Preheat to that hour's temperature:\nthe table time is when the room\nmust BE warm"]
  D2 -- no --> E
  D3 --> E["5. Weather: outdoor curve,\nseason\n(not Holiday / Boost /\nAlways on)"]
  E --> F{"6. Spot price and\nHigh heat storage?"}
  F -- "cheap quarter" --> F1["store heat +1 °C"]
  F -- "expensive quarter" --> F2["coast -1 °C"]
  F -- otherwise --> G
  F1 --> G
  F2 --> G
  G{"7. Window open?\nsensor 120 s, or sudden drop\nwhen there is no sensor"} -- yes --> G1["Window setpoint 12 °C"]
  G -- no --> H
  G1 --> H
  H{"8. Power guard shedding\nthis room?"} -- yes --> H1["Lower by a bounded drop"]
  H -- no --> I
  H1 --> I
  I{"9. Temperature set by hand?"} -- yes --> I1["Use it until it expires (4 h)"]
  I -- no --> J
  I1 --> J["10. Clamp to the room min / max"]
  J --> K["Target + ordered reasons\n(headline = decisive reason)"]
```

### The room model: learning and preheating

```mermaid
flowchart TD
  S["Every 5 min per room:\nactual room temperature,\nwanted temperature,\noutdoor temperature,\nis it heating?"] --> R["Samples, kept 30 days\n(a sliding month; window open = excluded)"]
  R --> F["Every hour: fit the model on 30-minute windows\nΔT/Δt = H · heating − k · (T − Tout)\nnewer data weighs more (half-life 14 days),\nthe preset acts as prior"]
  SIG{"Heating signal?"} -- "yes (vt_onoff, thermostat_state, power)" --> R
  SIG -- "no" --> INF["Wanted temperature decides:\nclearly below = heating,\nabove = not heating"] --> R
  F --> U{"A month of data (28 days), enough heating\nand idling on enough different days?"}
  U -- yes --> M["Learned k and H\n(shown as 'learned')"]
  U -- no --> P["Preset k and H\n(from the thermal storage choice)"]
  P --> L
  M --> L["Preheat lead time =\ntime for the model to take the room from\nthe actual temperature to the wanted one\nat today's outdoor temperature\n+10 % + 15 min, max 12 h"]
```

### Who is home

```mermaid
stateDiagram-v2
  [*] --> Home
  Home --> Home: leaves, but back within 0.25 h\n(shown as home since the last arrival)
  Home --> Away: absent for 0.25 h\n(counted from when they left)
  Away --> Holiday: absent for 12 h
  Away --> Home: arrives
  Holiday --> Home: arrives
  note right of Home
    House = the most present person
    (Home beats Away beats Holiday).
    "I'm coming home" forces Home for 6 h
    and ends when someone arrives.
    An unreadable presence value changes
    nothing: the last known state is kept.
  end note
```

### Room with the motion rule

```mermaid
flowchart TD
  S{"House state"} -- Holiday --> H["Holiday mode\n(whatever the motion)"]
  S -- Away --> N["Away mode\nreason: nobody is home, motion ignored"]
  S -- Home --> M{"Motion now, or within the hold time (20 min)?\nA sensor that has said 'motion' for over 30 min\nis stuck and does not count"}
  M -- yes --> HOME["Home mode\nreason: motion in the room"]
  M -- no --> AWAY["Away mode\nreason: no motion for N min"]
  ST["Stuck sensor"] -.-> W["Warning on the room (overview)\nand a badge in the room settings"]
```

### Power limit guard (capacity tariff)

```mermaid
flowchart TD
  T["Every 10 s: read meter,\nadd to the hour's energy"] --> P["Projected hour mean =\nenergy so far + now x time left"]
  P --> C{"Projected > limit x 0.9\n(limit of this month)?"}
  C -- yes --> R["Required cut = now - allowed power for the rest of the hour\nminus reductions already under way (heat pump follows late)"]
  R --> SEL["Pick rooms: lowest comfort cost per kW freed,\nnever Manual / Boost / Always on /\nWindow / Holiday, up to 3 per step, 45 s apart"]
  SEL --> LOW["Lower target by max 2 °C\n(max 180 min, then cooldown)"]
  SEL --> INS{"Not enough sheddable power?"}
  INS -- yes --> TRIG["Flow trigger: heating alone cannot\nkeep under the limit"]
  C -- no --> OK{"Projected < 75 % of limit and\nthe hour stays under with the room back?"}
  OK -- yes --> RES["Restore one room, 90 s apart"]
  H1["End of each hour"] --> PK["Daily peak per day;\nmonth peak = average of the 3 highest days;\ntariff step and distance to the next step"]
```

### Manual changes

```mermaid
sequenceDiagram
  participant U as Person
  participant T as Thermostat
  participant D as Director
  participant R as Room explanation
  U->>T: changes the temperature directly
  T-->>D: target_temperature event
  D->>D: not an echo of HeatSmart's own write?\ndiffers from what HeatSmart would set?
  D->>R: "Set by hand to 22 °C. HeatSmart takes over at 13:40"
  Note over D: after 4 hours (configurable) the pipeline\nsets the temperature again
```

**Not a change by hand: a thermostat that goes back.** A thermostat that reports the value it held *before* our last change (a change of more than 0.5 °C), within 20 minutes of that change, did not keep what we wrote (the command did not reach it, or it ran its own program). `SetpointWriter.isRevert` recognises it; `RoomManager.onDeviceEvent` then does not start a manual override, and the write is repeated 2 minutes later although the same value was written a moment ago (the 2-hour repeat wait does not apply). At most 3 times an hour; after that the report counts as a change by hand. Memory only, nothing is saved. Seen in the field as "Set by hand" at 05:36 for a room that was preheated at 05:29, which held the room at the night temperature for the 4 hours of the override.

### Settings page

```mermaid
flowchart LR
  OV["Overview\nmode, who is home, power gauge,\nsavings, charts, active rooms\n(warming up / warm enough)"]
  RM["Rooms\nstatus + mode chips,\nall room settings, learning graphs,\nadd room button, remove room unlink icon"]
  PE["People\nsources, visits (odd/even weeks),\nexceptions"]
  EN["Energy\npower limits, tariff table,\nprice, other charges, COP, learning"]
  LG["Log\nset-temperature changes\nand why, CSV"]
  SU["Setup\noutdoor sensor, curve table + graph,\npresence timers, window delays,\nmanual changes (hours), setup guide, backup"]
  HE["Help\nuser guide"]
  OV --- RM --- PE --- EN --- LG --- SU --- HE
```

## 3. Rooms (zones)

- A HeatSmart room is a Homey zone **with at least one thermostat placed directly in it**. A thermostat belongs to one room only (the zone it is placed in, never its parent). **A room without a thermostat never exists**: it is pruned at start and on save, never listed, never selectable, and cannot be created.
- **The room list follows Homey.** After every device refresh (at start, hourly, when the room list is opened and on save) devices that no longer exist (thermostats, window/door contacts, motion sensors, room-temperature sensor) are dropped from the rooms, a thermostat that now sits in another HeatSmart room moves there, and a **new thermostat in a room HeatSmart controls is added as active**. **New window/door contacts and motion sensors are added to the room they are placed in** (or the nearest HeatSmart room above it); an unrecognised contact becomes a window, interior doors are skipped. "New" means not seen before: HeatSmart remembers the sensors it has seen, so the first look only takes stock and a sensor you removed from a room is never added back. A new room-temperature sensor is not picked automatically (it replaces the thermostats' readings, so that stays your choice). The motion sensors of a room are listed in its settings only when the room follows motion (they are used for nothing else); they are still added automatically, and a stuck sensor is shown as a warning only for a room that follows motion (sensors that are not used are not reported). A room left without thermostats is pruned. Nothing is dropped when the device list could not be read, and a settings page that was open during the change adopts the app's list instead of saving the old one back.
- A room controls **all** its thermostats (each can be switched off). It can be switched off as a whole; its thermostats then get their original setpoints back.
- Per room: heating type (**hydronic** = water floor, **electric**, other; suggested from the thermostat family and confirmed by the user), thermal storage preset (**High** concrete/tile, **Medium** parquet on concrete/light screed, **Low** wood/laminate/vinyl), presence rule, comfort temperatures, limits, window setpoint, weather scale, power-guard settings.
- Comfort temperatures: **Home** is a list of **temperature calendars** per room (`setpoints.calendars`, any number, at least one): each has 24 hourly values and the days of the week it applies to, and is shown as its days ("Mon–Fri"; there are no names). A room starts with two: **Mon–Fri** (`weekdays`) and **Sat–Sun** (`weekend`). **A day is in at most one calendar** (`sanitizeCalendars`: a day claimed twice stays with the first calendar); a day in none uses the first (`calendarForDay` in `lib/engine/setpoints.ts`), and the settings say so. In the settings every calendar has a tick box per day (ticking a day takes it from the calendar that had it, unticking leaves it in none) and a trash icon (shown when there is more than one); "Add calendar" adds one with no days (a copy of the first one's temperatures). Migration: settings saved with the earlier `home` / `homeWeekend` tables become the two default calendars with those temperatures (also from a restored backup), and the Director saves the new form at once on start. In the settings every hour cell is coloured from the room's coldest (blue) to warmest (red) hour. **Away** and **Holiday** are one value each for the whole period. Defaults: Home 21 °C 06–23 and 19 °C at night in both tables, **Away 17 °C, Holiday 12 °C**; min 10, max 26. **The table is the time the room must be warm, not the time heating starts**: when a later hour of the Home table asks for a higher temperature, HeatSmart starts early enough (room model) for the room to reach it at that hour, looking up to 12 hours ahead. Preheat for arrivals uses the calendar of the arrival day.
- Sensors (suggested from the Homey zone including child zones; every pick-list shows when a device was last seen, or "unavailable"; names show only the room, never the floor): window/door contacts classified as **Window**, **Exterior door** or **Interior door** (suggested from the name, confirmed by the user; interior doors are ignored for heating), motion sensors, optional room-temperature sensor (the pick-list starts with the room's thermostat by its real name, then the sensors by name; with no sensor chosen the thermostats' readings are used). Window and door contacts are listed by name only, with no "suggested" text; the suggestion only preselects the type when a room is added.
- Room device (driver `room`, class thermostat): target temperature (setting it by hand = manual override), measured temperature, mode picker (Auto/Home/Away/Holiday/Boost), state and a short reason line. Optional; added in Homey via Devices > + > **HeatSmart** (listed under "Dine merker") > Room. Control works without it.
- House device (driver `house`): mode picker (Auto/Home/Away/Holiday), state sentence, reason, expected hour average, month peak, number of rooms lowered.

## 4. People and house state

- Person sources: **Homey user** (`present`), **presence device** (any device with a boolean `presence`; **the Smart Presence app is the recommended source**, one device per person; `lastseen_datetime` seeds the departure time), **manual** (set from flows).
- A person is **home** while present; after leaving they stay "home" for the away delay (default **0.25 h**, a jitter guard: Smart Presence is itself slow to say that somebody has left; an untouched earlier default of 0.5 h moves to 0.25 once, `presence.defaultsVersion`), then **away**; after the holiday delay (default 12 h) **holiday**. Away and holiday count from the moment the person left. During the grace period "home since" is the last arrival, never the departure. A presence value that cannot be read (device briefly unavailable, restart, empty reading) never changes a known state and never restarts the away/holiday timers; a person whose source has never given a reading (manual person aside) is **left out** of the house state and flagged "no source" until a presence device or Homey user is picked. A person first seen away gets no grace period. Changing a person's source starts that person from scratch. Manual persons start as home and are set from the People tab (Home/Away chips) or a flow.
- **House state** = the most present person (everyone who is added counts for the house; there is no "counts for the house" option). No people configured: home. Texts say **who** is home ("Noen er hjemme (siden 08:12)", "Ingen er hjemme", "Ingen har vært hjemme på lenge"), never "the house is home".
- **House mode override**: Auto / Home / Away / Holiday from the house device, the settings page or a flow; Home lasts the configured time (default 6 h) and ends when someone arrives; Away/Holiday last until changed.
- **Schedules per person** for arrivals and departures: every week / odd / even ISO weeks, arrival and departure weekday + time, plus date exceptions. Used for preheat. In the settings they are called **visits**: arrival (weekday and time) and departure (weekday and time) with the weeks they apply to (every / odd / even ISO weeks of the arrival); the departure is the first matching weekday and time after the arrival, so Sunday 19:00 in odd weeks to Sunday 19:00 is a one-week stay (custody weeks). One tap adds "every other week (odd/even)" or "every week"; the page shows the current week number and the coming visits, computed by the app (`POST /stays`).

## 5. Room rule: when should the room be heated?

One rule per room:

| Rule | Behaviour |
|---|---|
| Whenever the house is occupied (default) | follows the house state |
| When specific people are home | at least one of the chosen people (an earlier "all of them" is migrated to this); otherwise Away, or Holiday when all of them have been away long enough for that (no setting for it) |
| When at least N people are home | N or more of all people; otherwise Away, or Holiday (no setting for it). An earlier choice to count only among chosen people (and "all of them") is migrated to the rule for specific people (at least one of them) |
| When there is motion in the room (Home with motion, otherwise Away) | motion (+ hold time, default 20 min) = Home; no motion = Away; **motion never overrides the house**: when nobody is home the room follows the house (Away, or Holiday) and says "Nobody is home, motion ignored"; the explanation otherwise says why ("Motion in the room 10 min ago (hold time 20 min): Home mode") and never mentions who is home. **Stuck sensors**: a motion sensor that has reported motion for more than 30 minutes without letting go is ignored, a warning appears on the room in the overview, and the sensor is marked "stuck since …" in the room settings |
| **Always on** (no smartness) | the Home calendar of the day, **whoever is home**: no preheating, no weather offset, no sun, no price shifting, no open-window rule, no power guard (`RoomManager.shedZones` marks the room `protectedRoom`, so the guard neither lowers it nor counts on it); left are a temperature set by hand, a mode chosen on the room for its hours (it wins over every rule) and the room minimum and maximum. State `always`; the reason reads "Always on: the Home calendar of the day, whoever is home" and the sum names the plan "Always-on plan"; the presence reasons are not shown. It is a rule (`PresenceRule` `{ type: 'always' }`), chosen in the room settings, not a mode button, and not a choice in the room device, the flow actions or the API |

## 6. Decision pipeline (per room, every evaluation)

1. **Presence rule** (section 5) gives the room mode: Home / Away / Holiday. A room whose rule is **Always on** skips steps 4 to 8 (see section 5): it gets the Home table of the day and nothing else, unless a mode is chosen on the room (step 2).
2. **Chip override** on the room (Home/Away/Holiday for a configurable time, default 4 h; Boost = Home + 1 °C, default 4 h).
3. **Base setpoint** for the mode (Home: the calendar of the weekday, by local hour; Away/Holiday single value).
4. **Preheat** when the room mode is not Home: the room model (section 8) gives the time needed to take the room from its actual temperature to the Home temperature of the arrival day at today's outdoor temperature (+10 % and 15 min, at most 12 h); preheating starts that long before the next expected arrival from schedules, "coming home" or a flow action.
4b. **Preheat for the table**, for every room in Home mode (no setting, always on): when a later hour of the Home table (calendar of that day, up to 12 h ahead) wants a temperature more than 0.2 °C above the plan now, and the room model says the room needs the time until that hour to get there from its actual temperature (+10 % and 15 min), the target is raised to that hour's temperature now. A room that is already warm enough, Away, Holiday, Boost and Always on are not affected; a slow room (High storage) starts earlier than a fast one. The reason reads "Preheating to be warm at 06:00" and the sum shows "Preheating, the plan at 06:00". The power guard can still lower the room.
4c. **A preheat is kept until its time.** The lead time shrinks as the room warms (and is 0 within 0.2 °C of the wanted temperature), so a room that warms faster than the model says used to drop out of preheat and fall back to the plan (21 → 18 → 21 in the log). `Decision.preheatHold` `{ kind: 'plan' | 'arrival', until, wanted }` is stored per room in memory (`ZoneRuntime.preheatHold`, not saved) and given back as `EvalContext.preheatHold`; while `until` is in the future and the table (or the arrival time) still asks for the same value, stages 4 and 4b keep preheating. An open window or a manual value ends it; the power limit only pauses it.
5. **Weather**: outdoor curve (offset by smoothed outdoor temperature, table + graph, defaults −15°:+0.5 … 18°:−1.5), seasonal shift (7-day mean); not for Holiday, Boost or Always on. (A warm-morning relaxation from the forecast existed and was removed: the curve already does the work and the learned model decides when to start; a real solar forecast would be the way to do it properly.)
6. **Price shifting (automatic, spot price only, rooms with High thermal storage)**: store up to +1 °C when power is in the cheapest quarter of the next 24 h; coast −1 °C in the most expensive quarter if the room is warm enough, has ≥ 4 h coast time and has not coasted too long. Skipped when the spread is small. Always named as the reason.
7. **Open window**: any window/exterior-door contact open for 120 s lowers the room to the window setpoint (default 12 °C; not for Always on); restored 120 s after all are closed. A contact that has been reported open for **12 hours** adds a warning to the room ("Why this temperature?": the sensor may be stuck); the room stays at the window setpoint meanwhile. **Rooms without any window/exterior-door sensor detect open windows automatically from a sudden temperature drop**: the room temperature falls **at least 2 °C within 10 minutes** and the last three readings are all that far below the warm one (one odd reading is not enough), at least 6 °C per hour and at least **6 times faster than the room cools by itself** (room model: loss rate k × the gap to outdoors, so a leaky room or a very cold day does not trigger it), while it is at least 8 °C colder outside, and not within 45 minutes after HeatSmart itself lowered the setpoint or 30 minutes after it raised it (a thermostat's reading can jump when the heat comes on). A fall of more than 5 °C in the look-back window is taken for a faulty sensor reading and ignored. It clears when the temperature is back up **0.5 °C** from the lowest point or after 30 min, then rests 30 min. **The reason and the log say how big the fall was**: "Open window (temperature fell 0.8° in 3 min)".
8. **Capacity shed** (section 9): bounded drop; never in Manual, Boost, Always on, Window or Holiday.
9. **Manual temperature**: a temperature set by hand on a thermostat (physical or virtual) or the room tile wins until it expires (default 4 hours); the reason says it was set by hand and when HeatSmart takes over. A repeated or rounding-equal event is not mistaken for a manual change. Manual temperatures do not survive an app restart.
10. **Clamp** to the room's min/max.

Each stage appends a reason; the **headline** is the stage that determined the result. Reason texts exist in English, Norwegian and Dutch and are rendered at display time.

**The temperature as a sum.** Every step that sets or changes the temperature is recorded (`Decision.steps`): the plan from the table (Boost: Home +1), preheating (the plan of the arrival), weather offset (cold raises, mild lowers), price (±1 °C), window limit, power-limit drop, manual value, room minimum/maximum. The result is the target. "Why this temperature?" shows it line by line with the result below a rule (the room cards on the overview do not repeat it). The plan is named after its cause (Home plan, Away plan, Holiday plan, **Motion plan** for a motion room, "Away plan, no motion"), and the list of reasons next to the sum only holds what the sum does not say: who is home (people rules), a manually set house mode, a mode chosen on the room, "nobody is home, motion ignored". "Someone is home", the motion reasons, the weather, preheating, price, window, power limit and manual-value lines are not repeated. Numbers use a decimal comma in Norwegian (also in the reasons).

## 7. Writing to thermostats

`SetpointWriter` writes `target_temperature`: rounded to the device step/range, hysteresis of 0.4 °C measured on the unrounded target (no flipping around a rounding edge), 30-minute rate limit for drifts under 1 °C, 2 hours before the same value is written again (a thermostat that did not take it); only a change of state, a manual value or an open window is urgent and bypasses these, a plain drift of the target (weather, sun, price) is not, original setpoint remembered and restored on release, writes to an unreachable thermostat backed off for 5 minutes. A change seen on the thermostat that HeatSmart did not make (and that differs from what HeatSmart would have set) becomes a manual override. Every value written in the last 5 minutes counts as HeatSmart's own (a slow thermostat can report an earlier write after the next one has gone out).

## 8. Room model and learning

- **Learning is always on** (there is no setting for it) and is used actively: the learned model decides the start of every preheat (arrival and Home-table steps), and feeds price coasting and the shed estimates. Until a room has a month of its own data the thermal storage choice is the starting point; nothing the user types overrides what is learned (there are no per-room hour fields).
- **One model** drives both learning and preheating: `dT/dt = H·u − k·(T − Tout) + S·sun`. T is the actual room temperature, Tout the outdoor temperature, u whether the room is heating (the wanted temperature decides this when the thermostat gives no signal), H how fast the room warms at full heating, k how fast it loses heat. Preset (thermal storage choice) and learned values are both expressed as (k, H); there are no typed hours: the learned values take over from the preset, and nothing else overrides them.
- **Samples** every 5 minutes per room: actual temperature, wanted temperature, outdoor temperature and the heating signal (`vt_onoff`, `thermostat_state`, `thermofloor_onoff` or metered power; otherwise inferred from the wanted temperature: clearly below = heating, above = not heating). Kept in `/userdata`: the 5-minute samples for **30 days, a sliding month** (what the model is fitted on; 9000 rows at most, a few hundred KB per room; the file is written every hour and when the app stops) and, for everything older, **one summary per hour for 4 months** in a rolling window (`hourly`: temperature, target, outdoor, share of the hour with heat on, sunlight, sample count; squeezed in a whole hour at a time as samples leave the 30 days; about 120 KB per room, a few MB in all; `LearningService.history()` returns it); samples with an open window are excluded.
- **Fit** every hour: weighted, regularised least squares on 30-minute windows; the window is the last 30 days and newer data counts more (half-life two weeks) so the model follows the seasons; the preset is the prior until there is enough data. Windows do not overlap (an overlapping window would count the same samples again). The result is used only after **a month of data**: the samples span at least 28 days (`MIN_SPAN_DAYS`), with at least 96 windows (48 hours) with and 96 without heating, on at least 10 different days each (a week is one week's weather and habits). The room settings show "Collecting data: n of 28 days" until then (`ZoneSnapshot.learned.spanDays/needDays`). **The last good model is kept**: when the sliding month no longer holds enough of both kinds (a warm summer without heating) `LearningService.analyzeIfDue` leaves the previous learned values in place until a month that qualifies replaces them; the room then shows "learned" next to the heat-up and cool-down hours (hours to gain/lose 2 °C at 0 °C outside).
- The same hours are used for price coasting eligibility and shown in the room settings.
- **Learning graphs in the room settings** ("What the room has learned"): whether the model is learned or preset, its numbers (heat loss per hour, warming per hour at full heat, number of heating and idle periods); a 48-hour graph of the model's prediction against the measured temperature (the model is replayed on the logged outdoor temperature and heating, re-anchored every 3 h) with wanted temperature, outdoor temperature, heating periods and the average 3-hour error; and a graph of hours needed to warm the room 1/2/3/5 °C up to 21 °C by outdoor temperature (−20…+15 °C) against the preset. This lets the owner judge whether the learned model is right.
- **What the lines mean** (also in Help): *Room* = measured temperature, *Target* = what HeatSmart set, *Outdoor*, *Model* (48-hour graph only: the model replayed from the real temperature every 3 h), and *Heat on* = the amber bar along the bottom: the periods when the room is calling for heat. The source is the thermostat's own signal (`vt_onoff`, `thermostat_state`, `thermofloor_onoff`, or `measure_power` > 30 W on a floor thermostat); with no signal a period counts as heat on when the room is more than 0.3 °C below the target. Both charts use the same rule (the 24-hour chart used to draw only real signals, so rooms whose thermostat gives none showed no bar). It says whether heat is wanted, not how much is delivered. Flat lines are normal when the room sits on target with the heat off.

## 8b. The sun

- **A direction per room** (`ZoneConfig.facing`: none, n, ne, e, se, s, sw, w, nw; default none). A room without a direction leaves the sun out and behaves as before.
- **Forecast** (`lib/solar/SolarService.ts`): Open-Meteo hourly `direct_normal_irradiance_instant` and `diffuse_radiation_instant` (yesterday and two days ahead, GMT, no key), coordinates rounded to 2 decimals. **At most one call every 6 hours**, counted from the last attempt whether it answered or not, and kept across restarts (stored under the `solar` setting); no call at all unless an enabled room has a direction. The forecast is judged valid for 30 hours. **The hourly sunlight is kept for 4 months** in the same rolling way (new hours replace old ones with the same time, hours older than 120 days go, about 70 KB; the lookup is a binary search and two hours more than 3 h apart are not joined).
- **From forecast to a window** (`lib/solar/sun.ts`): sun position from time and the Homey's location (NOAA's simple algorithm); the window gets `DNI · max(0, cos(elevation) · cos(sun azimuth − facing)) + ½ · diffuse` (W/m² on a vertical surface; kW/m² in the model).
- **Learning**: every 5-minute sample stores the sunlight on the room's windows (W/m², null when unknown); the hourly fit adds a third regressor, ridge towards 0, clamped to 0–8 °C/h per kW/m², and the term is only used with at least 120 sunny 30-minute windows (60 hours) on at least 14 different days (in a dark winter that may not be reached; the sun is then left out), and only in a model that is itself usable (otherwise S = 0 and the fit is the same as before).
- **Large view and zoom for every graph** (`settings/app.js`): `chart()` (time axis) and `xyChart()` draw the small graph as before and wrap it in a `.zoomable` element that registers what it takes to draw it again (`CHARTS`, cleared at every `renderView`); a click, Enter or Space opens the full-screen `#zoom` view (`openZoom`), which re-draws with `drawChart`/`drawXy` at the screen size and a visible range `Z.a`–`Z.b`: the mouse wheel and two-finger pinch zoom around the pointer, one pointer drags to move, double-click zooms in, buttons and keys (+ − ← → Esc) do the same, the range never leaves the whole data and is at least 20 minutes (a fiftieth of the range for xy graphs), the time ticks are chosen to fit (every 10 minutes up to every day, local time zone, a date at midnight), the height can be fitted to the visible lines (⇕, not for the sun graph whose bars are scaled to the axis), and a crosshair with a box reads out every named line at the pointer (layers carry `name` and `unit`, bars may carry a `real` value). Nothing is stored or sent: it is only drawing.
- **Sun heating graphs** (room settings, "Sun heating"; `GET /sun-report?zone=` → `Director.getSunReport`, calculation in `lib/learning/sunReport.ts`, drawn by `sunSection` in `settings/app.js`): over the last 7 days of 5-minute samples (which carry the sunlight in W/m²) the room model is replayed on the real outdoor temperature and sunlight, re-anchored to the measured temperature every 3 hours, once **with** the learned sun term S and once **without** it, and compared with the measured temperature (average error of each line; amber bars are the hourly sunlight). A second graph bins half-hour windows by strength of sunlight (0.1 kW/m² bins, at least 3 windows each) and plots the warming measured beyond what the model without the sun explains (°C per hour) against the line S·sunlight. Shown only for rooms with a direction (a room without one shows no Sun heating part at all); a room without the learned sun term (see the thresholds above) shows the sunlight and the model without the sun, and says what is missing.
- **Export**: the Log tab has two more downloads next to the log: `GET /export-history` (one row per room per hour for the four months: time, room, temperature, target, outdoor, share of the hour with heat on, sunlight) and `GET /export-sun` (hour, direct and diffuse sunlight), as CSV in the Homey's time zone; semicolons and decimal commas when the app language is Norwegian, commas and points otherwise.
- **Use** (only when the forecast is available and S > 0): preheat lead time is simulated in 5-minute steps with the sunshine on the way (`hoursToReachWithSun`); and in Home mode the room's temperature with the heat off over the next 3 hours (`freeRunPeak`) is compared with the target: if it would end above target + 0.2, the target is lowered by the excess, at most 1 °C and not below the room minimum (reason "Sun on its way: no extra heat needed", a line in the sum). Never in Boost, Away, Holiday or preheat.
- **When the forecast is down** the room is decided exactly as without it: no sun lines, the old preheat formula. The overview shows a warning with when the next attempt may be made, the Log gets "The sun forecast is not available (...)" and, once per outage, a Homey notification; a log line says when it is back. A missing location gives its own message.

## 9. Power limit guard (capacity tariff)

- Meter: any device with `measure_power` (Tibber Pulse suggested). Hourly accumulator, **month peak = average of the highest hour on each of the 3 highest different days** (the national rule for customers under 100,000 kWh/year). Projected hour mean drives the guard: shed when it exceeds limit × (1 − buffer, default 10 %), restore one room at a time (90 s apart) when it falls below 75 % and the hour stays under the limit.
- **Limits per month**, defaults **10 kW in Nov–Mar, 5 kW otherwise**.
- **Tariff steps** are editable (table: From / To / Price, trash icon to delete, whole kroner); defaults are **Lede's prices incl. VAT, valid from 2026-05-01, rounded**: 0–5 269, 5–10 459, 10–15 648, 15–20 838, 20–25 1028, 25–50 1596 kr/month. A step starts at its From value and ends just below the next one (5.00 kW is already in 5–10). "Reset to Lede prices" restores the defaults. Overview shows month peak, step, distance to the next step and what crossing it costs.
- **No promise**: the option is worded "Try to stay under the limit" and the texts say "works to keep" / "tries": the guard can only lower heating and switch off the hot water tank, other loads can still push the hour over, and the overview and the flow trigger say when heating alone cannot do it.
- **Shedding** lowers the target by a bounded drop (default 2 °C, max 180 min, cooldown after), in a **fixed order of comfort cost**: rooms nobody is in (0.5), hot water tank (0.75), high thermal storage (1), medium (2), low (3), occupied motion rooms last (5); within the same kind they are sorted by disadvantage per freed kW (comfort cost ÷ kW, so in practice the room that frees the most goes first; the kW a room frees decides how many are needed, not the kind's place in the order). Loads come back in exactly the opposite order. A priority number on a room or tank replaces its cost. **Water floors react late** (the heat pump follows only when it no longer has to heat the room): each room has an effect delay (defaults: water floor 10–30 min by storage, electric 2 min), reductions already started are credited, and late in the hour fast (electric) rooms are preferred.
- **Estimated freed power per room**: a thermostat that measures its own power is used as measured (any heating type, no COP); otherwise the room's heat output (kW, "Varmeeffekt") is converted to electricity — divided by the heat-pump COP for water floors, 1:1 for electric; without it a share of the optional heating-plant power or a default. A room known not to be calling for heat counts ~30 %.
- If heating alone cannot free enough, the guard says so and fires a flow trigger so the user can shed other loads (EV, boiler) in flows.

## 9b. Hot water tank (water heater)

- Configured on the **Energy tab** (it is a load for the power guard, not a room, and is not listed with the rooms): There is **always one tank** in the settings, shown straight away (every house has one; it does nothing until a switch is picked), with a fixed name in the app's language, so no add or remove button and no name field. Per tank: name, the **switch or socket** (any device with on/off, not lights or thermostats; the list shows when each was last seen), an optional **power meter** (picked with the other meters in the Power meters frame), the **kW when on** (default 2; used without a meter), **priority** (empty = switched off right after the rooms nobody is in, internally cost 0.75 against 0.5–5 for rooms; a number places it among the rooms) and the **longest time off in a row** (default 240 min).
- It is a load for the power guard (`ShedZoneInfo.kind = 'heater'`): when the projected hour mean goes over the limit it is chosen by comfort cost per freed kW (so right after the rooms nobody is in by default), switched off with `onoff = false`, and restored in the reverse order (last).
- **Always hot water**: it is switched on again after the longest time off (guard release `maxTime`), and **after an off period of D minutes it must stay on for D minutes before it can be switched off again** (`mayShedAt = onSince + lastOffMs`; until then it is a protected load). It is not a candidate while the switch is unavailable or was switched off by hand; HeatSmart only switches on what it switched off itself, and a tank that is removed or gets another switch while off is switched on first.
- **Why and log**: the Overview card shows state, kW and the explanation: off since *time*, the house power then (now, expected hour average, limit), and when it is on again at the latest; or on since *time* and why (hour average fell / longest time reached / guard not active) and when it may go off again. Each switch off and on is written to the Log with the same figures (`kind = heater`).
- Runtime state per tank is persisted (`heaters` in the runtime store); the guard's active shed set persists too, so a restart keeps a tank off until the guard releases it.

## 10. Price, savings

- **Price type**: Spot (area NO1–NO5, VAT %) from hvakosterstrommen.no (15- or 60-minute slots; today's prices, tomorrow's after 13:00) or Fixed (default **0.50 NOK/kWh incl. VAT = Norgespris**).
- **Other charges** default **0.2442 NOK/kWh** = Lede's energiledd 14.26 + forbruksavgift 8.91 + Energifondet 1.25 øre, incl. VAT, from 2026-05-01 (editable).
- **Savings estimate** (rough): degrees below the Home setpoint × heat output/40 per °C × time, divided by the heat-pump COP (default 3) for water floors; electric floors count 1:1. Shown for today, 7 days, month, total.

## 11. Settings page

Every setting that has an input is **one line: the text to the left, the box (and its unit) to the right** (`fr()`, `frBox()` in `settings/app.js`): the text may wrap but the box never drops to its own line, the widths are in `em` so they follow the font size, and the labels are kept short (about 30 characters at most; the explanations are in the Help). Long drop-downs are cut with an ellipsis. The settings page has **no title** above the tabs (the page is already called HeatSmart, and the line only took vertical space). The open-window delays and temperature are rows like the presence timers: the text to the left, the right-aligned box and its unit to the right. "Coming visits" lists only visits that have not begun (a visit under way is not coming).

Tabs: **Overview** (house mode with chips, who is home and for how long, outdoor, power gauge, savings, price and power charts, one card per **active** room with temperature → target, a red ▲ "warming up", green "on target" or blue "warm enough, no heating" indicator (HeatSmart only heats, there is no cooling), a short status line ("Lilje er hjemme", plus one small extra for boost, window, price or power saving), visible warnings such as a stuck motion sensor, and "Why this temperature?"), **Rooms** (status, warming indicator, mode chips, all room settings incl. the coloured Home calendars with cells wide enough for two digits and a decimal; learning graphs; rooms are added and removed with buttons: the room cards show only controlled rooms, with no on/off checkbox, and the unlink icon (broken chain, not a trash icon: the room is not deleted, HeatSmart just stops controlling it) at the bottom of a room (tap again to confirm; there is no button text) moves a room back to the "Add room" list with its settings kept), **People** (sources, visits, exceptions), **Energy** (in frames: **Power meters** (all in one frame, each a drop-down of normal width): the whole house, optionally the heat pump (only used to estimate what a water-floor room frees, never to control it) and optionally the hot water tank; **Power limit**; **Grid fee** (tariff steps); the **hot water tank**; price; a **Heat pump** frame with the efficiency (COP), shown only once a power meter for the heat pump is picked, otherwise 3 is used), **Setup** (below the setup guide and backup: outdoor sensor, curve table + graph, presence timers in hours, window delays in seconds, **manual changes, all in hours**: temperature changed on a thermostat, home mode set on the house, mode chosen on a room, boost), **Log**, **Help** (the user guide, see below). The former Climate & timing tab is part of Setup. A setup guide tab runs on first start (rooms, people, price, meter). The log records **only changes of a room's set temperature and why** (a change of less than 0.5 °C, for example the weather offset moving a tenth, is not logged until it adds up; when something that held the room back ends, the whole reason is then one short phrase: "Power limit over", "Window closed", "Boost over", "Manual value expired"); it can be downloaded as CSV (Homey time zone). Tabs open instantly and refresh in the background; "Why" details stay open across refreshes. Long explanations are not shown in the settings: they live in the Help tab and in README.md / README.no.md (one source, `lib/help.ts`, copied by `npm run docs`). Thermal storage is just High / Medium / Low (examples are in the guide). Times since a person was last seen are compact ("5t", "3d 4t", never a date). Numbers in input fields are right-aligned; fields have a visible border and fill, and the selected mode chip is solid blue with a ring. **Mode chips** (house on the overview, rooms in the room list): a filled chip with ✓ is the user's choice (Auto when nothing is chosen), an outlined chip with ● is the mode Auto has picked right now; rooms also show "Now: <state>" (manual, window, lowered ...). A pressed chip lights up immediately.

## 12. Flow cards

Triggers: house mode changed · room changed state or target · started/stopped rooms are lowered to save power · heating alone cannot keep under the limit · new monthly peak.
Conditions: house is home/away/holiday · room is in a state · house mode is set to auto/home/away/holiday (what was chosen) · room mode is set to auto/home/away/holiday/boost · lowering rooms to save power · power price level is cheap/normal/expensive. (A hidden legacy card `dry_run` remains and always answers "no".)
Actions: set house mode [for hours] · set a room's mode [for hours], for one room or **All rooms** · preheat a room for an arrival at a time · set a manual person present/absent · set this month's power limit (a value that is not a number from 0 to 100 is refused with an error; 0 = no limit).
Tokens: expected hour average, month peak, limit, sheddable kW.

## 13. Defaults at a glance

Away after 0.25 h · holiday after 12 h · "I'm coming home" 6 h · window open/close delay 120 s · window setpoint 12 °C · manual temperature 4 h · mode chip 4 h · boost 4 h · Home 21/19, Away 17, Holiday 12 · power limit 10 kW (Nov–Mar) / 5 kW · buffer 10 % · price Fixed 0.50 NOK/kWh · other charges 0.2442 NOK/kWh · heat-pump COP 3 · learning always on, refit every hour. Old untouched defaults are migrated once (limits, setpoints, override durations, window delays, other charges); settings that used minutes are converted to hours.

## 14. Built and later removed

- **Dry-run mode** (removed: HeatSmart is active as soon as it is installed and a room is enabled).
- **Direct valve control** of water-floor relays (removed: only target temperatures are set).
- **Humidity guard**, **"motion in several rooms means someone is home"**, per-room "motion keeps home temperature" and "also keep Home while someone is home" options, per-thermostat heating-type override, per-room price-shifting opt-in, separate COP for electric floors, drop-detection checkbox, hourly Away/Holiday grids, copy buttons between the calendars, time zone card in the setup tab.

## 15. Known limits and next steps

- Not yet verified on hardware: whether lowering water-floor rooms reduces heat-pump power as modelled (the effect delay and the plant-power option are the tuning knobs); how well the learned room model fits each room after a few days of data (the room settings show "learned" once it is used); the exact `homey-api` behaviour on all device types.
- The model ignores wind (and the sun in rooms without a direction); rooms without any heating signal learn mainly from set-back periods (night / away).
- HeatSmart's drivers (`room`, `house`) are registered and ready on the Homey. Installed brands are listed under "Dine merker" in the add-device screen; the search box only searches the community catalogue.
- Housekeeping the tooling denied: `lib/control/valves.ts` (empty), `test/valves.test.ts` (now the drop-detector tests), `.homeycompose/capabilities/heatsmart_active.json` (unused) and the hidden `dry_run` flow card can be deleted by hand.
- **Outdoor temperature sources**: an optional outdoor sensor (any Homey device with a temperature, including one from a weather app) and the MET Norway Locationforecast (the data behind Yr), fetched hourly for the Homey's position. The sensor is used while it is fresh (under 3 h old); otherwise the MET temperature is used (and the rooms do use it: `OutdoorState.stale` is only true when nothing usable exists, `sensorStale` says that the sensor is old and gives the warning), and the MET forecast is always used for the warmest temperature in the next 10 hours. Not built: choosing another weather provider, a Homey weather device as forecast source, preferring MET over a working sensor, or averaging sensor and MET.
- Ideas not built: a chart of outdoor temperature over time, other loads (EV, boiler) as controlled loads, forecast and solar in the room model, additional DSO tariff presets, real store artwork, store submission.
