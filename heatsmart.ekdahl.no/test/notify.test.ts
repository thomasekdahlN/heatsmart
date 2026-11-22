import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../lib/config';
import { DEVICE_GRACE_MS, Notifier, Problem, REPEAT_MS } from '../lib/notify';
import { NotificationSettings } from '../lib/types';

const HOUR = 3600000;
const T0 = Date.UTC(2026, 0, 14, 10, 0);

function make(over: Partial<NotificationSettings> = {}) {
  const sent: string[] = [];
  const settings = { ...defaultConfig().notifications, ...over };
  const n = new Notifier({ send: (x) => sent.push(x), getSettings: () => settings, getLang: () => 'en', getTimezone: () => 'Europe/Oslo' });
  return { n, sent };
}
const dev: Problem = { key: 'a|warn.thermostatUnavailable|t1', kind: 'device', text: 'Living room: The thermostat is not responding: t1' };
const win: Problem = { key: 'a|warn.windowLong|', kind: 'window', text: 'Living room: A window has been open since 06:00' };

describe('Notifier', () => {
  it('reports a device problem once, after it has lasted a while, and not again for 12 hours', () => {
    const { n, sent } = make();
    n.problems([dev], T0);
    n.problems([dev], T0 + DEVICE_GRACE_MS - 1000);
    expect(sent).toEqual([]);
    expect(n.deviceProblem([dev], T0 + DEVICE_GRACE_MS - 1000)).toBe(false);
    n.problems([dev], T0 + DEVICE_GRACE_MS);
    expect(sent).toEqual([dev.text]);
    expect(n.deviceProblem([dev], T0 + DEVICE_GRACE_MS)).toBe(true);
    n.problems([dev], T0 + 5 * HOUR);
    expect(sent).toHaveLength(1);
    // it goes away and comes back: still the same problem within 12 hours
    n.problems([], T0 + 6 * HOUR);
    n.problems([dev], T0 + 7 * HOUR);
    n.problems([dev], T0 + 7 * HOUR + DEVICE_GRACE_MS);
    expect(sent).toHaveLength(1);
    n.problems([dev], T0 + REPEAT_MS + DEVICE_GRACE_MS + HOUR);
    expect(sent).toHaveLength(2);
  });

  it('a window is reported at once (the room has waited for hours already) and does not set the alarm', () => {
    const { n, sent } = make();
    n.problems([win], T0);
    expect(sent).toEqual([win.text]);
    expect(n.deviceProblem([win], T0 + HOUR)).toBe(false);
  });

  it('each kind can be switched off', () => {
    const { n, sent } = make({ devices: false, windows: false, shed: false, preheat: false });
    n.problems([dev, win], T0);
    n.problems([dev, win], T0 + HOUR);
    for (let i = 0; i < 4; i++) n.shedStarted(9, 8, T0 + i * 1000);
    n.preheatStarted('Kitchen', '18:00', T0 + 5 * HOUR);
    expect(sent).toEqual([]);
  });

  it('the power guard is reported on the third time in a day, once', () => {
    const { n, sent } = make();
    n.shedStarted(9.04, 8, T0);
    n.shedStarted(9, 8, T0 + HOUR);
    expect(sent).toEqual([]);
    n.shedStarted(9.04, 8, T0 + 2 * HOUR);
    n.shedStarted(9, 8, T0 + 3 * HOUR);
    expect(sent).toEqual(['The power guard has lowered rooms 3 times today (now 9 kW expected against a limit of 8 kW)']);
    // the next day it counts again
    for (let i = 0; i < 3; i++) n.shedStarted(9, 8, T0 + 24 * HOUR + i * HOUR);
    expect(sent).toHaveLength(2);
  });

  it('the first preheat for an arrival is reported, once for each arrival, and only when an arrival was given', () => {
    const { n, sent } = make();
    n.preheatStarted('Kitchen', '18:00', null);
    expect(sent).toEqual([]);
    n.preheatStarted('Kitchen', '18:00', T0 + 5 * HOUR);
    n.preheatStarted('Hall', '18:00', T0 + 5 * HOUR);
    expect(sent).toEqual(['Preheating for your arrival 18:00: Kitchen has started, the other rooms follow in time']);
    n.preheatStarted('Hall', '19:00', T0 + 30 * HOUR);
    expect(sent).toHaveLength(2);
  });
});
