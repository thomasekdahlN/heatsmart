# Store listing and review notes

## Listing

**Name:** HeatSmart
**Tagline:** Smart room-by-room heating that saves energy and explains every decision.
**Categories:** Climate, Energy
**Platform:** Homey Pro (local). Not for Homey Cloud: the app needs `homey:manager:api`.

**Short description (en):** HeatSmart sits on top of the thermostats you already have and decides the right temperature for every room, hour by hour.

**Features**

- Knows who is home and for how long (Homey users, Smart Presence devices, manual people), with weekly or odd/even-week schedules for arrivals and departures.
- Per-room rules: whenever the house is occupied, specific people, a minimum number of people, or motion.
- Away and holiday setbacks, a one-tap "I'm coming home", and preheating before expected arrivals.
- Outdoor-temperature curve, seasonal shift and warm-day relaxation (MET Norway forecast as fallback).
- Open windows and doors lowered automatically (contact sensors, or a drop detector for rooms without them).
- Norwegian capacity tariff guard: keeps the hourly average below a monthly kW limit by lowering rooms briefly and fairly.
- Spot or fixed price. Stores heat in cheap hours and coasts through expensive hours automatically in rooms with high heat storage.
- Learns how fast each room heats and cools.
- Every room explains why it has its temperature.

## Why `homey:manager:api` is required

HeatSmart does not own the thermostats, sensors and meters it uses; they belong to other apps. The permission is used to:

1. list zones, devices and users, so the setup guide can suggest rooms and sensors (read);
2. read capabilities: `target_temperature`, `measure_temperature`, `alarm_contact`, `alarm_motion`, `measure_power`, `presence`, user `present`;
3. write `target_temperature` on the thermostats the user has enabled.

Nothing is sent outside the Homey except the MET weather request (approximate coordinates rounded to 3 decimals, with an app User-Agent) and the public price request to hvakosterstrommen.no (price area only).

## Safety behaviour reviewers may ask about

- HeatSmart only controls the rooms the user has added and enabled; a room can be switched off at any time, which restores its thermostat's original setpoint.
- Writes are rounded to the device step, rate-limited (10 min) and use 0.5 °C hysteresis.
- Manual changes on a thermostat or on the room tile always win for a bounded time.
- A thermostat's original setpoint is restored when a room is disabled or removed.
- HeatSmart only sets target temperatures: electric and water-floor thermostats stay in charge of heating.
- Capacity shedding never lowers rooms in manual or boost mode or with an open window, and never below the room minimum.

## Test notes

1. Open the app settings and follow the setup guide, then add the HeatSmart house device and room devices.
2. Look at the Overview in the app settings to see what each room is set to and why.
3. Flow ideas: see README.md.

## Images

Drawn in `design/*.svg` and rendered with `node scripts/graphics.mjs`: app images 1000×700, 500×350 and 250×175; device images 1000, 500 and 75 pixels square; icons are white SVG glyphs on the brand colour #F2704B.
