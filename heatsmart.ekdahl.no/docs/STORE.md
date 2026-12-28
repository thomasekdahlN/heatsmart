# Store listing and review notes

## Listing

**Name:** HeatSmart
**Tagline:** Heats every room to be warm at the hour you set.
**Categories:** Climate, Energy
**Platform:** Homey Pro (local). Not for Homey Cloud: the app needs `homey:manager:api`.
**Languages:** English, Norwegian and Dutch (settings, runtime texts, flow cards, devices, store text, built-in Help tab). The app follows the language of the Homey; the store texts are `README.txt`, `README.no.txt` and `README.nl.txt`.
**Store text:** `README.txt` (en), `README.no.txt` (no) and `README.nl.txt` (nl): two short paragraphs of plain text, as the App Store guidelines (1.3) ask. No feature list, no technical detail, no URLs. The long description (what makes the app different, the guide, the privacy and permission notes below) is kept in this file, in `README.md` (git) and in the Help tab. If a Homey Community topic is created for the app, link it with `community` in `.homeycompose/app.json`.
**Not published with the app:** `.homeyignore` leaves out the Markdown READMEs, `docs/`, `design/`, `scripts/`, `test/` and the tool configuration.

**What makes it different**

- **Warm at the hour you set, because it learns.** A thermal model per room, fitted continuously from indoor, outdoor and wanted temperature, decides when heating must start. The hour in the table is when the room must *be* warm. A graph per room shows the model against reality. Quick heating types (panel, air-to-air, thin cables, stove) are never planned slower than 3 × their starting warm-up.
- **It shows its working.** Each room's temperature is a sum (plan, weather, price, power limit, result) under "Why this temperature?", and the Log says why every change was made.
- **Capacity tariff guard (kapasitetsledd) with a fixed, fair order.** Rooms nobody is in, then the hot water tank, then rooms by how long they keep their heat (a water floor in concrete first); restored in the opposite order.
- **Hot water is protected.** The tank is never off longer than a configurable limit (default 4 hours) and stays on at least as long as it was off. Every switch off and on is explained and logged with the house's power.
- **Presence that fits real families.** We recommend the Smart Presence app (one presence device per person) for detecting who is home; Homey users or manual people also work; visits on a pattern (for example every other week) with a preview; rooms follow the house, people or motion.
- **Uses the sun.** A direction per room (compass point) lets the room model learn how much sunshine warms it; an hourly sun forecast then shortens preheating and eases the heat when the sun will do the work. Fetched at most every 6 hours; if it is down the app runs without it and tells the user.
- **Spot price aware.** Stores heat in rooms with heavy floors when power is cheap and coasts when it is expensive.
- **Open windows with or without a sensor**, judged against the room's own learned cooling.
- **Follows Homey.** New thermostats and sensors in a room are added automatically, a new thermostat in an uncontrolled zone makes it a room, and a room whose thermostat is swapped keeps its settings and learning; removed devices disappear.
- **Looks after water-heated floors and radiators.** Warns when a valve looks stuck, and opens valves that have not moved for a week (summer), logged with why.
- **Holiday holds one fixed temperature**, whatever the weather, price, sun, power guard, windows or a turned thermostat; a given arrival date warms the house in time.
- **Stays out of the way.** Only the wanted temperature is set; manual changes win for a limited time (a value outside the room's limits after a device restart is not taken for one); a room can be taken out at any time and gets its original setting back.

## Why `homey:manager:geolocation` is required

Only to read the Homey's own location (latitude and longitude, as set in Homey's settings), which is needed for the weather request to MET Norway and the sun forecast request to Open-Meteo (coordinates rounded to 2 decimals) and for working out where the sun is. Nothing else is read from the location, and it is not stored.

## Why `homey:manager:api` is required

HeatSmart does not own the thermostats, sensors and meters it uses; they belong to other apps. The permission is used to:

1. list zones, devices and users, so the setup guide can suggest rooms and sensors (read);
2. read capabilities: `target_temperature`, `measure_temperature`, `alarm_contact`, `alarm_motion`, `measure_power`, `presence`, user `present`;
3. write `target_temperature` on the thermostats the user has enabled.

Nothing is sent outside the Homey except the MET weather request (approximate coordinates rounded to 2 decimals, with an app User-Agent), the sun forecast request to Open-Meteo (coordinates rounded to 2 decimals, only when a room has a direction, at most once every 6 hours) and the public price request to hvakosterstrommen.no (price area only).

## Safety behaviour reviewers may ask about

- HeatSmart only controls the rooms the user has added and enabled; a room can be switched off at any time, which restores its thermostat's original setpoint.
- Writes are rounded to the device step and kept to a minimum for battery-powered thermostats: a change of state or a manual value is sent at once; a small drift of the wanted temperature waits until it is at least 0.4 °C away from the thermostat's value and 30 minutes have passed since the last write (changes of 1 °C or more never wait); a value the thermostat did not take is not repeated for 2 hours; an unreachable thermostat is left alone for 5 minutes.
- Manual changes on a thermostat always win for a bounded time.
- A thermostat's original setpoint is restored when a room is disabled or removed, and when a single thermostat is switched off in a room or taken out of it. The app cannot tell an uninstall from a restart, so rooms should be removed before uninstalling; the Help says so.
- The app writes only `target_temperature` (thermostats) and `onoff` (the hot water switch); the gateway refuses anything else, and a write to a device that does not answer is given up on after 15 s.
- Learning keeps a sliding month of 5-minute readings per room (a few hundred kilobytes) plus four months of hourly summaries, all in the app's own storage on the Homey, and trusts its own model only after a month of data.
- HeatSmart only sets target temperatures: electric and water-floor thermostats stay in charge of heating.
- Capacity shedding never lowers rooms in manual, boost or Always on mode or with an open window, and never below the room minimum. Always on (a choice under "When should this room be heated?") has no smartness at all: no preheating, weather curve, sun, price shifting, open-window rule or power guard; only the Home calendar of the day, a temperature set by hand and the room's minimum and maximum.

## Test notes

1. Open the app settings and follow the setup guide, then, if wanted, add the HeatSmart house device and the House, Coming home, Today's calendar and Rooms widgets to a dashboard.
2. Look at the Overview in the app settings to see what each room is set to and why.
3. Flow ideas: see README.md.

## Images

Drawn in `design/*.svg` and rendered with `node scripts/graphics.mjs`: app images 1000×700, 500×350 and 250×175; device images 1000, 500 and 75 pixels square on a transparent background (a house for the house device, no text); widget previews are drawn from `design/widget-*.html` with Chrome; icons are white SVG glyphs on the brand colour #F2704B, and each driver has its own icon, different from the app icon (guidelines 1.4 and 1.6).
