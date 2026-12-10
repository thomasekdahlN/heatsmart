import { describe, expect, it } from 'vitest';
import { dayCalendarFromBody, parseArrival, parseDay } from '../lib/arrival';
import { at, TZ } from './helpers/ctx';

const now = at(2026, 1, 14, 12, 0); // Wednesday 12:00 Oslo
const p = (s: unknown) => parseArrival(s, now, TZ);

describe('parseArrival', () => {
  it('a clock time alone is today, or tomorrow when it has passed', () => {
    expect(p('18:00')).toBe(at(2026, 1, 14, 18, 0));
    expect(p('9:30')).toBe(at(2026, 1, 15, 9, 30));
    expect(p('kl 18')).toBe(at(2026, 1, 14, 18, 0));
    expect(p('kl. 18.30')).toBe(at(2026, 1, 14, 18, 30));
    expect(p('om 18 uur')).toBe(at(2026, 1, 14, 18, 0));
  });
  it('reads dates in the usual orders', () => {
    expect(p('2026-02-20 18:00')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('2026-02-20T18:00')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('20-02-2026 18:00')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('20.02.2026 18:00')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('20.02 18:00')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('20/02 kl 18')).toBe(at(2026, 2, 20, 18, 0));
    expect(p('20.02.26 18:00')).toBe(at(2026, 2, 20, 18, 0));
  });
  it('a date without a year that has passed would be next year, which is too far ahead; a date without a time is 12:00', () => {
    expect(p('10.01 18:00')).toBeNull();
    expect(parseArrival('10.01 18:00', at(2026, 12, 20, 12, 0), TZ)).toBe(at(2027, 1, 10, 18, 0));
    expect(p('20.02')).toBe(at(2026, 2, 20, 12, 0));
  });
  it('reads weekdays in English, Norwegian and Dutch: the next one, today if the time is still ahead', () => {
    expect(p('fri 18:00')).toBe(at(2026, 1, 16, 18, 0));
    expect(p('fredag 18')).toBe(at(2026, 1, 16, 18, 0));
    expect(p('vrijdag 18:00')).toBe(at(2026, 1, 16, 18, 0));
    expect(p('lørdag')).toBe(at(2026, 1, 17, 12, 0));
    expect(p('zondag 20:15')).toBe(at(2026, 1, 18, 20, 15));
    expect(p('wed 18:00')).toBe(at(2026, 1, 14, 18, 0));
    expect(p('wed 09:00')).toBe(at(2026, 1, 21, 9, 0));
  });
  it('reads today, tomorrow and the day after, and durations', () => {
    expect(p('tomorrow 7:00')).toBe(at(2026, 1, 15, 7, 0));
    expect(p('i morgen kl 17')).toBe(at(2026, 1, 15, 17, 0));
    expect(p('morgen 17:30')).toBe(at(2026, 1, 15, 17, 30));
    expect(p('overmorgen 12:00')).toBe(at(2026, 1, 16, 12, 0));
    expect(p('in 3 days 18:00')).toBe(at(2026, 1, 17, 18, 0));
    expect(p('om 2 dager')).toBe(at(2026, 1, 16, 12, 0));
    expect(p('in 5 hours')).toBe(now + 5 * 3600000);
    expect(p('in 40 min')).toBe(now + 40 * 60000);
    expect(p('om 30 minutter')).toBe(now + 30 * 60000);
    expect(p('over 20 minuten')).toBe(now + 20 * 60000);
    expect(p('+45m')).toBe(now + 45 * 60000);
    expect(p('om 18 uur')).not.toBe(now + 18 * 3600000); // "om 18 uur" is a clock time
    expect(p('over 4 uur')).toBe(now + 4 * 3600000);
  });
  it('rejects what it cannot read, the past and the far future', () => {
    expect(p('')).toBeNull();
    expect(p('soon')).toBeNull();
    expect(p('25:00')).toBeNull();
    expect(p('31.11 18:00')).toBeNull();
    expect(p('2026-01-13 18:00')).toBeNull();
    expect(p('2027-12-20 18:00')).toBeNull();
    expect(p(42)).toBeNull();
    expect(p(null)).toBeNull();
  });
  it('is not confused by daylight saving time', () => {
    const before = at(2026, 3, 20, 12, 0);
    expect(parseArrival('29.03 18:00', before, TZ)).toBe(at(2026, 3, 29, 18, 0)); // the clock changes that night
  });
});

describe('which rooms preheat for an expected arrival', () => {
  it('rooms that follow the house do; rooms for people only when one of them is named; the others never', async () => {
    const { arrivalAppliesTo } = await import('../lib/arrival');
    expect(arrivalAppliesTo({ type: 'house' }, null)).toBe(true);
    expect(arrivalAppliesTo({ type: 'house' }, 'kid')).toBe(true);
    expect(arrivalAppliesTo({ type: 'people', personIds: ['kid'] }, null)).toBe(false);
    expect(arrivalAppliesTo({ type: 'people', personIds: ['kid'] }, 'dad')).toBe(false);
    expect(arrivalAppliesTo({ type: 'people', personIds: ['kid', 'dad'] }, 'dad')).toBe(true);
    expect(arrivalAppliesTo({ type: 'minPeople', min: 2 }, 'dad')).toBe(false);
    expect(arrivalAppliesTo({ type: 'micro', holdMinutes: 20 }, 'dad')).toBe(false);
    expect(arrivalAppliesTo({ type: 'always' }, 'dad')).toBe(false);
  });
  it('reads the body of the settings page and the widget', async () => {
    const { arrivalFromBody } = await import('../lib/arrival');
    expect(arrivalFromBody({ when: '2026-02-20T18:00', person: 'dad' }, now, TZ)).toEqual({ at: at(2026, 2, 20, 18, 0), personId: 'dad' });
    expect(arrivalFromBody({ when: 'fri 18:00', person: '' }, now, TZ)).toEqual({ at: at(2026, 1, 16, 18, 0), personId: null });
    expect(arrivalFromBody({ when: null, person: 'dad' }, now, TZ)).toEqual({ at: null, personId: null });
    expect(arrivalFromBody({ when: 'soon' }, now, TZ)).toEqual({ invalid: 'soon' });
  });
});

describe('a room held at Holiday by an arrival date', () => {
  it('follows the persons it follows: the house rooms any lifted person, the rooms for people only theirs', async () => {
    const { heldByArrival } = await import('../lib/arrival');
    const persons = [
      { id: 'dad', name: 'Dad', state: 'holiday' as const, since: 0, present: false, leftAt: 0, countsForHouse: true, byArrival: true },
      { id: 'kid', name: 'Kid', state: 'away' as const, since: 0, present: false, leftAt: 0, countsForHouse: true },
    ];
    expect(heldByArrival({ type: 'house' }, persons)).toBe(true);
    expect(heldByArrival({ type: 'minPeople', min: 2 }, persons)).toBe(true);
    expect(heldByArrival({ type: 'micro', holdMinutes: 20 }, persons)).toBe(true);
    expect(heldByArrival({ type: 'people', personIds: ['dad'] }, persons)).toBe(true);
    expect(heldByArrival({ type: 'people', personIds: ['kid'] }, persons)).toBe(false);
    expect(heldByArrival({ type: 'always' }, persons)).toBe(false);
    expect(heldByArrival({ type: 'house' }, persons.slice(1))).toBe(false);
  });
});

describe('parseDay', () => {
  const d = (s: unknown) => parseDay(s, now, TZ);
  it("reads Homey's date field, ISO dates, words and weekdays; today counts", () => {
    expect(d('14-01-2026')).toBe('2026-01-14');
    expect(d('15-01-2026')).toBe('2026-01-15');
    expect(d('2026-02-20')).toBe('2026-02-20');
    expect(d('20.02')).toBe('2026-02-20');
    expect(d('today')).toBe('2026-01-14');
    expect(d('tomorrow')).toBe('2026-01-15');
    expect(d('fredag')).toBe('2026-01-16');
    expect(d('onsdag')).toBe('2026-01-14');
    expect(d('in 3 days')).toBe('2026-01-17');
  });
  it('a day that has passed, a date that does not exist, one too far ahead or nothing is not a day', () => {
    expect(d('13-01-2026')).toBeNull();
    expect(d('31-11-2026')).toBeNull();
    expect(d('01-01-2027')).toBeNull();
    expect(d('')).toBeNull();
    expect(d(null)).toBeNull();
    expect(d('soon')).toBeNull();
  });
  it('the body of the settings page and the widget: a date and a weekday, or null to drop it', () => {
    expect(dayCalendarFromBody({ date: '2026-01-15', day: 6 }, now, TZ)).toEqual({ date: '2026-01-15', day: 6 });
    expect(dayCalendarFromBody({ date: '2026-01-15', day: '0' }, now, TZ)).toEqual({ date: '2026-01-15', day: 0 });
    expect(dayCalendarFromBody({ date: '2026-01-15', day: null }, now, TZ)).toEqual({ date: '2026-01-15', day: null });
    expect(dayCalendarFromBody({ date: '2026-01-15', day: 7 }, now, TZ)).toEqual({ invalid: '7' });
    expect(dayCalendarFromBody({ date: 'x', day: 6 }, now, TZ)).toEqual({ invalid: 'x' });
  });
});
