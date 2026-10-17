import { describe, expect, it } from 'vitest';
import { ConfigStore, mergeConfig } from '../lib/director/ConfigStore';
import { defaultConfig } from '../lib/config';

describe('mergeConfig', () => {
  const base = { limits: [5, 5, 5], hours: 4, zones: [{ id: 'a', name: 'A', on: true }, { id: 'b', name: 'B', on: true }], nested: { x: 1, y: 1 } };
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

  it('takes what the page changed and keeps what the app changed', () => {
    const mine = copy(base);
    mine.hours = 6;
    mine.nested.x = 2;
    const current = copy(base);
    current.limits = [5, 8, 5];
    current.nested.y = 3;
    expect(mergeConfig(base, mine, current)).toEqual({ ...base, hours: 6, limits: [5, 8, 5], nested: { x: 2, y: 3 } });
  });

  it('lets the page win when both changed the same value', () => {
    const mine = copy(base);
    mine.hours = 6;
    const current = copy(base);
    current.hours = 9;
    expect((mergeConfig(base, mine, current) as typeof base).hours).toBe(6);
  });

  it('merges rooms by id: the page edits one, the app adds one, the page removes one', () => {
    const mine = copy(base);
    mine.zones = [{ id: 'a', name: 'A2', on: true }]; // edited a, removed b
    const current = copy(base);
    current.zones[0].on = false; // the app switched a off
    current.zones.push({ id: 'c', name: 'C', on: true }); // the app added c
    const merged = mergeConfig(base, mine, current) as typeof base;
    expect(merged.zones).toEqual([{ id: 'a', name: 'A2', on: false }, { id: 'c', name: 'C', on: true }]);
  });

  it('returns the page value when only the page changed and the current value when it changed nothing', () => {
    expect(mergeConfig(base, copy(base), { ...copy(base), hours: 1 })).toEqual({ ...base, hours: 1 });
    expect(mergeConfig(base, { ...copy(base), hours: 2 }, copy(base))).toEqual({ ...base, hours: 2 });
  });
});

describe('ConfigStore', () => {
  it('saves every change at once and hands out the current settings', () => {
    const data: Record<string, unknown> = {};
    const store = new ConfigStore({ get: (k) => data[k], set: (k, v) => void (data[k] = v) }, 'config', defaultConfig());
    store.update((c) => ({ ...c, boostHours: 7 }));
    expect(store.get().boostHours).toBe(7);
    expect((data.config as { boostHours: number }).boostHours).toBe(7);
  });
});
