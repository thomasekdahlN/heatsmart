import { defaultConfig, defaultZone } from '../../lib/config';
import { EvalContext } from '../../lib/engine/pipeline';
import { PersonConfig, PersonState, ZoneConfig } from '../../lib/types';
import { zonedToUtc } from '../../lib/time';

export const TZ = 'Europe/Oslo';
/** Local Oslo wall-clock → ms. */
export const at = (y: number, m: number, d: number, h = 0, mi = 0) => zonedToUtc(y, m, d, h, mi, TZ);

export function person(id: string, state: PersonState['state'] = 'home', since = 0): PersonState {
  return { id, name: id, state, since, present: state === 'home', countsForHouse: true };
}

export function personCfg(id: string, over: Partial<PersonConfig> = {}): PersonConfig {
  return { id, name: id, source: { type: 'manual', id }, countsForHouse: true, schedule: [], exceptions: [], ...over };
}

export function ctx(over: Partial<EvalContext> = {}, zoneOver: Partial<ZoneConfig> = {}): EvalContext {
  const cfg = defaultConfig();
  cfg.climate.curve = [{ t: 0, offset: 0 }]; // neutral by default
  return {
    now: at(2026, 1, 14, 12, 0), // Wednesday, 12:00
    tz: TZ,
    zone: { ...defaultZone('z1', 'Room'), ...zoneOver },
    config: { windows: cfg.windows, climate: cfg.climate },
    house: { mode: 'home', since: at(2026, 1, 14, 8, 0), source: 'persons' },
    persons: [person('a'), person('b')],
    nextArrivals: {},
    arrivalOverride: null,
    motion: { active: false, lastAt: null },
    roomTemp: 20.5,
    roomTempAgeHours: 0.1,
    outdoor: { temp: null, avg7: null, stale: false },
    forecastMax: null,
    windowActive: false,
    windowSince: null,
    modeOverride: null,
    manualTarget: null,
    warnings: [],
    ...over,
  };
}
