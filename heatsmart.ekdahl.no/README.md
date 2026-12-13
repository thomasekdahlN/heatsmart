# HeatSmart

Heating for Homey Pro that makes every room warm **at the hour you choose**, not just start warming then. HeatSmart sits on top of the thermostats you already have, learns how fast each room heats and cools, follows who is home, works to keep the house under your monthly power limit (the Norwegian capacity tariff, "kapasitetsledd") and explains every decision.

## What makes it different

- **Warm on time, because it learns.** Every room gets its own thermal model, fitted from the room's temperature, the wanted temperature and the outdoor temperature over a sliding month. A room uses the starting values of its heating type until it has a month of its own data, and the room settings show how far it has come. The hour in the table is when the room must *be* warm: HeatSmart starts early enough, and once a preheat has started it is kept until its time, so the thermostat is not turned down and up again on the way. A graph on each room shows the model against reality, so you can check it.
- **It shows its working.** Every room shows its temperature as a sum, for example *Home plan 21° − 0.9° (mild weather) = 20.1°C*, under "Why this temperature?", and the Log says why every change was made.
- **It uses the sun.** Tell it which way a room's windows face and it learns how much sunshine warms that room, then uses an hourly sun forecast to start heating later or ease off when the sun is about to do the work. The forecast is fetched at most every 6 hours, and if it is down HeatSmart simply runs without it and tells you.
- **A power guard that is fair to your comfort.** When the hour is heading over the limit it lowers rooms nobody is in first, then switches off the **hot water tank**, then lowers rooms by how long they keep their heat, longest first, and brings everything back in the opposite order. The tank always gets hot water: it is never off longer than you allow, and it stays on at least as long as it was off.
- **It knows who is home.** We recommend the **Smart Presence** app for detecting it; Homey users, presence devices or people set by hand also work. It has a house mode (Home, and three levels for when nobody is home: Away, Trip, Holiday, each a number of degrees below the comfort temperature) and **visits on a pattern**, such as every other week for children who live in two homes, with a preview. Rooms can follow the house, specific people or motion.
- **Smart with the power price.** Stores heat in rooms with heavy floors when spot power is cheap and coasts when it is expensive, and estimates what you save.
- **Open windows, with or without a sensor.** Rooms without a window sensor detect a sudden temperature fall, judged against the room's own learned cooling, and the Log says how big the fall was.
- **It follows Homey.** A new thermostat or sensor in a room is added automatically and removed devices disappear from the rooms.
- **It stays out of the way.** HeatSmart only sets the wanted temperature, so your thermostats stay in charge of heating. HeatSmart notices a change made by hand, on the thermostat, in Homey or from a flow, and leaves it alone for a few hours (you set how long). A thermostat that only falls back to its old value after HeatSmart's command is not mistaken for you: the command is sent again. A room can be taken out at any time to get its original setting back.
- **A Help tab** in the settings and this README (English, Norwegian and Dutch) describe all of it.

## Quick start

1. Install the app and open its settings. The setup guide lists your zones with thermostats, your people and your energy meter.
2. Add the **HeatSmart house** device and a **Room** device for each room (Devices > Add device > HeatSmart).
3. HeatSmart controls every enabled room as soon as the app is installed. The Overview shows what each room is set to and why.

## User guide

The same text is on the **Help** tab in the settings (Norwegian version: [README.no.md](README.no.md), Dutch version: [README.nl.md](README.nl.md)). It is written in `lib/help.ts`; `npm run docs` copies it here.

<!-- guide:start -->

### How HeatSmart works

HeatSmart sits on top of the thermostats you already have and only sets their **target temperature**. It never switches heating on or off itself, with one exception: the heating element of a hot water tank, which it can switch off for a while to keep the house under the power limit (see "Hot water tank"). Every minute (and whenever something changes) it works out the right temperature for every room and explains why.

The wanted temperature starts from who is home, the room's own table for the hour of the day and the weather, and is then adjusted for preheating before an arrival, cheap or expensive power, open windows, the power limit and anything you set by hand.

HeatSmart only heats. If a room is warmer than wanted, it simply does not heat it and says so; there is no cooling.

HeatSmart sends as few commands to a thermostat as it can, because many thermostats run on batteries and every command costs a little. A **change of state** (someone arrives or leaves, preheating starts, a window opens, the power limit steps in) and a **value you set yourself** are sent at once. When the wanted temperature only drifts a little inside the same state (the weather, the sun or the price moving it), it is held back until it differs by at least **0.4 °C** from what the thermostat holds and **30 minutes** have passed since the last command. A change of **1 °C or more**, such as the next hour of the table, never waits. The value is rounded to the thermostat's own step, a value the thermostat did not take (for example because it only accepts whole degrees) is not repeated for **2 hours**, and a thermostat that does not answer is left alone for 5 minutes. So a thermostat can differ by a few tenths of a degree from the number under "Why this temperature?" without anything being wrong.

Under "Why this temperature?" the temperature is worked out as a **sum**, one line per step: the plan from the table, then what the weather, price, power limit or a window added or took away, and the result that is set on the thermostat. Mild weather lowers the plan and cold weather raises it, following the weather curve under Setup. The plan is named after what decided it: **Home plan**, **Away plan**, **Holiday plan**, or **Motion plan** for a room that follows motion (Away plan, no motion when there is none). Only what the sum does not already say is listed besides it, for example who is home for a room that follows people, a house mode you set yourself, or a mode you chose on the room.

The **Overview** starts with three cards: **Mode** (the five choices and what Auto has picked), **Who is home** and **Coming home** (pick a date and time, and who; Set and Clear). Then it shows the power situation, savings and the hot water tank (state and why), one card for every room with the temperature now, the wanted temperature and a short reason. Open "Why this temperature?" for the full chain.

### People and the house mode

Everyone you add under People counts for the house. A person gets their presence from a **Homey user**, a **presence device** (for example Smart Presence) or is **manual** (set on the People tab or from a flow, and it stays as set). **We recommend the Smart Presence app** (from the Homey App Store) to detect who is home: it makes one presence device per person, which HeatSmart reads directly together with when the person was last seen. A Homey user also works, but a presence device is the more reliable source. Smart Presence is slow to say that somebody has left, which is why the default "away after" time is only a quarter of an hour.

A person who leaves counts as home for the "away after" time (default 0.25 h) so a short trip does not matter, then as **away** (a few hours: work, school). After the "trip after" time (default 12 h) they count as on a **trip** (a day or two), and after the "holiday after" time (default 36 h) as on **holiday**. A person whose source has not given a reading is left out and marked.

**House mode** is the most present person: Home beats Away beats Trip beats Holiday. With nobody added, the house counts as home.

The house buttons on the Overview let you decide yourself. Home lasts the configured number of hours (default 6) and ends when someone arrives; Away, Trip and Holiday last until you change them. Auto hands the decision back to the people. A filled button is your choice; an outlined button is what Auto has picked.

### Visits: arrival and departure times

Add a visit to a person when they come and go on a pattern, for example children who are with you every other week. A visit has an arrival (weekday and time) and a departure (weekday and time), and which weeks it applies to: every week, odd weeks or even weeks. The week number is the ISO week of the arrival.

The departure is the first matching weekday and time after the arrival. Arriving Sunday 19:00 in odd weeks and leaving Sunday 19:00 means a stay that lasts exactly one week. The page shows the coming visits so you can check the pattern.

Date exceptions add or remove presence for a period (for example a holiday week).

Visits are used to **preheat** the rooms that follow the person before the arrival. Presence itself always comes from the source.

### Telling HeatSmart when you are coming home

When you know when you will be home, for example from a holiday, tell HeatSmart. Every room that follows the house and is set back (Away, Trip or Holiday) then stays at its level until it has to start heating, and starts early enough to be warm at that time (at most 48 hours ahead, worked out for each room from what HeatSmart has learned about it). **The moment you give a time, everyone who is away counts as on holiday until then** (all rooms go to the Holiday level at once, without waiting for the Trip and Holiday times), and the log says why: "Home again Fri 18:00: Holiday until then". If you name who is coming, only that person counts as on holiday. The time is forgotten when someone comes home, or 2 hours after it, and the rooms go back to the level they had. There are four easy ways to give it:

- **Overview:** the card "Coming home": pick a date and time (and who, if you like) and press Set. Clear removes it.
- **Dashboard widget:** the widget **Coming home** from HeatSmart: buttons to step the day (−7, −1, +1, +7 days) and the time (whole hours: −6, −1, +1, +6), buttons for who is coming, and a Set button that shows what will be set. It has quick buttons (tomorrow 18:00, in 3 days, in a week) and a clear button, and it shows the time that is set. No list or calendar of the phone is used, so what you chose is always on the screen.
- **Flow cards:** "I am home on [date] at [time]", or "I am home [text]" that reads text such as 18:00, fri 18:00, tomorrow 7:00, 20.12 18:00, 2026-12-20 18:00, in 3 days or in 40 min (Norwegian and Dutch words such as fredag, i morgen, vrijdag and morgen work too; a date without a time means 12:00). "Forget the expected arrival" removes it, and the condition "An arrival is expected" tells whether one is set. The text card takes a token, so the answer of a question or the start of a calendar event can go straight into it.
- **Homey asks you** (Homey Pro, firmware 12.10 or later): make an Advanced Flow that starts with the trigger "The house mode changed", with the conditions "House is on a trip" and "An arrival is not expected", then the card Mobile, "Ask a question" with the text "When are you home?", and last "I am home [text]" with the answer as its text. Homey then asks on your phone when the house has been empty for as long as the Trip level begins (default 12 hours), and you answer with for example "fri 18:00". If you do not answer, nothing changes.
**Which rooms preheat.** Rooms that follow the house do. A room for **specific people** does only when you say who is coming (the "who" choice on the Overview and in the widget, or the optional person on the flow cards): the rooms of that person then preheat too, and without a name they keep to their own schedule, since HeatSmart does not know who is coming. Rooms for **at least N people** and **motion rooms** are left out: one arrival does not say how many come, and a motion room is warmed by someone walking in. **Always on** rooms are not set back at all.

The room stays at Trip or Holiday until the preheat has to begin, so the days away cost the least possible. Without a time the rooms start heating when someone comes home, as before.

### Rooms and who they follow

A room is a Homey zone with at least one thermostat placed directly in it. Add rooms under Rooms with **Add room**; The unlink icon (a broken chain) at the bottom of a room's settings (tap it again to confirm) stops HeatSmart controlling the room and gives the thermostat its original temperature back, and the settings are kept if you add it again. Under **Room temperature** a room uses its thermostat (listed by its own name, the default) or a separate temperature sensor in the room; the sensors are listed by name. Before you uninstall the app, remove the rooms (or switch them off): HeatSmart cannot tell an uninstall from a restart, so a thermostat that is lowered at that moment (an open window, the power limit) would otherwise stay at the lowered temperature. The same goes for a thermostat you switch off in a room: it gets its own temperature back at once.

Each room follows one rule: the house (default), specific people, at least N people, **motion in the room**, or **Always on** (the Home calendar of the day whoever is home, nothing smart; see Temperatures). With **specific people** the room is Home when at least one of the chosen people is home; with **at least N people** it is Home when N or more of all the people are home. When that is not the case the room is Away, or Holiday after a long absence; there is nothing to set for it. With the motion rule the room is Home while there is motion (plus a hold time) and Away otherwise, but motion never overrides the house: when nobody is home the room follows the house.

A motion sensor that has reported motion for more than 30 minutes without letting go is treated as stuck. It is ignored, and for a room that follows motion it is marked with a warning on the Overview and in the room settings, so you know which sensor to look at. Sensors that are not used are not reported.

### Temperatures

**Home** has a temperature for each hour of the day in a **calendar**. Every room starts with two: one for weekdays (Mon–Fri) and one for the weekend (Sat–Sun). You can add more calendars (for example a separate Friday or a home-office Wednesday): tick the days of the week each calendar applies to (a trash icon next to a calendar removes it). A day can be in one calendar only, so ticking it in another calendar moves it there. A day that is in no calendar uses the first one. **The hour in the table is when the room should be at that temperature, not when heating starts**: HeatSmart starts heating early enough to be there on time. The colours run from the coldest hour (blue) to the warmest (red). Defaults: Home 21 °C by day and 19 °C at night.

When nobody is home there are three levels: **Away** (a few hours: work, school), **Trip** (a day or two) and **Holiday** (longer). **Away and Trip are a number of degrees below the Home calendar of that hour**, so the night stays lower than the day and the room never strays far from what you want. **Holiday is one fixed temperature**, day and night. The reason for the difference: on a short absence nobody says when they are back, and a room that has been let down far takes hours to warm up again, a water floor most of all, so a level that follows the calendar a little lower lets the room be warm soon after you walk in. On a long absence there is nothing to gain from following the calendar up and down every day, only heat to lose, so the room is held still at one low temperature; give the arrival date (Coming home, see below) and HeatSmart warms the house up in time for when you are back. The defaults are −1 and −2 °C for Away and Trip and 16 °C for Holiday, so with Home at 21 °C by day and 19 °C at night Away is 20 and 18 and Trip 19 and 17. The times when Trip and Holiday begin are set under Setup (12 and 36 hours). When HeatSmart does not know when someone is coming home it never sets a room back for Away by more than the room can recover within 4 hours at full heating (worked out from what it has learned about the room; under each level the room settings show how long the room takes to warm up again from that level when it is 0 °C outside, a good rule of thumb, and the Why list says when the limit applies). When the arrival is known (a flow, the Coming home widget or a visit schedule) the room is preheated in time from every level. Earlier settings were converted once: before version 1.3.0 Away and Holiday were temperatures, and Away became degrees below the Home calendar (measured against its weekly average) while Trip got the middle of the two; before version 2.1 Holiday was degrees below the Home calendar too, and it became the temperature that gave on average (the weekly average of the Home calendar minus the setback, to the half degree), which you can adjust.

**Another day's calendar** is for a weekday you are home anyway, on holiday at home or working from home: the whole house then follows the Home calendar of the day you pick, for example Saturday's, on that date only. At midnight the normal week is back by itself. Set it on the dashboard or in the Coming home widget (pick the day, then whose calendar to use), or with the flow card "Set the house on [date] to use the [day] calendar"; it can also be set for days ahead, one date at a time. Everything else goes on as usual: who is home, the away levels, the weather, sun, price and the power limit. Set it the day before and a slow room (a water floor) is warm by the Saturday time in the morning, because the preheat looks ahead into the calendar of that date.

Each room has a minimum and maximum, and a temperature used while a window is open. Above all of them is the house's **lowest temperature** (Setup, default 10 °C): no room is ever set lower, whatever HeatSmart works out (an away level, an open window, the power guard, the price or the sun), and it also beats a room minimum that is lower. Lower it only if a room really should be colder.

**Always on** is a choice for any room under **When should this room be heated?** in the room settings (next to "Whenever the house is occupied", "When specific people are home" and the others). The room then follows the Home calendar of the day, **whoever is home**, and **nothing else: there is no smartness in this rule at all**. There is no preheating, no weather curve, no sun, no price shifting, no open-window rule (a window opened in the room changes nothing) and no power guard (the room is never lowered to stay under the limit, and the guard does not count on it). What still applies is what you do yourself and the room's own limits: a temperature set by hand on the thermostat wins for its hours, a mode button you press on the room (Home, Away, Trip, Holiday, Boost) wins for its hours like for every rule, and the room's minimum and maximum hold. It is a setting of the room, not a button: it stays until you choose another rule.

The **weather curve** (Setup) raises the wanted temperature when it is cold outside and lowers it when it is mild, using the smoothed outdoor temperature. The seasonal shift follows the 7-day mean. Away, Trip, Holiday, Boost and Always on are not changed by the weather (nor Away, Trip and Holiday by the sun): the weather and the sun only move the Home temperature; Away and Trip are taken off that, and Holiday stays at its own temperature.

The outdoor temperature comes from the outdoor sensor you pick, with the MET Norway forecast (the data behind Yr) as a reserve when the sensor is missing or older than three hours. The forecast is also used for the warmest temperature of the next ten hours.

### Heating type, preheating and learning

**Heating type** says what heats the room. HeatSmart suggests it from the device (its Homey class, a fan, a valve, a floor sensor) and you can change it in the room settings; a new room is an **electric panel heater** unless something tells otherwise. The type gives the room its starting warm-up and cool-down time, how long the power guard waits before a lowered room draws less, how its heat becomes electricity (for the power limit and the savings), and whether price shifting applies. Only a floor stores heat worth speaking of, so floor heating comes in two kinds: in concrete (or tile on a screed), and in a light floor. For the other kinds, how long the room keeps its heat is down to the house, and HeatSmart learns that. Hours to gain 2 °C with 0 °C outside, until the room has been learned:

- **Electric panel heater**: about 0.6 h. Electricity 1:1.
- **Electric floor heating in concrete or tile** (a bathroom): about 1.5 h. Electricity 1:1.
- **Electric floor heating under parquet or laminate** (thin mats or cables): about 0.75 h. Electricity 1:1.
- **Air-to-air heat pump**: about 0.5 h. Electricity is the heat divided by its COP: about 4 in mild weather, 2 at -15 °C.
- **Water floor heating in concrete**: about 5 h, and it keeps the heat for half a day. Electricity is the heat divided by the heat pump COP, and the power guard waits up to 30 minutes for the pump to follow.
- **Water floor heating in a wooden floor** (on heat spreader plates, common in timber houses): about 2.5 h. Electricity via the heat pump COP.
- **Water radiators**: about 1.25 h. Electricity via the heat pump COP.
- **Fireplace or stove** that Homey controls (pellets, gas or electric): about 0.75 h. It frees no electricity and is never lowered for the power limit, unless you give its power (an electric fireplace). A wood stove that Homey cannot control does not belong in HeatSmart.
- **Other**: about 1.5 h. Electricity 1:1.
These are only the starting point: HeatSmart learns the real values for each room, and once a room has a month of its own data the learned values take over. **A room that keeps its heat** (8 hours or more to lose 2 °C, learned or from its kind, such as a water floor in concrete) stores heat when power is cheap and is lowered first by the power guard.

**Preheating** starts early enough for the room to be at the wanted temperature on time, always and in every room, with nothing to switch on. It applies when someone arrives (from a visit, a flow or "coming home") and when the Home table steps up to a higher temperature, for example from 19 °C at night to 21 °C at 06:00: HeatSmart looks up to 12 hours ahead in the table (48 hours for an arrival) and starts when the room model says the room needs the time that is left, plus 10 % and 15 minutes. The room has to reach the temperature it is really heated to: on a cold day that is the Home temperature plus the weather offset, so it starts earlier. An air-to-air heat pump gives less heat in the cold (about 1 % per degree below 0 °C), and that is counted too. **Every preheat is checked afterwards:** when the room gets there, HeatSmart compares the time it really took with what the model said, and when the time comes and it is not there, the time it would have needed at the pace it kept. Each room keeps a factor from this, and the next preheat starts that much earlier or later (when it differs clearly, by 25 % or more longer or 20 % or more shorter, What the room has learned says so, for example "Preheating starts earlier than the model says: the room has taken 30 % longer the last times"), the way a good thermostat's optimum start learns. A preheat that the power limit held back, that an open window or a temperature set by hand ended, or that stopped warming short of its aim (a thermostat that measures more than the room sensor) is not counted. A slow room (a water floor in concrete) starts earlier than a fast one, and a room that is already warm enough does not start at all. Once a preheat has started it is kept until the time it is for, so the thermostat is not turned down and up again if the room warms faster than expected. But every round it is worked out again from the room temperature now, and when the room model says it need not start for more than an hour yet (the room is warm already, or the preheat started too early), it is let go, the room coasts, and it starts again when the room model says it is needed, so the room does not heat or sit at the comfort temperature for hours before its time; in the last hour it is always kept. The reason says "Preheating for the comfort temperature at 06:00". A room in **Always on** never preheats: it is at the table's temperature at the hour the table says, and not before. While a room waits for its time, its reason says when the preheat starts ("Preheating starts at 14:30 for the arrival at 19:00"). The start differs from room to room, because each room has its own warm-up time: two rooms with the same plan start at different times, a slow water floor early and a quick panel heater or air-to-air heat pump late.

**Learning is always on and part of how every room is controlled; there is nothing to switch.** HeatSmart learns how fast each room warms up and cools down, from the room's own temperature, the wanted temperature and the outdoor temperature, and uses what it learns actively: for the start time of every preheat, for price coasting and for the power guard's estimates. One model per room, dT/dt = H·u − k·(T − outdoor) + S·sun, where T is the room temperature, u whether the room is heating, H how fast it warms at full heat, k how fast it loses heat and S how much the sun warms the room (only for rooms with a direction, see "The sun"). Every ten minutes HeatSmart records the room temperature, the wanted temperature, the outdoor temperature and whether it is heating, and refits the model every hour. The model is fitted on a **sliding month**: the readings of the last 30 days are what the model is fitted on, and newer data counts more (half-life two weeks); the readings are kept for 60 days (30 to 90, under Setup → Room history), so there is more to look back at when something goes wrong. Older readings are squeezed into one summary per hour (temperature, target, outdoor temperature, how much of the hour the heat was on, and the sunlight) and kept for **four months** in a rolling window, together with the hourly sun forecast of the same period. It all stays on your Homey and takes a few megabytes. **A room has to collect a month of data first.** The starting values of the heating type are used until the readings span 28 days and hold at least 48 hours with the heat on (half-hours with the heat on at least half the time, so a quick panel heater that switches on and off counts too) and 48 hours with it off, on at least 10 different days each: a week is one week's weather and habits, and says too little about the room. **Then the model has to prove itself:** it is fitted again without the last week, and that fit has to tell the last week's warming and cooling at least about as well as the starting values do. A model that does not (a sensor that does not see the heating, or a room where something else heats), or that runs into the limits of a believable room, is not used, and the room settings say so. The room settings show how far it has come ("Collecting data: 12 of 28 days"). After that the window keeps sliding and the model follows the room and the seasons. If the last month no longer holds enough of both kinds (a warm summer without heating), the last good model is kept until a month that does replaces it.

The graphs on a room (**Last 24 hours**, and **What the room has learned** over 48 hours) draw these lines:

- **Room** (solid line): the measured temperature.
- **Target** (dashed blue): the temperature HeatSmart has set on the thermostat.
- **Outdoor** (thin grey): the outdoor temperature.
- **Model** (dashed purple, 48-hour graph): what the room model predicted from the heat and the outdoor temperature, restarted from the real temperature every 3 hours. The closer it follows the solid line, the better the model.
- **Heat on** (the amber bar along the bottom): the periods when the room is calling for heat. It comes from the thermostat's own signal when it has one (its on/off or heating state, or a floor thermostat that draws power). If the thermostat gives no signal, a period counts as heat on when the room is more than 0.3 °C below the target. It does not measure how much heat is delivered, only whether heat is wanted.
**Every graph can be enlarged:** click it (the small "⤢" in its corner) to open it large. In the large view you zoom with the mouse wheel or two fingers (the + and − buttons and the keys + and − do the same), move along the time axis by dragging (or with the arrow buttons and keys), and double-click to zoom in on a place. The times on the axis follow the zoom, from every day for a week down to every ten minutes. Hold the pointer (or tap with a finger) over the graph to read the exact values of every line at that moment; over a bar the bar is marked and the box gives its period (for example Mon 14:00–15:00) and exact value, such as the hour's power or price. In the small graphs a bar says the same when you hold the pointer over it. **⇕** fits the height to what is shown, so a small change becomes visible; **⟲** shows everything again; Esc or ✕ closes. This applies to all graphs: price, hourly power, the room graphs, the model graphs and the sun heating graphs.

Flat lines are normal: when the room is at the target and the heat is off, everything runs level. The amber bar shows when heat is used, and the learning uses it to tell heating from cooling. Under the model graph, a second graph shows how many hours the room needs to warm up to 21 °C by outdoor temperature, so you can judge whether the model is right.

**A stuck valve** (water floor heating and radiators): the actuator on the manifold or the radiator valve can stick, so water keeps flowing with the thermostat off and the room stays too warm, or stops flowing with the thermostat on. HeatSmart watches for it in rooms with a water heating type and a thermostat that tells whether it is heating. When the heat has been off long enough for the floor to give off what it held (3 hours for concrete, 1.5 for a wooden floor, 1 for radiators), the room has to cool the way such a room does; if over the next 3 hours it does not, while it is a degree or more too warm, with no sun and the wanted temperature unchanged, and that holds for another hour, the room shows a warning ("The valve looks stuck open"), you get a message, the house device's Problem alarm comes on and the flow "A valve looks stuck" runs. The same, turned round, for a room that does not warm with the heat on. When several water-heated rooms look the same at once, it is the heat source (the heat pump, the water temperature), not a valve, and no room is warned. The warning goes when the room behaves again, for example after the valve has been freed.

**Valve exercise** (water floor heating and radiators): a valve and its actuator that stand still all summer can seize. When a water-heated room's heat has not been on for 7 days, HeatSmart asks it for a high temperature (28 °C, or 3 °C above the room) for 15 minutes from 11:00, so the thermostat opens the valve, and then goes back to what the room should have. In the heating season the heat comes on every day, so it does not run; it runs in summer, or in a room that is kept cool. It waits while a window is open, a temperature set by hand is in force or the power guard holds the room back, and tries again later that day (not after 22:00). Those few minutes are left out of the learning. Every run is written in the log with why (how many days since the heat was last on) and how it went (whether the thermostat started heating). Turn it off, or change the days (3 to 30) and the hour, under Setup → Valve exercise.

### The sun

Sunshine through the windows can heat a room for free, and how much depends on which way the windows face. Under **Window direction (sun)** in a room's settings you choose north, north-east, east, south-east, south, south-west, west or north-west. A room with no direction chosen leaves the sun out, exactly as before.

For rooms with a direction HeatSmart fetches an hourly **sun forecast** (direct and diffuse sunlight and the snow depth, from Open-Meteo, which needs no account) and works out how much of it reaches that room's windows from where the sun is in the sky at each hour: the direct sun at its angle to the glass, half of the sky's light, and half of what the ground reflects. With snow on the ground (3 cm or more) the ground reflects three times as much, which in winter is a large part of the light on a window, also one facing north. A sun less than 5° above the horizon counts less and less towards 1°, because it is mostly behind terrain, trees and houses. The learning uses the kept sun history, which later forecasts have corrected, rather than what was forecast when each reading was taken. The room model then gets one more term: how many degrees per hour full sunshine on the windows warms **this** room. It is learned from the room's own history, like the rest of the model, and starts at zero. It is only used once the room has a model of its own and at least 60 hours of sunshine on the windows, on at least 14 different days; in a dark winter that may take a while, and until then the room runs as it does without the sun.

To see what a room has learned about the sun, open the room under Rooms: **Sun heating** shows two graphs from the last 7 days. The first replays the room model on the real outdoor temperature and the real sunlight, once with the sun the room has learned and once without it, against the temperature that was measured; amber bars along the bottom are the sunlight on the windows, and the average error of each model line is written under it. If the line with the sun is closer to the measured one, the room has learned something true about the sun. The second graph shows, for each strength of sunlight, how many degrees per hour the room warmed beyond what the model without the sun explains, against the straight line the learned sun term draws. Rooms without a direction do not show it at all; a room that has not yet seen enough sunshine says what is missing.

When the room has learned how the sun warms it, HeatSmart uses the forecast in two ways:

- **Preheating** is simulated hour by hour with the sunshine on the way, so a room that the sun will warm starts heating later.
- **The sun doing the work:** when the forecast and the model say the sun will lift the room above its target within the next three hours (longer for a room that keeps its heat: half its hours to lose 2 °C, at most 8, because a water floor in concrete has to stop hours before the sun comes), the target is lowered by that much (at most 1 °C), so the heat is not used when the sun is about to do the job. Once lowered it stays lowered until the sun's lift is down to 0.1 °C, so the target does not go up and down at the edge. The reason reads "Sun on its way: no extra heat needed" and the sum shows it as a line. It is only used in Home mode, never in Boost, Away or Holiday.
The sun forecast is fetched **at most once every 6 hours**, also across restarts, and only when at least one room has a direction. Only your approximate position (two decimals) is sent. **If the forecast cannot be fetched, HeatSmart runs exactly as it does without it**: nothing changes in the heating, a warning appears on the Overview, the Log says so and you get a notification. It tries again after 6 hours and says when it is back.

### Windows and doors

Pick what each contact sensor in a room is: window, exterior door or interior door. Interior doors are ignored. When a window or exterior door has been open for the open delay (default 120 s) the room is lowered to its window temperature (default 12 °C), and restored after it has been closed for the close delay. A room in **Always on** is not lowered by an open window.

**Rooms without a window or exterior door sensor** detect an open window automatically from the room temperature (not rooms in Always on). HeatSmart assumes a window is open when all of this is true:

- the temperature has fallen **at least 2 °C within 10 minutes**, and the last three readings are all at least that far below the warm one (one odd reading is not enough)
- the fall is at least 6 °C per hour, and **at least six times faster than the room cools by itself**. HeatSmart knows the room's own cooling from what it has learned (the loss rate times the difference to the outdoor temperature), so a leaky room or a very cold day does not fool it
- it is at least 8 °C colder outside than in the room
- HeatSmart did not lower the temperature itself in the last 45 minutes (the room is then supposed to fall), and did not raise it in the last 30 minutes (a thermostat's reading can jump when the heat comes on)
- the fall is at most 5 °C: more than that in so few minutes is a faulty sensor reading, which is ignored
The room is then treated like a room with an open window: it is lowered to the window temperature. It is considered closed again when the temperature is **back up at least 0.5 °C from the lowest point**, or after 30 minutes at the latest. After that the detection rests for 30 minutes so the room does not swing back and forth.

The reason and the log say how big the fall was, for example "Open window (temperature fell 1.2° in 4 min)". If you get false alarms or missed windows, look at the size of the fall in the log, or add a window sensor to the room: a sensor always wins over the guess.

### Power limit (capacity tariff)

The **Energy** tab has three framed parts for this. **Power meters**: the **power meter for the whole house** is what the power guard reads (without it nothing is switched off), and the **power meter for the heat pump** is optional: it is only used to estimate how many kW switching off a water-floor room frees, by sharing the heat pump's power between the water-floor rooms that call for heat. Without it a water-floor room counts as 0.4 kW unless you give its kW. The meter does not control the heat pump. **Power limit**: on or off, how far below the limit lowering starts, and the limit for each month. **Grid fee (capacity tariff)**: your tariff steps.

Your grid fee depends on the highest hourly average power on the three highest days of the month. Set the limit per month (default 10 kW November–March and 5 kW the rest of the year) and your tariff steps (defaults are Lede's prices including VAT). A step starts at its From value and ends just below the next one.

Every 15 seconds the power guard reads the meter, adds it to the hour so far and works out where the hour will end (the energy used so far plus the power now for the time that is left). When the hour is heading above the limit, HeatSmart lowers rooms for a short time, switches off the hot water tank, and restores them one at a time. **Max lowering (°C)** (default 2) and **Max lowering time (min)** (default 180) limit how far and how long a room is lowered; a room that was below its target when it was lowered (still warming up) may fall that far from where it was. Rooms in **Holiday**, manual, boost, **Always on** or with an open window are not lowered, and a lowered room that goes to one of them is let go at once. HeatSmart tries to stay under the limit but cannot promise it: it can only lower the heating and switch off the hot water tank, so other loads such as a car charger or cooking can still push the hour over. When heating alone cannot do it, the Overview says so and the flow trigger "Heating alone cannot keep under the limit" fires.

**The order is fixed unless you change it**: first rooms nobody is in (Away or Trip), then the hot water tank, then rooms by how long they keep their heat (**8 hours or more** to lose 2 °C first, such as a water floor in concrete, then **4 to 8 hours**, then quicker rooms), and last rooms that follow motion with someone in them. Among rooms of the same kind they are sorted by disadvantage per freed kW, which in practice means the one that frees the most power goes first. Everything comes back in exactly the opposite order: the quickest rooms first, the hot water tank last. A room comes back only when the power stays under the limit with it, both for the rest of the hour and for the next hour, counting rooms that were brought back but do not draw their full power yet: a water floor takes up to half an hour before the heat pump draws its power again, so the next room waits until that shows, instead of every room coming back within minutes and the limit being passed half an hour later. Electric rooms show within a minute or two and come back as quickly as before (one every 90 seconds). A **priority** number on a room or on the tank replaces its place in the order (rooms go from 0.5 to 5 and a lower number goes off earlier; the tank is 0.75 when the priority is empty).

Water floors and radiators react slowly: lowering a room does not cut the heat pump power at once, only after the pump no longer has to heat it. The delay setting tells the guard how long that takes; empty, the heating type decides (a panel heater a minute, an air-to-air heat pump 5 minutes, a water floor up to 30). If the thermostat does not measure its own power, the kW number you give (the room's heat output) is used to estimate how much a room can save, converted to electricity by its heating type; empty, a default for the type (a panel heater 1 kW). A fireplace without a number is never lowered for the power limit.

### Hot water tank

HeatSmart can switch the heating element of your hot water tank off for a while when the house draws too much power. Hot water keeps for hours, so it is a better load to take off than a room. It is set up on the Energy tab, below the grid fee, and is always there: every house has one, so there is nothing to add, and it is always called the hot water tank. It is not a room and is not listed with the rooms.

Pick the **switch or socket** that powers the element; the list shows when each device was last seen. If the element has a power meter you can pick it with the other power meters at the top of the Energy tab. Without a meter, type the **power in kW** the element draws when it heats (default 2 kW): HeatSmart uses that number to know how much switching it off saves.

**Priority**: empty (the default) means the tank is switched off right after the rooms nobody is in and before every room someone may use, and switched on again just before those rooms. A number puts it among the rooms, which go from 0.5 to 5: a lower number goes off earlier.

Two rules make sure you always have hot water:

- **Longest time off in a row** (default 240 minutes, 4 hours): after that the element is switched on again, even if the power is still high.
- **It stays on as long as it was off**: when the element has been off for 50 minutes it must then be on for at least 50 minutes before it can be switched off again.
HeatSmart only switches on what it has switched off itself (also when the switch-off command timed out on its way, as Z-Wave relays sometimes do). If you switch the element off by hand it is left alone, and it is never switched off while the switch is unavailable.

The Overview shows the tank with its state and why. When it is off it says when it went off and what the house was drawing (now, the expected hour average and the limit), and when it will be on again at the latest. When it is on after a stop it says why it came on and when it may be switched off again. Every switch off and on is also written to the Log with the same information.

### Price, savings and heat pump

Choose **spot** price (zone NO1–NO5, prices from hvakosterstrommen.no, with VAT) or a **fixed** price (default 0.50 NOK/kWh). With spot price, rooms that keep their heat (8 hours or more to lose 2 °C, see Heating type) automatically store up to 1 °C of heat when power is cheap and coast when it is expensive; the room says so as the reason.

**Other charges** (grid energy charge and taxes, default 0.2442 NOK/kWh, Lede's prices including VAT) are used for the savings estimate. The savings and the power guard turn heat into electricity with the efficiency (COP: kWh of heat per kWh of electricity) **at today's outdoor temperature**, because a heat pump gives less the colder it is. Under **Heat pump** on the Energy tab (always shown) you choose **what heats the water**: an **air-to-water heat pump** (about 4.6 at +10 °C, 3.4 at +1, 2.6 at -8 and 1.75 at -20, for floor heating at 30-35 °C), a **ground-source heat pump** (near 4 all winter) or an **electric boiler** (1). Every kind of heat pump has its own curve, shown and editable in a table of its own like the outdoor temperature curve (the chosen one is marked as in use), if you know your model's figures (higher water temperatures, such as for radiators, give less); **Default curve** puts it back. The graph marks the COP right now. An air-to-air heat pump in a room has a curve of its own too, with the same table (about 4 in mild weather, 2 at -15 °C), electric heating (panel heaters, electric floors) counts as 1, and a fireplace saves no electricity unless its power is given.

### Manual changes and mode buttons

If you change the temperature directly on a thermostat, HeatSmart respects it for a number of hours (default 4) and says so as the reason. The mode buttons on a room (Auto, Home, Away, Trip, Holiday, Boost) last for a number of hours too (default 4); Boost heats 1 °C above the Home temperature for its hours (default 4). The times are set under Setup.

**How a change by hand is noticed.** HeatSmart notices any change of a thermostat's setpoint that it did not make itself, whether you turned the dial, used the Homey app or a flow did. A value that is only the thermostat's own rounding of what HeatSmart set, or a late report of one of HeatSmart's own commands (up to 5 minutes later, or up to an hour for a command that timed out, since the thermostat often got it all the same), is not a change. Neither is a thermostat that falls back to the value it held before HeatSmart's command, within 20 minutes of it: it did not keep the command (a battery thermostat that did not receive it, or one that runs its own program), so nobody has turned anything, and HeatSmart sends the command again after a couple of minutes. If it does that more than three times in an hour, it is taken for a change by hand. A value you set wins over everything else, the open-window rule, preheating and the power limit included, and only the room's minimum and maximum hold. It lasts for the hours under Setup, or until you press a mode button or Auto on the room, and the reason says "Changed outside HeatSmart". A temperature set by hand is forgotten when the app restarts.

On the buttons, a filled button with a check mark is your choice and an outlined button with a dot is what Auto has picked right now. The room also shows its state now, for example manual, window open or lowered.

### Devices: adding and removing

The room list follows Homey. Devices that no longer exist (thermostats, window and door contacts, motion sensors, room temperature sensor) are dropped from the rooms, a thermostat that has moved to another HeatSmart room moves with it, and a **new thermostat in a room HeatSmart controls is active from the start**. Heaters, radiators, fireplaces and air-to-air heat pumps (devices Homey does not call a thermostat) are never added on their own: they are listed in the room settings, and you tick the ones HeatSmart should control.

**New window/door contacts and motion sensors are added to the room they are placed in.** An unrecognised contact becomes a window and interior doors are skipped. A sensor you remove from a room is not added back. A room temperature sensor is never picked automatically. The motion sensors of a room are only listed in the room settings when the room follows motion, since they are used for nothing else; they are still added in the background, and a stuck sensor is only pointed out for a room that follows motion.

Optionally add the **HeatSmart house** device in Homey (Devices, add device, HeatSmart, listed under your brands) for a tile and flows. For the dashboard there are also three widgets, **House** (house mode and who is home, with clear buttons), **Coming home** (tell HeatSmart when you will be home) and **Rooms** (edit a dashboard, add a widget, pick HeatSmart). There is no device per room any more: the Rooms widget shows them all in one tile. Control works without any of them. **Problem alarm:** the house device has a Problem alarm that comes on when a thermostat or a sensor has not been working for 15 minutes or more, so you can use it in flows and see it on the tile. **Insights:** the house device keeps a graph of six values, so you can see how the week went: **People home** (how many are home), **House level** (0 home, 1 away, 2 trip, 3 holiday, so the graph shows when the house was on which level), **Expected hour average** and **Month peak** (kW, how close the hours come to the limit under Capacity), **Rooms lowered** (how often the power guard steps in) and **Estimated saving today** (kWh, the electricity saved by holding the rooms below Home; it is an estimate from the heating power of the room and the efficiency of the heat pump, and starts again at zero each day).

### Messages and alarms

HeatSmart sends a message to the Homey timeline (the bell in the Homey app) only for things worth knowing, and never the same thing again and again. You can switch each kind off under Setup, "Messages in the Homey app".

- **A thermostat does not respond, or a sensor looks stuck:** when it has lasted 15 minutes (a thermostat that is gone for a minute is no news). A thermostat that is there but does not answer when its temperature is set (a Z-Wave or Zigbee timeout) counts too. The same problem is not reported again for 12 hours.
**Thermostats that do not answer:** when setting a temperature times out, the room shows a warning on the Overview and in the room settings, HeatSmart tries again every 5 minutes, and the log says when it stopped answering and when it answers again. A thermostat that missed 3 or more writes over the last day, even if each got through in the end, is also pointed out (no message): its link to Homey is weak, so check its coverage or battery.

- **A valve looks stuck** in a water-heated room: the room has stayed too warm for hours with the heat off, or does not warm with the heat on. Sent with the thermostat messages.
- **A window or door has been open for hours:** the same message that the room shows, sent once.
- **The power guard has lowered rooms 3 times today:** sent once a day, with the expected power against the limit. It tells you the limit is tight for your use.
- **Preheating has started for an arrival that was given:** sent once for each arrival, when the first room starts to warm.
The **Problem** alarm on the house device comes on when a thermostat or a sensor has not been working for 15 minutes or more, or a valve looks stuck, and goes off when it works again. Use it in a flow, for example to light a lamp, or see it on the tile.

### Flow cards

**Triggers:**

- The house mode changed
- Someone came home, and Someone left (with the person and how many are home; 0 means the last one left)
- A time for coming home was set (the time, who, and the hours until then)
- A room starts to preheat (the room, the target and when it is to be warm; pick a room or any)
- A valve looks stuck (the room, stuck open or closed, and how far off the wanted temperature; pick a room or any)
- A room changed state or target
- Started or stopped lowering rooms to save power
- Heating alone cannot keep under the limit
- A new monthly peak
**Conditions:**

- House is home, away, on a trip or on holiday
- House mode is set to (what was chosen: auto, home, away, trip, holiday)
- Room is in a state
- Room mode is set to (what was chosen: auto, home, away, trip, holiday, boost)
- An arrival is expected (a time has been given with "I am home")
- Rooms are lowered to save power
- Power price level is cheap, normal or expensive
**Actions:**

- Set the house mode (optionally for a number of hours)
- Set a room's mode, for one room or all rooms (optionally for a number of hours)
- I am home on a date at a time, and I am home as text (for the whole house)
- Forget the expected arrival
- Preheat a room for an arrival at a time
- Set the house on a date to use another day's calendar (that date only)
- Set a manual person present or absent
- Set this month's power limit

### Log, backup and the setup guide

The **Log** records every change of a room's set temperature and why, every time the hot water tank is switched off or on (with the house's power), and problems with switching it, and can be downloaded as CSV. Each line says what changed the temperature: who came or left ("Lilje is home", "At least 1 is home", "Nobody is home"), a new hour of the comfort temperatures ("New comfort temperature: 21°C"), the weather ("Colder outside (-5°C)"), the sun, the price, the power limit, an open window or a value set by hand. Next to it you can download the **room history** (one row per room per hour for up to four months: temperature, target, outdoor temperature, how much of the hour the heat was on, and the sunlight on the windows) and the **sun forecast history** (direct and diffuse sunlight per hour) as CSV files for a spreadsheet. With Norwegian or Dutch as the app language the files use semicolons and decimal commas, otherwise commas and decimal points; times are in the Homey's time zone. **Setup** holds the weather, presence, window and manual-change settings, the setup guide (run it again whenever you like) and a backup: download your settings, or restore them from a file.

<!-- guide:end -->

## Flow card examples

- *"I am 15 minutes from home"*: when your phone enters a geofence, **Set the house to home for 0 hours** (default duration).
- *"Shed the EV charger too"*: when **Heating alone cannot keep under the power limit**, turn the EV charger down.
- *"Kids arrive Friday"*: **Preheat Kids room for an arrival at 16:00** from a calendar flow.

## Development

```bash
npm ci
npm run verify          # tsc + eslint + vitest
homey app run           # run on your Homey
homey app validate --level publish
npm run docs            # copy the user guide from lib/help.ts into the README files
node scripts/graphics.mjs   # draw the app and device images from design/*.svg (needs Chrome and ImageMagick)
```

Structure: `lib/engine` (pure decision pipeline), `lib/presence`, `lib/capacity`, `lib/price`, `lib/learning`, `lib/Director.ts` (ties it together) with its parts in `lib/director/` (rooms, presence, heaters, device reconciler, discovery, exports), `drivers/room` and `drivers/house`, `settings/index.html` (vanilla JS). Settings text lives in `lib/uiMessages.ts` and runtime text in `lib/messages.ts`; every string has English, Norwegian and Dutch.

The app writes one line an hour about its memory use to the app log (`[mem]`), to show whether it grows before Homey stops it for lack of memory.

See `docs/STORE.md` for store notes and the permission justification. The Homey App Store shows only the short plain-text `README.txt` (one per language: `README.no.txt`, `README.nl.txt`), written to the App Store guidelines; this README, `README.no.md` and `README.nl.md` are the full version for GitHub, and `.homeyignore` keeps them out of the published app.

## Limits and honest notes

- The sheddable-power and savings numbers are estimates.
- Water floors: lowering a room does not cut the heat pump's power at once, only once the pump no longer has to heat that room. The power guard models this delay per room (default by heating type: a minute for a panel heater, 5 for an air-to-air heat pump, 10-30 for water floors and radiators) and credits reductions that have started but are not visible yet, so it does not lower more rooms than needed. Late in the hour it prefers fast (electric) rooms.
- Tariff steps are editable data. The defaults are Lede's prices valid from 2026-05-01.
