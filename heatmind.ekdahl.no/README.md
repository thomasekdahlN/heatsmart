# Heatmind

Smart room-by-room heating for Homey Pro (SDK v3, TypeScript). Saves energy by lowering temperatures when they are not needed, and keeps the home below your monthly power limit (Norwegian capacity tariff, "kapasitetsledd").

## Quick start

1. Install the app and open its settings. The setup guide lists your zones with thermostats, your people and your energy meter.
2. Add the **Heatmind house** device and a **Room** device for each room (Devices > Add device > Heatmind).
3. Heatmind controls every enabled room as soon as the app is installed. The Overview shows what each room is set to and why.

## Concepts

| Concept | Meaning |
|---|---|
| House mode | Home, away or holiday, from people. Away after 30 min, holiday after 12 h (configurable). |
| Room rule | Whenever the house is occupied / specific people / at least N people / motion in the room. |
| Preheat | Starts early enough for the room to be warm on arrival, using a schedule, a flow action or "coming home". |
| Power guard | Lowers rooms briefly when the hour is heading above the monthly kW limit, restoring them one at a time. |
| Price shifting | Automatic for rooms with high heat storage (spot price only). Stores up to 1 °C of heat when power is cheap and coasts when it is expensive, and the room says so as the reason. |

## Flow cards

**Triggers:** house mode changed · room changed state or target · starts/stops lowering rooms to save power · heating alone cannot keep under the limit · new monthly peak.
**Conditions:** house is home/away/holiday · room is in a state · lowering rooms to save power · power price level is cheap/normal/expensive.
**Actions:** set house mode · set a room's mode · preheat a room for an arrival · set a manual person present/absent · set this month's power limit.
**Tokens:** expected hour average, month peak, limit and sheddable kW.

### Examples

- *"I am 15 minutes from home"*: when your phone enters a geofence, **Set the house to home for 0 hours** (default duration).
- *"Shed the EV charger too"*: when **Heating alone cannot keep under the power limit**, turn the EV charger down.
- *"Kids arrive Friday"*: **Preheat Kids room for an arrival at 16:00** from a calendar flow.

## Development

```bash
npm ci
npm run verify          # tsc + eslint + vitest
homey app run           # run on your Homey
homey app validate --level publish
```

Structure: `lib/engine` (pure decision pipeline), `lib/presence`, `lib/capacity`, `lib/price`, `lib/learning`, `lib/Director.ts` (ties it together), `drivers/room` and `drivers/house`, `settings/index.html` (vanilla JS). Settings text lives in `lib/uiMessages.ts` and runtime text in `lib/messages.ts`; every string has English and Norwegian.

See `docs/STORE.md` for store notes and the permission justification.

## Limits and honest notes

- The sheddable-power and savings numbers are estimates.
- Water floors: lowering a room does not cut the heat pump's power at once, only once the pump no longer has to heat that room. The power guard models this delay per room (default 10-30 minutes) and credits reductions that have started but are not visible yet, so it does not lower more rooms than needed. Late in the hour it prefers fast (electric) rooms.
- Tariff steps are editable data. The defaults are Lede's prices valid from 2026-05-01.
