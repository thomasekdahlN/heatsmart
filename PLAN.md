# Heatmind: specification and implementation (as built)

Status: **v0.5.0, 2026-10-02.** This document describes what is actually implemented in `heatmind.ekdahl.no/`, not what was once planned. Earlier ideas that were built and then removed are listed in section 14.

- App id `no.ekdahl.heatmind`, Homey Pro (local platform), Apps SDK v3, TypeScript, `homey:manager:api`.
- English primary, Norwegian second (Homey code `no`). Every string has both languages.
- Installed on the owner's Homey Pro (2023). Tests: 147 unit tests (`npm run verify` = `tsc` + `eslint` + `vitest`); validates at `homey app validate --level publish`.
- Store images are generated placeholders.

## 1. Purpose and principles

Heatmind lowers the electricity bill in a Norwegian home in two ways: fewer kWh (setpoints follow who is home, weather, open windows, price) and lower peak kW (the monthly capacity tariff, "kapasitetsledd").

- **Director, not thermostat.** Heatmind only sets the **target temperature** on existing thermostats, physical and virtual. The thermostat (or its floor sensor logic) stays in charge of the heating itself. Heatmind never switches valves or relays.
- **Always explainable.** Every room has an ordered list of reasons; the most decisive one is the headline. Warnings are shown only in the "Why this temperature?" details.
- **Active by default.** Heatmind controls every room that is added and enabled, as soon as the app is installed. There is no dry-run mode.
- **Manual wins for a limited time.** A change made by hand is respected for a configurable time, then Heatmind takes over again.
- **Fail safe.** Writes are rounded to the device step, rate-limited and use hysteresis; unreachable thermostats are backed off; a disabled or removed room gets its original setpoint back.

## 2. Architecture

```
app.ts, api.ts                      wiring, settings-page endpoints
lib/Director.ts                     orchestrates everything: tick every minute + on events
lib/engine/pipeline.ts              pure decision pipeline (room context -> target + reasons)
lib/engine/{climate,thermal,window,drop}.ts   curve math, thermal seeds, debounce, drop detector
lib/presence/{PresenceModel,schedule}.ts      person/house state, odd/even-week schedules
lib/capacity/{HourAccumulator,peaks,shedPlanner,CapacityGuard}.ts   power limit guard
lib/price/PriceService.ts           spot prices (hvakosterstrommen.no) or fixed price
lib/climate/{ClimateService,met}.ts outdoor sensor + MET forecast
lib/learning/{analyze,LearningService}.ts     thermal learning, 5-minute samples
lib/savings.ts                      savings ledger and estimate
lib/Actuator.ts                     writes target temperatures, restore on release
lib/adapters/thermostat.ts          thermostat families, heating-type suggestion, contact-name suggestion
lib/gateway/{DeviceGateway,HomeyApiGateway}.ts   the only door to other devices (homey-api)
lib/{config,types,messages,uiMessages,i18n,Reasons,EventLog,time}.ts
drivers/room, drivers/house         room device (tile) and house device
settings/index.html                 settings page, vanilla JS, no build step
```

- Logic sits in classes that take a `DeviceGateway`, so the whole app runs against a fake gateway in tests.
- The Director starts quickly (returns when the device list is loaded) and runs the first evaluation in the background, so the settings page is reachable at once. Writes to all rooms run in parallel; a thermostat that fails to answer is not retried for 5 minutes.
- All times use the **Homey time zone** (`homey.clock.getTimezone()`, falling back to UTC); the settings page receives the time zone from the app and formats every time with it. Times on other days show the date (`dd.mm HH:mm`).
- Persisted state: `config`, `runtime` (person timers, overrides, original setpoints), `log`, `climate`, `capacity`, `prices`, `savings` in `homey.settings`; learning samples in `/userdata/learning.json`.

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
  ACT["Actuator\n(set target temperature)"]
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
  DIR --> ACT
  ACT --> GW
  GW --> TH
  DIR --> UI
  UI --> DIR
```

### Decision pipeline for one room

```mermaid
flowchart TD
  A["1. Presence rule\nhouse / people / min people / motion"] --> B["2. Chip override on the room?\nHome, Away, Holiday, Boost"]
  B --> C["3. Base setpoint\nHome: weekday or weekend table by hour\nAway / Holiday: one value"]
  C --> D{"4. Room not Home and\nan arrival is expected?"}
  D -- "yes, within lead time" --> D1["Preheat to the Home\ntemperature of the arrival day"]
  D -- no --> E
  D1 --> E["5. Weather: outdoor curve,\nseason, warm-morning relax\n(not Holiday / Boost)"]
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

### Who is home

```mermaid
stateDiagram-v2
  [*] --> Home
  Home --> Home: leaves, but back within 30 min\n(shown as home since the last arrival)
  Home --> Away: absent for 30 min\n(counted from when they left)
  Away --> Holiday: absent for 12 h
  Away --> Home: arrives
  Holiday --> Home: arrives
  note right of Home
    House = the most present person
    (Home beats Away beats Holiday).
    "I'm coming home" forces Home for 6 h
    and ends when someone arrives.
  end note
```

### Room with the motion rule

```mermaid
flowchart TD
  S{"House state"} -- Holiday --> H["Holiday mode\n(whatever the motion)"]
  S -- "Home or Away" --> M{"Motion now, or within\nthe hold time (20 min)?"}
  M -- yes --> HOME["Home mode\nreason: motion in the room"]
  M -- no --> AWAY["Away mode\nreason: no motion for N min"]
```

### Power limit guard (capacity tariff)

```mermaid
flowchart TD
  T["Every 10 s: read meter,\nadd to the hour's energy"] --> P["Projected hour mean =\nenergy so far + now x time left"]
  P --> C{"Projected > limit x 0.9\n(limit of this month)?"}
  C -- yes --> R["Required cut = now - allowed power for the rest of the hour\nminus reductions already under way (heat pump follows late)"]
  R --> SEL["Pick rooms: lowest comfort cost per kW freed,\nnever Manual / Boost / Window / Holiday,\nup to 3 per step, 45 s apart"]
  SEL --> LOW["Lower target by max 2 °C\n(max 120 min, then cooldown)"]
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
  D->>D: not an echo of Heatmind's own write?\ndiffers from what Heatmind would set?
  D->>R: "Set by hand to 22 °C. Heatmind takes over at 13:40"
  Note over D: after 4 h (configurable) the pipeline\nsets the temperature again
```

## 3. Rooms (zones)

- A Heatmind room is a Homey zone **with at least one thermostat placed directly in it**. A thermostat belongs to one room only (the zone it is placed in, never its parent). **A room without a thermostat never exists**: it is pruned at start and on save, never listed, never selectable, and cannot be created.
- A room controls **all** its thermostats (each can be switched off). It can be switched off as a whole; its thermostats then get their original setpoints back.
- Per room: heating type (**hydronic** = water floor, **electric**, other; suggested from the thermostat family and confirmed by the user), thermal storage preset (**High** concrete/tile, **Medium** parquet on concrete/light screed, **Low** wood/laminate/vinyl) with optional pinned heat-up and cool-down hours, presence rule, comfort temperatures, limits, window setpoint, weather scale, power-guard settings.
- Comfort temperatures: **Home** has a table of 24 hourly values for **weekdays (Mon–Fri)** and a separate table for **weekends (Sat–Sun)**; in the settings every hour cell is coloured from the room's coldest (blue) to warmest (red) hour, and there are buttons to copy one table to the other. **Away** and **Holiday** are one value each for the whole period. Defaults: Home 21 °C 06–23 and 19 °C at night in both tables, **Away 17 °C, Holiday 12 °C**; min 10, max 26. Preheat uses the table of the arrival day.
- Sensors (suggested from the Homey zone including child zones; every pick-list shows when a device was last seen, or "unavailable"): window/door contacts classified as **Window**, **Exterior door** or **Interior door** (suggested from the name, confirmed by the user; interior doors are ignored for heating), motion sensors, optional room-temperature sensor (otherwise the thermostats' readings).
- Room device (driver `room`, class thermostat): target temperature (setting it by hand = manual override), measured temperature, mode picker (Auto/Home/Away/Holiday/Boost), state and a short reason line. Optional; added via Devices > + > Heatmind > Room. Control works without it.
- House device (driver `house`): mode picker (Auto/Home/Away/Holiday), state sentence, reason, expected hour average, month peak, number of rooms lowered.

## 4. People and house state

- Person sources: **Homey user** (`present`), **presence device** (any device with a boolean `presence`, e.g. Smart Presence; `lastseen_datetime` seeds the departure time), **manual** (set from flows).
- A person is **home** while present; after leaving they stay "home" for the away delay (default 30 min, jitter guard), then **away**; after the holiday delay (default 12 h) **holiday**. Away and holiday count from the moment the person left. During the grace period "home since" is the last arrival, never the departure. Unknown source counts as home.
- **House state** = the most present person that counts for the house. No people configured: home. Texts say **who** is home ("Noen er hjemme (siden 08:12)", "Ingen er hjemme", "Ingen har vært hjemme på lenge"), never "the house is home".
- **House mode override**: Auto / Home / Away / Holiday from the house device, the settings page or a flow; Home lasts the configured time (default 6 h) and ends when someone arrives; Away/Holiday last until changed.
- **Schedules per person** for arrivals and departures: every week / odd / even ISO weeks, arrival and departure weekday + time, plus date exceptions. Used for preheat.

## 5. Room rule: when should the room be heated?

One rule per room:

| Rule | Behaviour |
|---|---|
| Whenever the house is occupied (default) | follows the house state |
| When specific people are home | any/all of the chosen people; otherwise follow their state, or Away/Holiday |
| When at least N people are home | counted among everyone or selected people |
| Home mode when there is motion in the room (otherwise Away) | motion (+ hold time, default 20 min) = Home; no motion = Away; **Holiday overrides motion**; the explanation always says why ("Motion in the room 10 min ago (hold time 20 min): Home mode") and never mentions who is home |

## 6. Decision pipeline (per room, every evaluation)

1. **Presence rule** (section 5) gives the room mode: Home / Away / Holiday.
2. **Chip override** on the room (Home/Away/Holiday for a configurable time, default 4 h; Boost = Home + 1 °C, default 4 h).
3. **Base setpoint** for the mode (Home: weekday or weekend table by local hour; Away/Holiday single value).
4. **Preheat** when the room mode is not Home: start early enough (learned/pinned/preset heat-up time, colder outdoors = earlier, +15 min) for the next expected arrival from schedules, "coming home" or a flow action.
5. **Weather**: outdoor curve (offset by smoothed outdoor temperature, table + graph, defaults −15°:+0.5 … 18°:−1.5), seasonal shift (7-day mean), optional warm-morning relaxation (forecast); not for Holiday or Boost.
6. **Price shifting (automatic, spot price only, rooms with High thermal storage)**: store up to +1 °C when power is in the cheapest quarter of the next 24 h; coast −1 °C in the most expensive quarter if the room is warm enough, has ≥ 4 h coast time and has not coasted too long. Skipped when the spread is small. Always named as the reason.
7. **Open window**: any window/exterior-door contact open for 120 s lowers the room to the window setpoint (default 12 °C); restored 120 s after all are closed. **Rooms without any window/exterior-door sensor detect open windows automatically from a sudden temperature drop** (≥ 0.5 °C in a few minutes, ≥ 5 °C colder outside, not after Heatmind itself lowered the setpoint; clears on recovery or after 30 min). The reason names the cause.
8. **Capacity shed** (section 9): bounded drop; never in Manual, Boost, Window or Holiday.
9. **Manual temperature**: a temperature set by hand on a thermostat (physical or virtual) or the room tile wins until it expires (default 4 h); the reason says it was set by hand and when Heatmind takes over. A repeated or rounding-equal event is not mistaken for a manual change. Manual temperatures do not survive an app restart.
10. **Clamp** to the room's min/max.

Each stage appends a reason; the **headline** is the stage that determined the result. Reason texts exist in English and Norwegian and are rendered at display time.

## 7. Writing to thermostats

`Actuator` writes `target_temperature`: rounded to the device step/range, 0.5 °C hysteresis, 10-minute rate limit (urgent changes bypass), original setpoint remembered and restored on release, writes to an unreachable thermostat backed off for 5 minutes. A change seen on the thermostat that Heatmind did not make (and that differs from what Heatmind would have set) becomes a manual override.

## 8. Thermal behaviour and learning

- Seeds per heating type and preset (hours to gain/lose 2 °C); pinned values beat learned values beat the seed.
- Learning: 5-minute samples (room temp, target, outdoor, heating signal) kept 14 days; heating signal from `vt_onoff`, `thermostat_state`, `thermofloor_onoff` or metered power. Cool-down constant and heating gain are fitted from idle and heating segments; learned heat-up and coast hours show on the room with their source (pinned/learned/preset).

## 9. Power limit guard (capacity tariff)

- Meter: any device with `measure_power` (Tibber Pulse suggested). Hourly accumulator, **month peak = average of the highest hour on each of the 3 highest different days** (the national rule for customers under 100,000 kWh/year). Projected hour mean drives the guard: shed when it exceeds limit × (1 − buffer, default 10 %), restore one room at a time (90 s apart) when it falls below 75 % and the hour stays under the limit.
- **Limits per month**, defaults **10 kW in Nov–Mar, 5 kW otherwise**.
- **Tariff steps** are editable (table: From / To / Price per month); defaults are **Lede's prices incl. VAT, valid from 2026-05-01**: 0–5 268.75, 5–10 458.75, 10–15 647.50, 15–20 837.50, 20–25 1027.50, 25–50 1596.25 kr/month. A step starts at its From value and ends just below the next one (5.00 kW is already in 5–10). "Reset to Lede prices" restores the defaults. Overview shows month peak, step, distance to the next step and what crossing it costs.
- **Shedding** lowers the target by a bounded drop (default 2 °C, max 120 min, cooldown after), choosing rooms by comfort cost per kW freed (away before home, high mass before low, occupied motion rooms last). **Water floors react late** (the heat pump follows only when it no longer has to heat the room): each room has an effect delay (defaults: water floor 10–30 min by storage, electric 2 min), reductions already started are credited, and late in the hour fast (electric) rooms are preferred.
- **Estimated freed power per room**: a thermostat that measures its own power is used as measured (any heating type, no COP); otherwise the room's heat output (kW, "Varmeeffekt") is converted to electricity — divided by the heat-pump COP for water floors, 1:1 for electric; without it a share of the optional heating-plant power or a default. A room known not to be calling for heat counts ~30 %.
- If heating alone cannot free enough, the guard says so and fires a flow trigger so the user can shed other loads (EV, boiler) in flows.

## 10. Price, savings

- **Price type**: Spot (area NO1–NO5, VAT %) from hvakosterstrommen.no (15- or 60-minute slots; today's prices, tomorrow's after 13:00) or Fixed (default **0.50 NOK/kWh incl. VAT = Norgespris**).
- **Other charges** default **0.2442 NOK/kWh** = Lede's energiledd 14.26 + forbruksavgift 8.91 + Energifondet 1.25 øre, incl. VAT, from 2026-05-01 (editable).
- **Savings estimate** (rough): degrees below the Home setpoint × heat output/40 per °C × time, divided by the heat-pump COP (default 3) for water floors; electric floors count 1:1. Shown for today, 7 days, month, total.

## 11. Settings page

Tabs: **Overview** (house mode with chips, who is home and for how long, outdoor, power gauge, savings, price and power charts, one card per **active** room with temperature → target, a red ▲ "warming up", blue ▼ "cooling down" or green "on target" indicator, mode line and "Why this temperature?"), **Rooms** (status, warming/cooling indicator, mode chips, all room settings incl. the coloured weekday and weekend tables; add rooms), **People** (sources, schedules, exceptions), **Energy** (power limit, tariff table, price, COP, learning), **Climate & timing** (outdoor sensor, curve table + graph, presence timers, window delays, manual-change durations), **Log**, **Setup & backup** (setup guide, time zone, download/restore settings). A setup guide runs on first start (rooms, people, price, meter). The log records **only changes of a room's set temperature and why**; it can be downloaded as CSV (Homey time zone). Tabs open instantly and refresh in the background; "Why" details stay open across refreshes.

## 12. Flow cards

Triggers: house mode changed · room changed state or target · starts/stops lowering rooms to save power · heating alone cannot keep under the limit · new monthly peak.
Conditions: house is home/away/holiday · room is in a state · lowering rooms to save power · power price level is cheap/normal/expensive. (A hidden legacy card `dry_run` remains and always answers "no".)
Actions: set house mode [for hours] · set a room's mode [for hours] · preheat a room for an arrival at a time · set a manual person present/absent · set this month's power limit.
Tokens: expected hour average, month peak, limit, sheddable kW.

## 13. Defaults at a glance

Away delay 30 min · holiday after 12 h · "I'm coming home" 6 h · window open/close delay 120 s · window setpoint 12 °C · manual temperature 4 h · mode chip 4 h · boost 4 h · Home 21/19, Away 17, Holiday 12 · power limit 10 kW (Nov–Mar) / 5 kW · buffer 10 % · price Fixed 0.50 NOK/kWh · other charges 0.2442 NOK/kWh · heat-pump COP 3. Old untouched defaults are migrated once (limits, setpoints, override durations, window delays, other charges).

## 14. Built and later removed

- **Dry-run mode** (removed: Heatmind is active as soon as it is installed and a room is enabled).
- **Direct valve control** of water-floor relays (removed: only target temperatures are set).
- **Humidity guard**, **"motion in several rooms means someone is home"**, per-room "motion keeps home temperature" and "also keep Home while someone is home" options, per-thermostat heating-type override, per-room price-shifting opt-in, separate COP for electric floors, drop-detection checkbox, hourly Away/Holiday grids.

## 15. Known limits and next steps

- Not yet verified on hardware: whether lowering water-floor rooms reduces heat-pump power as modelled (the effect delay and the plant-power option are the tuning knobs); the learning signals for every thermostat family; the exact `homey-api` behaviour on all device types.
- Heatmind's drivers (`room`, `house`) are registered and ready on the Homey, but they may not show in the mobile app's "Add device" list until the Homey app is closed fully and reopened (or the web app is used). Control does not depend on them.
- Housekeeping the tooling denied: `lib/control/valves.ts` (empty), `test/valves.test.ts` (now the drop-detector tests), `.homeycompose/capabilities/heatmind_active.json` (unused) and the hidden `dry_run` flow card can be deleted by hand.
- Adding devices: the mobile app search for "Heatmind" returned no units for the owner although Homey reports both drivers as ready and structured like other apps' drivers; the room and house devices are optional.
- Phase ideas not built: a chart of outdoor temperature over time, other loads (EV, boiler) as controlled loads, additional DSO tariff presets, real store artwork, store submission.
