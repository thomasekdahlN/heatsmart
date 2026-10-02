import { describe, expect, it } from 'vitest';
import { isoWeek, localParts, parseHHMM, zonedToUtc } from '../lib/time';

describe('time', () => {
  it('converts UTC to Oslo wall clock (winter and summer)', () => {
    expect(localParts(Date.UTC(2026, 0, 14, 11, 0), 'Europe/Oslo')).toMatchObject({ hour: 12, weekday: 3, day: 14 });
    expect(localParts(Date.UTC(2026, 6, 14, 10, 0), 'Europe/Oslo')).toMatchObject({ hour: 12 });
  });

  it('round-trips zonedToUtc around DST change', () => {
    // DST starts 2026-03-29 02:00 → 03:00 in Oslo
    const before = zonedToUtc(2026, 3, 28, 12, 0, 'Europe/Oslo');
    const after = zonedToUtc(2026, 3, 30, 12, 0, 'Europe/Oslo');
    expect(after - before).toBe(47 * 3600000);
    expect(localParts(after, 'Europe/Oslo').hour).toBe(12);
  });

  it('computes ISO weeks', () => {
    expect(isoWeek(2026, 1, 1)).toBe(1);
    expect(isoWeek(2026, 10, 1)).toBe(40);
    expect(isoWeek(2020, 12, 31)).toBe(53);
  });

  it('parses HH:mm', () => {
    expect(parseHHMM('07:30')).toBe(450);
    expect(parseHHMM('25:00')).toBeNull();
    expect(parseHHMM('x')).toBeNull();
  });
});
