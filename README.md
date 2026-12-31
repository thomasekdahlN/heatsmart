<div align="center">

<img src="heatsmart.ekdahl.no/assets/images/large.png" alt="HeatSmart" width="520">

# HeatSmart

### Every room warm at the hour you choose

Smart heating for Homey Pro that learns your rooms, follows your family,<br>
watches your power limit and explains every decision.

[![Validate](https://github.com/thomasekdahlN/homey-heatsmart/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/thomasekdahlN/homey-heatsmart/actions/workflows/validate.yml)
![Version](https://img.shields.io/badge/version-2.5.2-F2704B)
![Homey Pro](https://img.shields.io/badge/Homey_Pro-%E2%89%A5_12.4.0-00A94F)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Languages](https://img.shields.io/badge/languages-EN_·_NO_·_NL-555)
[![License](https://img.shields.io/badge/license-Thank--You_1.0-8A2BE2)](LICENSE)

[**Screenshots**](#screenshots) · [**Install**](#install) · [**How it works**](#how-it-works) · [**Architecture**](#architecture) · [**User guide**](heatsmart.ekdahl.no/README.md)

</div>

---

HeatSmart sits on top of the thermostats you already have. It does not just *start* heating at 06:00. It makes the room **warm by 06:00**, because it has learned how long that room takes.

> [!NOTE]
> HeatSmart is not yet in the Homey App Store. You [install it from source](#install).

## Screenshots

These are the app's own settings pages, filled with made-up demo data.

| Overview | Rooms, with the reason for each temperature |
|---|---|
| <img src="docs/screenshots/overview.png" alt="Overview page with house mode, who is home and coming home" width="420"> | <img src="docs/screenshots/rooms-explained.png" alt="Room cards, one opened to show how its temperature is worked out" width="420"> |

| A room's last 24 hours | Spot price and hourly power |
|---|---|
| <img src="docs/screenshots/room-graph.png" alt="Graph of room, target and outdoor temperature" width="420"> | <img src="docs/screenshots/price-and-power.png" alt="Charts of power price and hourly power use" width="420"> |

<p align="center"><img src="docs/screenshots/energy.png" alt="Energy page with power meters and the limit for each month" width="520"></p>

## What makes it different

| | |
|---|---|
| ⏰ **Warm on time** | Each room gets its own thermal model, so preheating starts early enough for that room. |
| 🔍 **Shows its working** | Every temperature is a sum, such as *Home plan 21° − 0.9° (mild weather) = 20.1°C*, and the log says why. |
| ⚡ **Fair power guard** | Empty rooms are lowered first, then the hot water tank, then rooms by how long they keep their heat. |
| 🤝 **Stays out of the way** | It only sets the target temperature. Your thermostats stay in charge, and your manual changes win for a few hours. |

## Features

<details>
<summary><b>🏠 Rooms and temperatures</b></summary>

- A room is a Homey zone with at least one thermostat in it.
- A temperature for every hour of the day, in calendars you assign to days of the week. The hour is when the room should **be** at that temperature.
- Three levels for an empty house: **Away** (a few hours), **Trip** (a day or two) and **Holiday** (one fixed temperature).
- Each room follows the house, specific people, at least N people, motion, or **Always on**.
- Minimum, maximum and open-window temperature per room, and a lowest temperature for the whole house.
- Use another day's calendar on one date, for a weekday you spend at home.

</details>


<details>
<summary><b>👨‍👩‍👧 People and arrivals</b></summary>

- Presence from a presence device (the Smart Presence app is recommended), a Homey user, or set by hand.
- Visits on a pattern (every week, odd weeks or even weeks), for example for children who live in two homes.
- Tell it when you are coming home, from the settings, a widget or a flow. Rooms are warm in time.

</details>


<details>
<summary><b>🧠 Learning and preheating</b></summary>

- One model per room, fitted over a sliding month of indoor, wanted and outdoor temperature.
- Starting values for the room's heating type are used until the model has a month of data and has proved itself.
- Every preheat is checked afterwards, and the next one starts earlier or later.
- Graphs compare the model with what really happened.
- Give a room a power meter and it learns how hard the heating really works.

</details>


<details>
<summary><b>💰 Saving energy and money</b></summary>

- **Power limit guard:** reads your meter every 15 seconds and lowers load before the hour passes your limit.
- **Hot water tank:** switched off for a while when needed, never longer than you allow, and then on for at least as long as it was off.
- **Spot price** (NO1 to NO5) or a fixed price. Heavy floors store heat when power is cheap.
- **Sun:** tell it which way the windows face and it learns how much the sun warms the room.
- Estimated savings, with heat pump efficiency by outdoor temperature.

</details>


<details>
<summary><b>🛠️ Looking after the house</b></summary>

- Open windows are found with a contact sensor, or from a sudden temperature fall without one.
- Warns when a valve on water-heated floors or radiators looks stuck.
- Exercises valves that have not been used for a week, so they do not seize.
- Follows Homey when thermostats and sensors are added, moved, replaced or removed.
- Reports thermostats and sensors that stop responding.

</details>


<details>
<summary><b>📊 Seeing what happens</b></summary>

- An overview with every room, the reason for its temperature and the power situation.
- A log of every change and why, exportable as CSV together with the room and sun history.
- Backup and restore of your settings.

</details>

## Requirements

- A **Homey Pro** with firmware **12.4.0** or later. Homey Cloud is not supported.
- At least one thermostat, physical or virtual, placed in a Homey zone.
- Optional: a whole-house power meter (needed for the power limit guard), window and motion sensors, presence devices, and a switch for the hot water tank.

## Install

You need [Node.js](https://nodejs.org) 22 or later and the Homey CLI.

```bash
npm install --global homey
```

```bash
git clone https://github.com/thomasekdahlN/homey-heatsmart.git
```

```bash
cd homey-heatsmart/heatsmart.ekdahl.no
```

```bash
npm ci
```

```bash
homey login
```

```bash
homey app install
```

## Getting started

HeatSmart **starts controlling every enabled room as soon as it is installed and set up**. There is no dry-run mode.

1. Open the app's settings and follow the setup guide. It lists your zones with thermostats, your people and your energy meter.
2. Check each room's heating type, rule and temperatures.
3. Look at the **Overview** to see what each room is set to and why.
4. Optionally add the **HeatSmart house** device and the dashboard widgets.

The full explanation is on the **Help** tab in the settings.

## Heating types

The heating type gives a room its starting values until HeatSmart has learned the room.

| Heating type | Hours to gain 2 °C at 0 °C outside |
|---|---|
| Electric panel heater | 0.6 |
| Air-to-air heat pump | 0.5 |
| Electric floor heating under parquet or laminate | 0.75 |
| Fireplace or stove controlled by Homey | 0.75 |
| Water radiators | 1.25 |
| Electric floor heating in concrete or tile | 1.5 |
| Other | 1.5 |
| Water floor heating in a wooden floor | 2.5 |
| Water floor heating in concrete | 5 |

## Flow cards and widgets

**Triggers** include house mode changes, someone coming or leaving, preheating starting, a stuck valve, power lowering starting or stopping, and a new monthly peak.

**Conditions** include the house mode, a room's state or mode, an expected arrival and the price level.

**Actions** include setting the house or room mode, saying when you are coming home, preheating a room and setting this month's power limit.

Examples:

- When your phone enters a geofence, set the house to home.
- When heating alone cannot keep under the power limit, turn the car charger down.
- From a calendar flow, preheat the kids' room for Friday at 16:00.

**Dashboard widgets:** House, Coming home, Today's calendar and Rooms.

## Architecture

HeatSmart is one app running on the Homey Pro. A **Director** ties the parts together, and a single **DeviceGateway** is the only way to other devices.

```mermaid
flowchart TB
  subgraph UI["What you see"]
    SET["Settings pages"]
    WID["Dashboard widgets"]
    FLOW["Flow cards"]
    DEV["House device"]
  end
  subgraph APP["HeatSmart on Homey Pro"]
    DIR["Director"]
    ROOMS["Rooms and decision pipeline"]
    PEOPLE["Presence"]
    GUARD["Power limit guard"]
    LEARN["Room models"]
    DATA["Weather, sun and price services"]
    GW["DeviceGateway"]
    STORE[("Settings and learned data")]
  end
  subgraph HOME["Your home"]
    TH["Thermostats"]
    SENS["Sensors and power meter"]
    TANK["Hot water tank switch"]
  end
  NET["MET Norway, Open-Meteo,<br/>hvakosterstrommen.no"]
  UI <--> DIR
  DIR --> ROOMS
  DIR --> PEOPLE
  DIR <--> GUARD
  DIR <--> LEARN
  DIR <--> DATA
  DIR --> STORE
  DATA <--> NET
  ROOMS --> GW
  GUARD --> GW
  SENS --> GW
  GW --> TH
  GW --> TANK
  TH --> GW
```

| Part | Job | Code |
|---|---|---|
| Director | Runs a round every minute and on events | `lib/Director.ts` |
| Rooms and pipeline | Decides each room's temperature and the reasons | `lib/director/rooms.ts`, `lib/engine` |
| Presence | Who is home, visits and arrivals | `lib/presence`, `lib/director/presence.ts` |
| Power limit guard | Keeps the hour under your limit | `lib/capacity` |
| Room models | Learns how each room heats and cools | `lib/learning` |
| Weather, sun and price | Fetches forecasts and prices | `lib/climate`, `lib/solar`, `lib/price` |
| DeviceGateway | Reads devices, writes setpoints and the tank switch | `lib/gateway` |

## How it works

### One round

A round runs every minute, and when a device changes.

```mermaid
sequenceDiagram
  participant G as Devices
  participant D as Director
  participant P as Pipeline
  participant T as Thermostats
  D->>G: Read temperatures, sensors and people
  G-->>D: Current values
  loop Every enabled room
    D->>P: Room, people, weather, price, model
    P-->>D: Target temperature and reasons
  end
  D->>T: Write targets that need to change
  D->>D: Log changes and save a learning sample
```

### How a room's temperature is decided

```mermaid
flowchart TD
  A["Who the room follows:<br/>house, people, motion or always on"] --> B["A mode you chose on the room"]
  B --> C["Base temperature from the calendar,<br/>or the away, trip or holiday level"]
  C --> D["Preheat for an arrival<br/>or a warmer hour ahead"]
  D --> E["Weather and season"]
  E --> F["Spot price"]
  F --> G["Open window"]
  G --> H["Power limit guard"]
  H --> I["Temperature set by hand"]
  I --> J["Room minimum and maximum"]
  J --> K["Target temperature and explanation"]
```

Not every step applies to every room. Holiday and Always on skip most of them.

### Learning and preheating

```mermaid
flowchart LR
  S["Sample every 10 minutes"] --> F["Fit the model every hour"]
  F --> Q{"A month of good data?"}
  Q -- yes --> M["Use the learned model"]
  Q -- no --> H["Use the heating type's<br/>starting values"]
  M --> L["Work out when to start heating"]
  H --> L
  L --> R["Check how long it really took"]
  R -- "earlier or later next time" --> L
```

### Power limit guard

```mermaid
flowchart TD
  T["Read the meter every 15 seconds"] --> P["Estimate the average for this hour"]
  P --> C{"Heading over the limit?"}
  C -- yes --> L["Lower empty rooms, then the tank,<br/>then other rooms"]
  C -- no --> R{"Enough room to bring load back?"}
  R -- yes --> B["Restore one at a time,<br/>in the opposite order"]
  R -- no --> T
  L --> T
  B --> T
```

### Who is home

```mermaid
stateDiagram-v2
  [*] --> Home
  Home --> Away: gone 15 minutes
  Away --> Trip: gone 12 hours
  Trip --> Holiday: gone 36 hours
  Away --> Home: arrives
  Trip --> Home: arrives
  Holiday --> Home: arrives
```

These times are the defaults, and you can change them. The house follows the person who is most present.

The [specification](PLAN.md) has the detailed diagrams.

## Privacy and permissions

HeatSmart runs on your Homey, and its settings and learned data are stored there. It needs no account. It makes these requests to outside services:

| Service | Used for | What is sent |
|---|---|---|
| MET Norway | Weather forecast | Coordinates rounded to 2 decimals |
| Open-Meteo | Sun forecast, only when a room has a window direction | Coordinates rounded to 2 decimals |
| hvakosterstrommen.no | Spot prices | Price area |

As with any web request, the service also sees your IP address. MET Norway, Open-Meteo and the price service get the app's name and this repository's address as User-Agent.

| Permission | Why |
|---|---|
| `homey:manager:api` | Read zones, devices and users, set target temperatures and switch the hot water tank |
| `homey:manager:geolocation` | Read the Homey's location for the weather and sun forecasts |

## Safety and limits

- Only target temperatures and the hot water tank switch are ever written.
- A room you remove or switch off gets its original setpoint back. **Remove rooms before uninstalling**, since the app cannot tell an uninstall from a restart.
- Do not rely on HeatSmart as frost protection or as a safety system. Your thermostats' own limits still matter.
- The power guard tries to stay under the limit but cannot promise it, as other loads can push the hour over.
- Savings and freed power are estimates.
- Water floors react slowly, so lowering one does not reduce power at once.
- Default tariff steps are Lede's prices valid from 2026-05-01. Edit them to match your grid company.

## Development

TypeScript on the Homey Apps SDK v3. All commands run in `heatsmart.ekdahl.no/`.

| Command | What it does |
|---|---|
| `npm run verify` | Type check, lint and unit tests |
| `homey app run --remote` | Run on your Homey with live logs |
| `homey app validate --level publish` | Check against the store requirements |
| `npm run docs` | Copy the user guide into the app READMEs |
| `node scripts/graphics.mjs` | Draw the images (needs Chrome and ImageMagick) |

| Folder | Content |
|---|---|
| `lib/engine` | The decision pipeline, as pure functions |
| `lib/director` | Rooms, presence, heaters, device follow-up and exports |
| `lib/capacity`, `lib/price`, `lib/learning`, `lib/solar`, `lib/presence` | Power guard, prices, room models, sun and people |
| `settings`, `widgets`, `drivers` | Settings page, dashboard widgets and the house device |
| `test` | Unit tests against a fake device gateway |

The logic reaches other devices only through `DeviceGateway`, so the app can be tested without a Homey. Every text must exist in English, Norwegian and Dutch, and the tests check it.

## Documentation

- User guide: [English](heatsmart.ekdahl.no/README.md), [Norsk](heatsmart.ekdahl.no/README.no.md), [Nederlands](heatsmart.ekdahl.no/README.nl.md)
- [Specification as built, with diagrams](PLAN.md)
- [Release notes for 2.0.0](heatsmart.ekdahl.no/docs/RELEASE-NOTES-2.0.0.md)

## License

Free to use under the [HeatSmart Thank-You License](LICENSE). Two asks, for people and AI alike: thank Thomas Ekdahl for the contribution, and [tell me what you use it for or what it inspired](https://github.com/thomasekdahlN/homey-heatsmart/issues).

---

<div align="center">

Made by <b>Thomas Ekdahl</b> · If HeatSmart helps or inspires you, <a href="https://github.com/thomasekdahlN/homey-heatsmart/issues">say hello</a> ⭐

</div>
