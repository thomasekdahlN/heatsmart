import { describe, expect, it } from 'vitest';
import { computeStays, isScheduledHome, nextArrival } from '../lib/presence/schedule';
import { at, personCfg, TZ } from './helpers/ctx';

// ISO week 41 of 2026 is Mon 5 Oct – Sun 11 Oct (odd); week 42 is even.
const oddFridays = personCfg('kid', {
  schedule: [{ id: 's', enabled: true, weeks: 'odd', arrivalDay: 5, arrivalTime: '16:00', departureDay: 0, departureTime: '18:00' }],
});

describe('schedule', () => {
  it('is home during an odd-week stay', () => {
    expect(isScheduledHome(oddFridays, at(2026, 10, 10, 12), TZ)).toBe(true); // Saturday wk41
  });

  it('is not home in an even week', () => {
    expect(isScheduledHome(oddFridays, at(2026, 10, 17, 12), TZ)).toBe(false); // Saturday wk42
  });

  it('stay ends at the departure time', () => {
    expect(isScheduledHome(oddFridays, at(2026, 10, 11, 17, 59), TZ)).toBe(true);
    expect(isScheduledHome(oddFridays, at(2026, 10, 11, 18, 1), TZ)).toBe(false);
  });

  it('finds the next arrival', () => {
    expect(nextArrival(oddFridays, at(2026, 10, 13, 9), TZ)).toBe(at(2026, 10, 23, 16)); // next odd week Friday
  });

  it('returns null when there is no schedule', () => {
    expect(isScheduledHome(personCfg('x'), at(2026, 10, 10, 12), TZ)).toBeNull();
  });

  it('applies date exceptions (absent cuts a stay, present adds one)', () => {
    const cut = { ...oddFridays, exceptions: [{ id: 'e', from: '2026-10-10', to: '2026-10-11', present: false }] };
    expect(isScheduledHome(cut, at(2026, 10, 10, 12), TZ)).toBe(false);
    expect(isScheduledHome(cut, at(2026, 10, 9, 20), TZ)).toBe(true);
    const add = personCfg('x', { exceptions: [{ id: 'e', from: '2026-12-24', to: '2026-12-26', present: true }] });
    expect(isScheduledHome(add, at(2026, 12, 25, 12), TZ)).toBe(true);
    expect(computeStays(add, at(2026, 12, 1), TZ)).toHaveLength(1);
  });
});
