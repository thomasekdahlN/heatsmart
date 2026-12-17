import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimateService } from '../lib/climate/ClimateService';
import { defaultConfig, defaultZone } from '../lib/config';
import { Director, Timers } from '../lib/Director';
import { evaluateZone } from '../lib/engine/pipeline';
import { zoneThermal } from '../lib/engine/thermal';
import { fitModel, Row } from '../lib/learning/analyze';
import { LearningService, PREHEAT_FACTOR_MAX } from '../lib/learning/LearningService';
import { seedModel } from '../lib/engine/thermal';
import { PriceService } from '../lib/price/PriceService';
import { SolarService } from '../lib/solar/SolarService';
import { at, ctx, person, TZ } from './helpers/ctx';
import { FakeGateway } from './helpers/fakeGateway';

const HOUR = 3600000;

describe('preheating aims at the temperature the room is really heated to', () => {
  const away = { mode: 'away' as const, since: 1, source: 'persons' as const };
  const now = at(2026, 1, 14, 12);
  const cold = { temp: -10, avg7: null, stale: false };
  const curve = [{ t: -10, offset: 1 }, { t: 10, offset: 0 }];

  it('on a cold day it starts earlier, for Home plus the weather offset, and says so in the hold', () => {
    const run = (withCurve: boolean) => {
      const c = ctx({ now, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: now + 30 * HOUR }, roomTemp: 18, outdoor: cold });
      c.config = { ...c.config, climate: { ...c.config.climate, curve: withCurve ? curve : [{ t: 0, offset: 0 }] } };
      return evaluateZone(c);
    };
    const from = (d: ReturnType<typeof evaluateZone>) => {
      const [h, m] = String(d.reasons.find((r) => r.code === 'preheat.waiting')?.params?.from).split(':').map(Number);
      return h * 60 + m;
    };
    // both wait; with the +1 °C offset the room has one degree more to go, so it starts earlier
    expect(from(run(true))).toBeLessThan(from(run(false)));
    const started = evaluateZone({ ...ctx({ now, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: now + 2 * HOUR }, roomTemp: 18, outdoor: cold }), config: { ...ctx().config, climate: { ...ctx().config.climate, curve } } });
    expect(started.state).toBe('preheat');
    expect(started.target).toBe(22);
    expect(started.preheatHold).toMatchObject({ wanted: 21, aim: 22, fromTemp: 18, startedAt: now });
  });

  it('a preheat that is kept carries where it started', () => {
    const c = ctx({ now, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: now + 2 * HOUR }, roomTemp: 18 });
    const first = evaluateZone(c);
    const later = evaluateZone({ ...c, now: now + HOUR, roomTemp: 19.5, preheatHold: first.preheatHold });
    expect(later.preheatHold).toEqual(first.preheatHold);
  });
});

describe('the sun on its way', () => {
  const now = at(2026, 4, 10, 8);

  it('a drop that has started is kept down to 0.1 °C, so the target does not flip at the edge', () => {
    const sunny = zoneThermal(defaultZone('z', 'Room'), { k: 0.06, H: 1.2, S: 2 });
    let found = false;
    for (let g = 0.4; g < 1.2 && !found; g += 0.005) {
      const base = ctx({ now, roomTemp: 20.5, thermal: sunny, solarKw: () => g });
      const fresh = evaluateZone(base);
      const kept = evaluateZone({ ...base, sunDropBefore: 0.5 });
      if (fresh.target === 21 && kept.target < 21) {
        found = true;
        expect(fresh.sunDrop).toBe(0);
        expect(kept.sunDrop).toBeGreaterThanOrEqual(0.1);
        expect(kept.sunDrop).toBeLessThan(0.3);
      }
    }
    expect(found).toBe(true);
  });

  it('a room that keeps its heat looks further ahead: sun in five hours lets a slow floor stop now, a quick room not', () => {
    const z = defaultZone('z', 'Room', 'hydronic');
    const later = (ms: number) => (ms >= now + 5 * HOUR && ms < now + 8 * HOUR ? 0.8 : 0);
    const slow = zoneThermal(z, { k: Math.log(20 / 18) / 16, H: 0.6, S: 2 }); // 16 h to lose 2 °C: looks 8 h ahead
    const quick = zoneThermal(z, { k: Math.log(20 / 18) / 4, H: 2, S: 2 }); // 4 h: looks 3 h ahead
    expect(evaluateZone(ctx({ now, roomTemp: 21, thermal: slow, solarKw: later }, z)).steps.map((s) => s.code)).toContain('sun');
    expect(evaluateZone(ctx({ now, roomTemp: 21, thermal: quick, solarKw: later }, z)).steps.map((s) => s.code)).not.toContain('sun');
  });
});

describe('learning how long preheats really take', () => {
  it('follows the measured ratio on a log scale, the first preheat counts half, and a new model starts again', () => {
    let clock = 0;
    const l = new LearningService({ read: () => null, write: () => {} }, () => clock);
    expect(l.preheatFactor('z', 'preset')).toBe(1);
    l.recordPreheat('z', 'preset', 2);
    expect(l.preheatFactor('z', 'preset')).toBeCloseTo(Math.SQRT2, 3);
    l.recordPreheat('z', 'preset', 2);
    expect(l.preheatFactor('z', 'preset')).toBeGreaterThan(Math.SQRT2);
    expect(l.preheatRecord('z')).toMatchObject({ runs: 2, basis: 'preset' });
    // never beyond the limits, however wrong one preheat looks
    for (let i = 0; i < 20; i++) l.recordPreheat('z', 'preset', 100);
    expect(l.preheatFactor('z', 'preset')).toBeLessThanOrEqual(PREHEAT_FACTOR_MAX);
    // the room got its own model: the factor belonged to the preset and starts again
    expect(l.preheatFactor('z', 'learned')).toBe(1);
    l.recordPreheat('z', 'learned', 0.5);
    expect(l.preheatRecord('z')).toMatchObject({ runs: 1, basis: 'learned' });
    clock = 1;
  });

  it('a correction above 1 saved before early preheats were counted is forgotten once; one below 1, or a new one, is kept', () => {
    const saved = (preheat: object) => JSON.stringify({ zones: { z: { rows: [], preheat } } });
    const old = new LearningService({ read: () => saved({ factor: 1.91, runs: 3, basis: 'learned', updatedAt: 1 }), write: () => {} });
    expect(old.preheatRecord('z')).toBeNull();
    expect(old.preheatFactor('z', 'learned')).toBe(1);
    const quick = new LearningService({ read: () => saved({ factor: 0.8, runs: 3, basis: 'learned', updatedAt: 1 }), write: () => {} });
    expect(quick.preheatFactor('z', 'learned')).toBe(0.8);
    const fresh = new LearningService({ read: () => saved({ factor: 1.4, runs: 3, basis: 'learned', updatedAt: 1, v: 2 }), write: () => {} });
    expect(fresh.preheatFactor('z', 'learned')).toBe(1.4);
    fresh.recordPreheat('z', 'learned', 1);
    expect(fresh.preheatRecord('z')).toMatchObject({ v: 2 });
  });
});

describe('the room learns from its preheats in the app', () => {
  const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-14T11:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  function build() {
    const logs: string[] = [];
    const gw = new FakeGateway();
    gw.addZone('living', 'Living');
    gw.addThermostat('t1', 'living', 18, 20);
    const cfg = defaultConfig();
    cfg.climate.curve = [{ t: 0, offset: 0 }];
    cfg.climate.useForecast = false;
    cfg.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    cfg.zones = [{ ...defaultZone('living', 'Living', 'hydronic'), thermostats: [{ deviceId: 't1', enabled: true }] }];
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: false } });
    const data: Record<string, unknown> = { config: cfg };
    const store = { get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
    const learning = new LearningService({ read: () => null, write: () => {} });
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
    return { gw, director, learning, logs };
  }

  it('the log says what a preheat that starts was worked out from, once', async () => {
    const { gw, director, logs } = build();
    await director.start();
    gw.emit('t1', 'measure_temperature', 18);
    director.setExpectedArrival(Date.now() + 2 * HOUR);
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(director.getSnapshot('living')?.state).toBe('preheat');
    const lines = logs.filter((l) => l.startsWith('[preheat]'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[preheat\] Living: starts for the arrival at 14:00 \(21\.0 °C, aim 21\.0 °C\) from 18\.0 °C, outdoor unknown \(5 °C assumed\): preset model, 5\.0 h per 2 °C says \d+\.\d h, × 1\.00 learned from earlier preheats, with margin \d+\.\d h$/);
    director.stop();
  });

  it('a room that gets there much faster than its model: the next preheat starts later', async () => {
    const { gw, director, learning } = build();
    await director.start();
    gw.emit('t1', 'measure_temperature', 18);
    director.setExpectedArrival(Date.now() + 2 * HOUR);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')?.state).toBe('preheat');
    // the water floor's starting values say about 7 h for 18 → 21 °C; it is there in one hour
    await vi.advanceTimersByTimeAsync(HOUR);
    gw.emit('t1', 'measure_temperature', 21);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    const rec = learning.preheatRecord('living');
    expect(rec).toMatchObject({ runs: 1, basis: 'preset' });
    expect(rec!.factor).toBeLessThan(0.7);
    // the next preheat uses it: the snapshot shows the factor in use
    expect(director.getSnapshot('living')?.learned?.preheatFactor).toBeCloseTo(rec!.factor, 2);
    expect(director.getSnapshot('living')?.learned).toMatchObject({ preheatRuns: 1 });
    director.stop();
  });

  it('a room that is warm hours before its time is counted too, so the correction can come down again', async () => {
    // the arrival is 12 h ahead; the preheat starts when the model says (a few hours before) and the room is there after one
    // hour, well over an hour before its time; the preheat is let go at once (the room coasts), and that must not throw
    // the measurement away: only counting the preheats that end late or in their last hour lets the correction only go up
    const { gw, director, learning } = build();
    await director.start();
    gw.emit('t1', 'measure_temperature', 18);
    director.setExpectedArrival(Date.now() + 12 * HOUR);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')?.state).not.toBe('preheat');
    for (let i = 0; i < 11 * 12 && director.getSnapshot('living')?.state !== 'preheat'; i++) await vi.advanceTimersByTimeAsync(5 * 60000);
    expect(director.getSnapshot('living')?.state).toBe('preheat');
    await vi.advanceTimersByTimeAsync(HOUR);
    gw.emit('t1', 'measure_temperature', 21);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')?.state).not.toBe('preheat'); // let go: the room is warm long before its time
    const rec = learning.preheatRecord('living');
    expect(rec).toMatchObject({ runs: 1, basis: 'preset' });
    expect(rec!.factor).toBeLessThan(0.7);
    director.stop();
  });

  it('a room that is late is counted at the pace it kept; one that has stalled short of its aim is not', async () => {
    const late = build();
    await late.director.start();
    late.gw.emit('t1', 'measure_temperature', 18);
    late.director.setExpectedArrival(Date.now() + 2 * HOUR);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    for (const t of [18.5, 19, 19.5]) {
      await vi.advanceTimersByTimeAsync(35 * 60000);
      late.gw.emit('t1', 'measure_temperature', t);
    }
    await vi.advanceTimersByTimeAsync(20 * 60000);
    const rec = late.learning.preheatRecord('living');
    expect(rec).toMatchObject({ runs: 1 });
    // it was late only because it was told two hours before: at its pace (1.5 °C in 2 h) it needs about 4 h for 3 °C, less than
    // the 7 h the water floor's starting values say, so the next preheat starts later, not earlier
    expect(rec!.factor).toBeGreaterThan(0.6);
    expect(rec!.factor).toBeLessThan(0.9);
    late.director.stop();

    vi.setSystemTime(new Date('2026-01-15T11:00:00Z'));
    const stalled = build();
    await stalled.director.start();
    stalled.gw.emit('t1', 'measure_temperature', 18);
    stalled.director.setExpectedArrival(Date.now() + 3 * HOUR);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    await vi.advanceTimersByTimeAsync(30 * 60000);
    stalled.gw.emit('t1', 'measure_temperature', 20); // up quickly, then nothing more for over an hour
    await vi.advanceTimersByTimeAsync(2.6 * HOUR);
    expect(stalled.learning.preheatRecord('living')).toBeNull();
    stalled.director.stop();
  });
});

describe('the learned model has to prove itself on the last week', () => {
  /** A room (k 0.03, H 1.2) for 35 days, heated by a thermostat on a day/night table, 0 °C outside. */
  function simulate(sensorBroken = false): Row[] {
    const rows: Row[] = [];
    let T = 20;
    let u = 0;
    for (let m = 0; m < 35 * 1440; m += 5) {
      const hour = (m / 60) % 24;
      const want = hour >= 6 && hour < 22 ? 21 : 18;
      if (T < want - 0.2) u = 1;
      else if (T > want + 0.2) u = 0;
      // a broken room sensor reads a random temperature
      const shown = sensorBroken ? 15 + ((m * 7919) % 100) / 10 : T;
      rows.push([m, Math.round(shown * 10), want * 2, 0, u, null]);
      T += (1.2 * u - 0.03 * T) * (5 / 60);
    }
    return rows;
  }

  it('a model that tells the last week better than the preset is used; one fitted on nonsense is not', () => {
    const prior = seedModel('hydronic');
    const good = fitModel(simulate(), prior, 35 * 1440);
    expect(good.enough).toBe(true);
    expect(good.fitError).not.toBeNull();
    expect(good.fitError!).toBeLessThan(good.presetError!);
    expect(good.usable).toBe(true);
    const bad = fitModel(simulate(true), prior, 35 * 1440);
    expect(bad.enough).toBe(true);
    expect(bad.usable).toBe(false);
  });

  it('a quick room that reaches its target in minutes and then switches on and off still gets a model of its own', () => {
    // a panel heater (H 4, k 0.03): it never heats a full half-hour at 21 °C, but often more than half of one
    const rows: Row[] = [];
    let T = 20;
    let u = 0;
    for (let m = 0; m < 35 * 1440; m += 5) {
      const hour = (m / 60) % 24;
      const want = hour >= 6 && hour < 22 ? 21 : 19;
      const out = -10 + 4 * Math.sin((hour / 24) * 2 * Math.PI);
      if (T < want - 0.3) u = 1;
      else if (T > want + 0.3) u = 0;
      rows.push([m, Math.round(T * 10), want * 2, Math.round(out * 10), u, null]);
      T += (4 * u - 0.03 * (T - out)) * (5 / 60);
    }
    const fit = fitModel(rows, seedModel('panel'), 35 * 1440);
    expect(fit.heatSamples).toBeGreaterThanOrEqual(96);
    expect(fit.usable).toBe(true);
  });
});

describe('the sun forecast with snow, and its history for learning', () => {
  it('asks for the snow depth, lets snow brighten the windows, and keeps the history usable after the forecast has aged', async () => {
    let clock = Date.UTC(2026, 1, 10, 12, 0);
    const store: Record<string, unknown> = {};
    const urls: string[] = [];
    let snow = 0.2; // m
    const svc = new SolarService({
      getLocation: () => ({ lat: 59.91, lon: 10.75 }),
      fetchJson: async (url) => {
        urls.push(url);
        const time: number[] = [];
        for (let i = -24; i <= 48; i++) time.push(Math.floor(clock / 1000) + i * 3600);
        return { hourly: { time, direct_normal_irradiance_instant: time.map(() => 500), diffuse_radiation_instant: time.map(() => 80), snow_depth: time.map(() => snow) } };
      },
      store: { get: (k) => store[k], set: (k, v) => void (store[k] = JSON.parse(JSON.stringify(v))) },
      storeKey: 'solar',
      now: () => clock,
      log: () => {},
    });
    await svc.update(true);
    expect(urls[0]).toContain('snow_depth');
    const noon = Date.UTC(2026, 1, 10, 11, 0);
    const north = svc.verticalKw(noon, 0) as number;
    // without snow the same hour gives a north window less
    snow = 0;
    clock += 6 * HOUR;
    await svc.update(true);
    const bare = svc.verticalKw(noon, 0) as number;
    expect(north).toBeGreaterThan(bare * 1.5);
    // two days on without a new forecast: nothing for steering, but the past hours are still there for learning
    clock += 40 * HOUR;
    expect(svc.verticalKw(noon, 0)).toBeNull();
    expect(svc.historyKw(noon, 0)).toBeCloseTo(bare, 6);
  });

  it('the learning uses the kept sun history instead of what was forecast when the sample was taken', () => {
    let clock = 40 * 86400000;
    const l = new LearningService({ read: () => null, write: () => {} }, () => clock);
    const z = defaultZone('z', 'Z');
    let asked = 0;
    for (let m = 0; m < 60; m++) {
      l.sample('z', { roomTemp: 20, target: 21, outdoor: 0, heating: true, sun: 999 });
      clock += 5 * 60000;
    }
    l.analyzeIfDue([z], true, () => (ms: number) => {
      asked++;
      return ms >= 0 ? 0.1 : null;
    });
    expect(asked).toBeGreaterThan(0);
  });

  it('a heat pump that turns itself down is learned from its power, not taken for full heat whenever the room is below its temperature', () => {
    // an air-to-air heat pump (H 2 at its full 1000 W, k 0.03) that slows down as the room nears its temperature and says nothing to
    // Homey about it; outdoors 0 °C, a day/night table
    const simulate = (withPower: boolean): Row[] => {
      const rows: Row[] = [];
      let T = 19;
      for (let m = 0; m < 35 * 1440; m += 10) {
        const hour = (m / 60) % 24;
        const want = hour >= 6 && hour < 22 ? 21 : 18;
        const gap = want - T;
        const share = gap > -0.2 ? Math.min(1, Math.max(0.15, (gap + 0.2) / 1.5)) : 0;
        rows.push([m, Math.round(T * 10), want * 2, 0, 3, null, withPower ? Math.round(share * 1000) : null]);
        T += (2 * share - 0.03 * T) * (10 / 60);
      }
      return rows;
    };
    const prior = seedModel('airToAir');
    const guessed = fitModel(simulate(false), prior, 35 * 1440);
    const measured = fitModel(simulate(true), prior, 35 * 1440);
    expect(guessed.fullPowerW).toBeNull();
    expect(measured.fullPowerW).toBeGreaterThan(800);
    expect(measured.fullPowerW).toBeLessThanOrEqual(1000);
    // from its power the room is about as quick as it is; guessing "on" makes it look much slower
    expect(measured.H).toBeGreaterThan(1.6);
    expect(measured.H).toBeLessThan(2.6);
    expect(guessed.H).toBeLessThan(measured.H * 0.8);
  });
});
