import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultConfig, defaultZone, sanitizeConfig } from '../lib/config';
import { Director } from '../lib/Director';
import { ClimateService } from '../lib/climate/ClimateService';
import { evaluateZone } from '../lib/engine/pipeline';
import { EXERCISE_MINUTES, exerciseBlock, exerciseDue, exerciseTarget, VALVE_EXERCISE_DEFAULTS } from '../lib/engine/valveExercise';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { Timers } from '../lib/appTypes';
import { FakeGateway } from './helpers/fakeGateway';
import { ctx, TZ } from './helpers/ctx';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('valve exercise: when', () => {
  const s = VALVE_EXERCISE_DEFAULTS;
  const now = 100 * DAY;
  it('runs from the hour set, when the valve has not opened for the days set', () => {
    expect(exerciseDue(s, 11, now, now - 8 * DAY)).toBe(true);
    expect(exerciseDue(s, 11, now, now - 6 * DAY)).toBe(false); // the heat was on six days ago
    expect(exerciseDue(s, 10, now, now - 8 * DAY)).toBe(false); // before the hour
    expect(exerciseDue(s, 22, now, now - 8 * DAY)).toBe(false); // not in the night
    expect(exerciseDue(s, 11, now, null)).toBe(false); // a room not watched yet
    expect(exerciseDue({ ...s, enabled: false }, 11, now, now - 8 * DAY)).toBe(false);
    expect(exerciseDue({ ...s, days: 14 }, 11, now, now - 8 * DAY)).toBe(false);
  });
  it('asks well above the room, and waits for a window, a hand-set temperature and the power guard', () => {
    expect(exerciseTarget(21)).toBe(28);
    expect(exerciseTarget(26.2)).toBe(30);
    expect(exerciseTarget(null)).toBe(28);
    expect(exerciseBlock({ window: true, manual: false, shed: false })).toBe('window');
    expect(exerciseBlock({ window: false, manual: true, shed: false })).toBe('manual');
    expect(exerciseBlock({ window: false, manual: false, shed: true })).toBe('shed');
    expect(exerciseBlock({ window: false, manual: false, shed: false })).toBeNull();
  });
  it('settings are kept within their limits', () => {
    expect(defaultConfig().valveExercise).toEqual({ enabled: true, days: 7, hour: 11 });
    expect(sanitizeConfig({ valveExercise: { enabled: false, days: 1, hour: 23 } }).valveExercise).toEqual({ enabled: false, days: 3, hour: 21 });
    expect(sanitizeConfig({ valveExercise: { days: '10', hour: '6' } }).valveExercise).toEqual({ enabled: true, days: 10, hour: 6 });
    expect(sanitizeConfig({ learningDays: 200 }).learningDays).toBe(90);
    expect(sanitizeConfig({}).learningDays).toBe(60);
  });
});

describe('valve exercise in the calculation', () => {
  const until = Date.parse('2026-07-14T09:15:00Z');
  const now = Date.parse('2026-07-14T09:00:00Z');
  it('raises the target above the room maximum for its minutes, and says why', () => {
    const d = evaluateZone(ctx({ now, valveExercise: { target: 28, until, days: 9 } }, { maxTemp: 25 }));
    expect(d.target).toBe(28);
    expect(d.reasons[d.headline].code).toBe('valve.exercise');
    expect(d.steps.at(-1)).toMatchObject({ code: 'valveExercise', value: 28 });
  });
  it('never against an open window or a temperature set by hand, and not after its time', () => {
    expect(evaluateZone(ctx({ now, windowActive: true, windowSince: now - HOUR, valveExercise: { target: 28, until, days: 9 } })).target).toBeLessThan(28);
    expect(evaluateZone(ctx({ now, manualTarget: { target: 20, until: now + HOUR }, valveExercise: { target: 28, until, days: 9 } })).target).toBe(20);
    expect(evaluateZone(ctx({ now: until + MIN, valveExercise: { target: 28, until, days: 9 } })).target).toBeLessThan(28);
  });
});

describe('when the heat was last on', () => {
  it('is read from the kept samples, the hourly summaries, or the start of what is kept', () => {
    let clock = 50 * DAY;
    const l = new LearningService({ read: () => null, write: () => {} }, () => clock);
    expect(l.lastHeatAt('z')).toBeNull();
    const at = (heating: boolean | null, target = 21) => {
      l.sample('z', { roomTemp: 21, target, outdoor: 15, heating });
      clock += 10 * MIN;
    };
    at(false);
    expect(l.lastHeatAt('z')).toBe(50 * DAY); // nothing on yet: watched since the first sample
    at(true);
    const heatAt = clock - 10 * MIN;
    for (let i = 0; i < 20; i++) at(false);
    expect(l.lastHeatAt('z')).toBe(heatAt);
    at(null, 22); // no signal, but clearly below what it should be: the thermostat heats
    expect(l.lastHeatAt('z')).toBe(clock - 10 * MIN);
    expect(l.exercisedAt('z')).toBeNull();
    l.markExercised('z', clock);
    expect(l.exercisedAt('z')).toBe(clock);
  });
});

describe('valve exercise in the app', () => {
  const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };
  const START = Date.parse('2026-07-14T09:00:00Z'); // 11:00 in Oslo, summer
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A light water floor that has had its heat off for `idleDays` (and on before that), then the app starts at 11:00. */
  function build(idleDays: number, over: { window?: boolean } = {}) {
    const learning = new LearningService({ read: () => null, write: () => {} });
    for (let t = START - (idleDays + 1) * DAY; t < START; t += 10 * MIN) {
      vi.setSystemTime(t);
      learning.sample('Bath', { roomTemp: 23, target: 21, outdoor: 16, heating: t < START - idleDays * DAY });
    }
    vi.setSystemTime(START);
    const logs: string[] = [];
    const gw = new FakeGateway();
    gw.addDevice({ id: 'out', zoneId: 'root', capabilities: ['measure_temperature'], values: { measure_temperature: 16 }, updated: { measure_temperature: Date.now() } });
    gw.addZone('Bath', 'Bath');
    gw.addThermostat('t-Bath', 'Bath', 21, 23, ['thermostat_state']);
    gw.getDevice('t-Bath')!.values.thermostat_state = false;
    const cfg = defaultConfig();
    cfg.climate.curve = [{ t: 0, offset: 0 }];
    cfg.climate.useForecast = false;
    cfg.climate.outdoorDeviceId = 'out';
    const zone = { ...defaultZone('Bath', 'Bath', 'hydronicLight'), thermostats: [{ deviceId: 't-Bath', enabled: true }] };
    if (over.window) {
      gw.addDevice({ id: 'win', zoneId: 'Bath', capabilities: ['alarm_contact'], values: { alarm_contact: true } });
      zone.contacts = [{ deviceId: 'win', kind: 'window' }];
    }
    cfg.zones = [zone];
    const data: Record<string, unknown> = { config: cfg };
    const store = { get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
    const director: Director = new Director({
      store,
      gateway: gw,
      climate: new ClimateService({ gateway: gw, getConfig: () => director.getConfig().climate, getLocation: () => null, fetchJson: async () => ({}), store, storeKey: 'climate', log: () => {} }),
      price: new PriceService({ getConfig: () => director.getConfig().price, getTimezone: () => TZ, fetchJson: async () => [], store, storeKey: 'prices', log: () => {} }),
      learning,
      timers,
      getTimezone: () => TZ,
      getLang: () => 'en',
      log: (m: string) => void logs.push(m),
    });
    const eventLog = () => director.getLog(500).map((e: { text: string }) => e.text);
    return { gw, director, logs, learning, eventLog };
  }

  async function run(gw: FakeGateway, minutes: number, heating?: () => boolean) {
    for (let m = 0; m < minutes; m += 5) {
      if (heating) gw.emit('t-Bath', 'thermostat_state', heating());
      gw.emit('t-Bath', 'measure_temperature', 23);
      gw.emit('out', 'measure_temperature', 16);
      await vi.advanceTimersByTimeAsync(5 * MIN);
    }
  }

  it('opens the valve of a room that has not heated for 9 days, says why, and goes back after 15 minutes', async () => {
    const { gw, director, logs, learning, eventLog } = build(9);
    await director.start();
    await run(gw, 5);
    expect(gw.getDevice('t-Bath')!.values.target_temperature).toBe(28);
    expect(logs.find((l) => l.startsWith('[valve exercise] Bath:'))).toMatch(/has not opened for 9 days \(heat last on .*; the limit is 7 days\): 28 °C for 15 min/);
    expect(eventLog().some((l) => /Bath: valve exercise\. The heat has not been on for 9 days/.test(l))).toBe(true);
    // the thermostat calls for heat: the valve opens
    await run(gw, EXERCISE_MINUTES + 5, () => true);
    expect(gw.getDevice('t-Bath')!.values.target_temperature).toBeLessThan(28);
    expect(logs.some((l) => /\[valve exercise\] Bath: done after 15 min; the thermostat called for heat/.test(l))).toBe(true);
    expect(eventLog().some((l) => /valve exercise done, the thermostat heated and the valve opened/.test(l))).toBe(true);
    expect(learning.exercisedAt('Bath')).not.toBeNull();
    // the next day it does not run again: the valve opened a day ago
    gw.emit('t-Bath', 'thermostat_state', false);
    await run(gw, 24 * 60);
    expect(logs.filter((l) => /\[valve exercise\] Bath: the valve has not opened/.test(l))).toHaveLength(1);
    director.stop();
  });

  it('says so when the thermostat did not start heating', async () => {
    const { gw, director, eventLog } = build(9);
    await director.start();
    await run(gw, EXERCISE_MINUTES + 10, () => false);
    expect(eventLog().some((l) => /the thermostat did not start heating/.test(l))).toBe(true);
    director.stop();
  });

  it('does not run in a room whose heat was on in the last days (the heating season)', async () => {
    const { gw, director, logs } = build(2);
    await director.start();
    await run(gw, 60);
    expect(logs.some((l) => l.startsWith('[valve exercise]'))).toBe(false);
    expect(gw.getDevice('t-Bath')!.values.target_temperature).not.toBe(28);
    director.stop();
  });

  it('waits for an open window, says so once, and is not run in a room that is not water-heated', async () => {
    const { gw, director, logs, eventLog } = build(9, { window: true });
    await director.start();
    await run(gw, 60);
    expect(logs.filter((l) => /\[valve exercise\] Bath: due \(9 days without the valve opening\) but waits: window/.test(l))).toHaveLength(1);
    expect(eventLog().filter((l) => /valve exercise is due .* but waits: a window is open/.test(l))).toHaveLength(1);
    // the window closes: it runs
    gw.emit('win', 'alarm_contact', false);
    await run(gw, 10);
    expect(gw.getDevice('t-Bath')!.values.target_temperature).toBe(28);
    director.stop();
  });

  it('is not run when it is turned off', async () => {
    const { gw, director, logs } = build(9);
    await director.saveConfig({ ...director.getConfig(), valveExercise: { enabled: false, days: 7, hour: 11 } });
    await director.start();
    await run(gw, 30);
    expect(logs.some((l) => l.startsWith('[valve exercise]'))).toBe(false);
    director.stop();
  });
});
