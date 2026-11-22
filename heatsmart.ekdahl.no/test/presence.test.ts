import { describe, expect, it } from 'vitest';
import { computeHouseState, computePersonState, parseLastSeen } from '../lib/presence/PresenceModel';
import { personCfg, person } from './helpers/ctx';
import { zonedToUtc } from '../lib/time';

const timers = { awayDelayHours: 0.5, tripAfterHours: 12, holidayAfterHours: 36 };
const H = 3600000;
const M = 60000;

describe('person state', () => {
  const p = personCfg('a');
  it('is home when present', () => {
    expect(computePersonState(p, { present: true, since: 100 }, timers, 1000)).toMatchObject({ state: 'home', since: 100 });
  });
  it('absorbs short absences', () => {
    expect(computePersonState(p, { present: false, since: 0 }, timers, 29 * M).state).toBe('home');
  });
  it('goes away after the delay, with since = away start', () => {
    expect(computePersonState(p, { present: false, since: 0 }, timers, 31 * M)).toMatchObject({ state: 'away', since: 0 });
  });
  it('goes to trip after 12 h and to holiday after 36 h', () => {
    expect(computePersonState(p, { present: false, since: 0 }, timers, 11 * H)).toMatchObject({ state: 'away', since: 0 });
    expect(computePersonState(p, { present: false, since: 0 }, timers, 13 * H)).toMatchObject({ state: 'trip', since: 0 });
    expect(computePersonState(p, { present: false, since: 0 }, timers, 35 * H)).toMatchObject({ state: 'trip', since: 0 });
    expect(computePersonState(p, { present: false, since: 0 }, timers, 37 * H)).toMatchObject({ state: 'holiday', since: 0 });
  });
  it('during the grace period a person is home since the arrival, never since the departure', () => {
    const arrived = 8 * H;
    const left = 10 * H + 50 * M;
    const s = computePersonState(p, { present: false, since: left, arrivedAt: arrived }, timers, left + 5 * M);
    expect(s).toMatchObject({ state: 'home', since: arrived, present: false, leftAt: left });
    const away = computePersonState(p, { present: false, since: left, arrivedAt: arrived }, timers, left + 31 * M);
    expect(away).toMatchObject({ state: 'away', since: left, leftAt: left }); // away since the moment they left
    expect(computePersonState(p, { present: false, since: left }, timers, left + 5 * M).since).toBe(0); // arrival unknown
  });

  it('treats unknown as home', () => {
    expect(computePersonState(p, undefined, timers, 5).state).toBe('home');
    expect(computePersonState(p, { present: null, since: 0 }, timers, 5).state).toBe('home');
  });
});

describe('house state', () => {
  it('is the most-present person', () => {
    const s = computeHouseState([person('a', 'away', 100), person('b', 'home', 50)], null, 1000);
    expect(s).toMatchObject({ mode: 'home', source: 'persons', since: 50 });
  });
  it('is away when someone is away and the rest on holiday', () => {
    expect(computeHouseState([person('a', 'away', 100), person('b', 'holiday', 50)], null, 1000).mode).toBe('away');
  });
  it('defaults to home without people', () => {
    expect(computeHouseState([], null, 1000)).toMatchObject({ mode: 'home', source: 'none' });
  });
  it('forced mode wins until it expires', () => {
    const forced = { mode: 'home' as const, until: 2000, startedAt: 900 };
    const persons = [person('a', 'away', 100)];
    expect(computeHouseState(persons, forced, 1000)).toMatchObject({ mode: 'home', source: 'forced' });
    expect(computeHouseState(persons, forced, 3000)).toMatchObject({ mode: 'away', source: 'persons' });
  });
});

describe('lastseen', () => {
  it('parses dd/mm/yy HH:mm local', () => {
    const f = (y: number, m: number, d: number, h: number, mi: number) => zonedToUtc(y, m, d, h, mi, 'Europe/Oslo');
    expect(parseLastSeen('01/10/26 21:32', f)).toBe(f(2026, 10, 1, 21, 32));
    expect(parseLastSeen(null, f)).toBeNull();
    expect(parseLastSeen('garbage', f)).toBeNull();
  });
});
