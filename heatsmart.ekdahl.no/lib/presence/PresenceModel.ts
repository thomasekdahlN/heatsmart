import { HouseState, Mode, PersonConfig, PersonState } from '../types';

export interface PersonRuntime {
  /** raw presence from the source; null = unknown */
  present: boolean | null;
  /** ms epoch of the last raw change */
  since: number;
  /** ms epoch of the last arrival (null if unknown), kept while the person is away */
  arrivedAt?: number | null;
}

export interface PresenceTimers {
  awayDelayHours: number;
  tripAfterHours: number;
  holidayAfterHours: number;
}

export interface ForcedHouse {
  mode: Mode;
  /** null = until cleared */
  until: number | null;
  startedAt: number;
}

const HOUR = 3600000;

/**
 * Person state from raw presence + timers:
 * present → home; absent < awayDelay → still home (jitter guard);
 * absent ≥ awayDelay → away (a few hours); absent ≥ tripAfter → trip (a day or two); absent ≥ holidayAfter → holiday.
 * Unknown source → home (safe).
 */
export function computePersonState(person: PersonConfig, rt: PersonRuntime | undefined, timers: PresenceTimers, now: number): PersonState {
  const base = { id: person.id, name: person.name, countsForHouse: person.countsForHouse };
  if (!rt || rt.present === null) return { ...base, state: 'home', since: rt?.since ?? now, present: null, leftAt: null };
  if (rt.present) return { ...base, state: 'home', since: rt.since, present: true, leftAt: null };
  const absentMs = now - rt.since;
  const awayMs = timers.awayDelayHours * HOUR;
  const tripMs = timers.tripAfterHours * HOUR;
  const holidayMs = Math.max(tripMs, timers.holidayAfterHours * HOUR);
  // away, trip and holiday count from the moment the person left; during the short grace period the person is still
  // "home", and that has lasted since the last arrival (never since the departure)
  if (absentMs >= holidayMs) return { ...base, state: 'holiday', since: rt.since, present: false, leftAt: rt.since };
  if (absentMs >= tripMs) return { ...base, state: 'trip', since: rt.since, present: false, leftAt: rt.since };
  if (absentMs >= awayMs) return { ...base, state: 'away', since: rt.since, present: false, leftAt: rt.since };
  return { ...base, state: 'home', since: rt.arrivedAt ?? 0, present: false, leftAt: rt.since };
}

const RANK: Record<Mode, number> = { home: 0, away: 1, trip: 2, holiday: 3 };

/** The most-present of the given states. */
export function mostPresent(states: Mode[]): Mode {
  return states.reduce<Mode>((best, s) => (RANK[s] < RANK[best] ? s : best), 'holiday');
}

export function computeHouseState(
  persons: PersonState[],
  forced: ForcedHouse | null,
  now: number,
): HouseState {
  if (forced && (forced.until === null || forced.until > now)) {
    return { mode: forced.mode, since: forced.startedAt, source: 'forced' };
  }
  const counted = persons.filter((p) => p.countsForHouse);
  if (counted.length === 0) return { mode: 'home', since: 0, source: 'none' };
  const best = mostPresent(counted.map((p) => p.state));
  const inBest = counted.filter((p) => p.state === best);
  const known = inBest.map((p) => p.since).filter((s) => s > 0);
  const since = best === 'home' ? (known.length ? Math.min(...known) : 0) : Math.max(...inBest.map((p) => p.since));
  return { mode: best, since, source: 'persons' };
}

/** Parses Smart Presence "lastseen_datetime" ("dd/mm/yy HH:mm", local time); null if not parseable. */
export function parseLastSeen(s: unknown, zonedToUtc: (y: number, m: number, d: number, h: number, mi: number) => number): number | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}) (\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  return zonedToUtc(year, Number(m[2]), Number(m[1]), Number(m[4]), Number(m[5]));
}
