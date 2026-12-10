import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimateService } from '../lib/climate/ClimateService';
import { defaultConfig, defaultZone, sanitizeConfig } from '../lib/config';
import { Director, DirectorEvent, Timers } from '../lib/Director';
import { evaluateZone } from '../lib/engine/pipeline';
import { preheatLeadMs, zoneThermal } from '../lib/engine/thermal';
import { fitModel, Row } from '../lib/learning/analyze';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { MIN_CALL_INTERVAL_MS, SolarService } from '../lib/solar/SolarService';
import { albedoFor, facingDegrees, sunPosition, verticalIrradiance } from '../lib/solar/sun';
import { ZoneConfig } from '../lib/types';
import { FakeGateway } from './helpers/fakeGateway';
import { at, ctx, TZ } from './helpers/ctx';

const OSLO = { lat: 59.91, lon: 10.75 };
const HOUR = 3600000;

describe('where the sun is and what reaches a window', () => {
  it('knows the sun in Oslo: high at midsummer noon and due south, low at midwinter noon, below the horizon at night', () => {
    const noon = sunPosition(Date.UTC(2026, 5, 21, 11, 20), OSLO.lat, OSLO.lon);
    expect(noon.elevation).toBeGreaterThan(52);
    expect(noon.elevation).toBeLessThan(55);
    expect(Math.abs(noon.azimuth - 180)).toBeLessThan(8);
    const winter = sunPosition(Date.UTC(2026, 11, 21, 11, 20), OSLO.lat, OSLO.lon);
    expect(winter.elevation).toBeGreaterThan(5);
    expect(winter.elevation).toBeLessThan(8.5);
    expect(sunPosition(Date.UTC(2026, 5, 21, 22, 0), OSLO.lat, OSLO.lon).elevation).toBeLessThan(0);
    const morning = sunPosition(Date.UTC(2026, 5, 21, 6, 0), OSLO.lat, OSLO.lon); // 08:00 local: sun in the east
    expect(morning.azimuth).toBeGreaterThan(80);
    expect(morning.azimuth).toBeLessThan(120);
  });

  it('lets a south window have the beam at noon, a north window only the sky and the ground, and nothing direct at night', () => {
    const rad = Math.PI / 180;
    // the ground reflects 20 % of the light on it (direct on the ground plus diffuse), and a window sees half the ground
    const ground = 0.5 * 0.2 * (800 * Math.sin(53.5 * rad) + 100);
    const south = verticalIrradiance(800, 100, 53.5, 180, facingDegrees('s') as number);
    const north = verticalIrradiance(800, 100, 53.5, 180, facingDegrees('n') as number);
    expect(south).toBeCloseTo(800 * Math.cos(53.5 * rad) + 50 + ground, 5);
    expect(north).toBeCloseTo(50 + ground, 5);
    expect(verticalIrradiance(0, 40, -5, 0, 180)).toBeCloseTo(20 + 0.1 * 40, 5);
    expect(facingDegrees('none')).toBeNull();
    // snow on the ground: a north window gets three times the reflected light
    expect(verticalIrradiance(800, 100, 53.5, 180, 0, albedoFor(10)) - 50).toBeCloseTo(3 * ground, 5);
    expect(albedoFor(null)).toBe(0.2);
    expect(albedoFor(1)).toBe(0.2);
    // a sun just above the horizon is mostly behind terrain and houses: its beam fades in from 1° to 5°
    expect(verticalIrradiance(500, 0, 0.5, 180, 180)).toBeCloseTo(0.5 * 0.2 * 500 * Math.sin(0.5 * rad), 5);
    expect(verticalIrradiance(500, 0, 3, 180, 180)).toBeLessThan(0.6 * 500);
    expect(verticalIrradiance(500, 0, 6, 180, 180)).toBeGreaterThan(0.99 * 500 * Math.cos(6 * rad));
    expect(facingDegrees('w')).toBe(270);
  });
});

describe('learning the sun term of a room', () => {
  /** A room (k 0.06, H 1.2, S 2) simulated for a month, heated by a thermostat on 21 °C, 0 °C outside. */
  function simulate(S: number, withSun: boolean): Row[] {
    const rows: Row[] = [];
    let T = 20;
    for (let m = 0; m < 30 * 24 * 60; m += 5) {
      const hour = (m / 60) % 24;
      const day = Math.floor(m / 1440);
      const cloud = day % 3 === 1 ? 0.2 : 1; // every third day is grey
      const g = hour > 7 && hour < 17 ? Math.sin(((hour - 7) / 10) * Math.PI) * 0.6 * cloud : 0; // kW/m²
      const u = T < 21 ? 1 : 0;
      rows.push([m, Math.round(T * 10), 42, 0, u, withSun ? Math.round(g * 1000) : null]);
      T += (1.2 * u - 0.06 * T + S * g) * (5 / 60);
    }
    return rows;
  }

  it('finds how much the sun warms the room, and leaves it at zero when there is no sun data', () => {
    const prior = { k: 0.06, H: 1.2 };
    const withSun = fitModel(simulate(2, true), prior, 30 * 24 * 60);
    expect(withSun.usable).toBe(true);
    expect(withSun.sunSamples).toBeGreaterThan(40);
    expect(withSun.S).toBeGreaterThan(1.2);
    expect(withSun.S).toBeLessThan(3);
    expect(withSun.k).toBeGreaterThan(0.045);
    expect(withSun.k).toBeLessThan(0.075);
    // the same room with only twelve days of data: plenty of sunny windows, but too few different days for the sun term
    const twelve = simulate(2, true).filter((r) => r[0] < 12 * 1440);
    const short = fitModel(twelve, prior, 12 * 1440);
    expect(short.sunSamples).toBeGreaterThan(120);
    expect(short.sunDays).toBeLessThan(14);
    expect(short.S).toBe(0);
    const without = fitModel(simulate(2, false), prior, 30 * 24 * 60);
    expect(without.S).toBe(0);
    expect(without.sunSamples).toBe(0);
  });
});

describe('using the sun', () => {
  const zone = defaultZone('z', 'Room');
  const sunny = zoneThermal(zone, { k: 0.06, H: 1.2, S: 2 });
  const now = at(2026, 4, 10, 8);

  it('starts the preheat later when sunshine is on the way', () => {
    const without = preheatLeadMs(zone, 17, 21, 5, sunny);
    const withSun = preheatLeadMs(zone, 17, 21, 5, sunny, { solar: () => 0.5, nowMs: now });
    expect(withSun).toBeLessThan(without);
    expect(preheatLeadMs(zone, 17, 21, 5, { ...sunny, S: 0 }, { solar: () => 0.5, nowMs: now })).toBe(without); // no learned sun term: as before
  });

  it('a slow room gets the time the model says, up to 48 h, with or without the sun simulation', () => {
    // a light electric floor (quick starting values), but a learned room that is very slow: about 37 h for 17 → 21 °C at 0 °C outside
    const quick = defaultZone('q', 'Q', 'electricLight');
    const slow = zoneThermal(quick, { k: 0.01, H: 0.3, S: 1 });
    const plain = Math.log((0.3 - 0.17) / (0.3 - 0.21)) / 0.01;
    const lead = preheatLeadMs(quick, 17, 21, 0, slow, { solar: () => 0, nowMs: now });
    expect(lead / 3600000).toBeCloseTo(plain * 1.1 + 0.25, 0);
    // beyond 48 h it is cut (10 → 21 °C: about 80 h)
    expect(preheatLeadMs(quick, 10, 21, 0, slow, { solar: () => 0, nowMs: now })).toBe(Math.round(48 * 3600000 * 1.1) + 15 * 60000);
  });

  it('lowers the target by what the sun will do, never more than 1 °C, and only in Home', () => {
    const base = ctx({ now, roomTemp: 20.5, thermal: sunny, solarKw: () => 1.0 });
    const d = evaluateZone(base);
    expect(d.target).toBe(20);
    expect(d.steps.map((s) => s.code)).toEqual(['base', 'sun']);
    expect(d.reasons.some((r) => r.code === 'sun.coast')).toBe(true);
    expect(evaluateZone(ctx({ now, roomTemp: 20.5, thermal: sunny })).target).toBe(21); // no forecast: no change
    expect(evaluateZone(ctx({ now, roomTemp: 20.5, thermal: { ...sunny, S: 0 }, solarKw: () => 1.0 })).target).toBe(21); // sun not learned
    expect(evaluateZone(ctx({ now, roomTemp: 20.5, thermal: sunny, solarKw: () => 0.01 })).target).toBe(21); // too little sun to matter
    expect(evaluateZone(ctx({ now, roomTemp: 20.5, thermal: sunny, solarKw: () => 1.0, modeOverride: { mode: 'boost', until: now + HOUR } })).state).toBe('boost');
    expect(evaluateZone(ctx({ now, roomTemp: 20.5, thermal: sunny, solarKw: () => 1.0, house: { mode: 'away', since: 1, source: 'persons' } })).state).toBe('away');
  });

  it('a room that is already warm after sunset is not "sun on the way"', () => {
    const evening = at(2026, 11, 12, 19, 30);
    const dark = (ms: number) => (ms < evening + 12 * HOUR ? 0 : 0.5); // the sun is down for the next hours
    const d = evaluateZone(ctx({ now: evening, roomTemp: 22.5, thermal: sunny, solarKw: dark }));
    expect(d.steps.map((s) => s.code)).not.toContain('sun');
    expect(d.reasons.some((r) => r.code === 'sun.coast')).toBe(false);
    // a weak sun on a warm room lowers the target only by what the sun adds, not by how warm the room already is
    const weak = evaluateZone(ctx({ now, roomTemp: 22.5, thermal: sunny, solarKw: () => 0.05 }));
    expect(21 - weak.target).toBeLessThanOrEqual(0.3);
  });
});

describe('the sun forecast service', () => {
  function hourly(from: number) {
    const time: number[] = [];
    for (let i = -24; i <= 48; i++) time.push(Math.floor(from / 1000) + i * 3600);
    return { hourly: { time, direct_normal_irradiance_instant: time.map(() => 500), diffuse_radiation_instant: time.map(() => 80) } };
  }

  function setup(opts: { fail?: () => boolean } = {}) {
    let clock = Date.UTC(2026, 3, 10, 12, 0);
    const store: Record<string, unknown> = {};
    let calls = 0;
    const urls: string[] = [];
    const changes: string[] = [];
    const make = () =>
      new SolarService({
        getLocation: () => OSLO,
        fetchJson: async (url) => {
          calls++;
          urls.push(url);
          if (opts.fail?.()) throw new Error('HTTP 503');
          return hourly(clock);
        },
        store: { get: (k) => store[k], set: (k, v) => void (store[k] = JSON.parse(JSON.stringify(v))) },
        storeKey: 'solar',
        now: () => clock,
        log: () => {},
        onStatusChange: (s) => changes.push(s),
      });
    return { make, store, changes, urls, calls: () => calls, advance: (ms: number) => void (clock += ms), now: () => clock };
  }

  it('is asked at most every 6 hours, also after a restart, and only when a room has a direction', async () => {
    const t = setup();
    const svc = t.make();
    await svc.update(false);
    expect(t.calls()).toBe(0); // no room has a direction: nothing is fetched
    expect(svc.snapshot().status).toBe('off');
    await svc.update(true);
    await svc.update(true);
    expect(t.calls()).toBe(1);
    t.advance(5 * HOUR + 59 * 60000);
    await svc.update(true);
    expect(t.calls()).toBe(1);
    // a restart does not ask again either
    const restarted = t.make();
    await restarted.update(true);
    expect(t.calls()).toBe(1);
    expect(restarted.available).toBe(true);
    t.advance(2 * 60000);
    await restarted.update(true);
    expect(t.calls()).toBe(2);
    expect(MIN_CALL_INTERVAL_MS).toBe(6 * HOUR);
    expect(t.urls[0]).toContain('latitude=59.91');
    expect(t.urls[0]).not.toContain('59.9139'); // rounded: only an approximate position is sent
  });

  it('gives sunlight on a window from the forecast: a south window sees more at noon than a north one', async () => {
    const t = setup();
    const svc = t.make();
    await svc.update(true);
    const noon = Date.UTC(2026, 3, 10, 11, 30);
    const south = svc.verticalKw(noon, 180) as number;
    const north = svc.verticalKw(noon, 0) as number;
    expect(south).toBeGreaterThan(north);
    expect(north).toBeGreaterThan(0.03); // the diffuse light
    expect(svc.verticalKw(Date.UTC(2026, 3, 20, 12, 0), 180)).toBeNull(); // no forecast that far ahead
  });

  it('when the service does not answer: says so once, gives no sunlight, does not hammer it, and comes back', async () => {
    let failing = true;
    const t = setup({ fail: () => failing });
    const svc = t.make();
    await svc.update(true);
    expect(svc.snapshot().status).toBe('down');
    expect(svc.snapshot().error).toBe('HTTP 503');
    expect(svc.available).toBe(false);
    expect(svc.verticalKw(t.now(), 180)).toBeNull();
    t.advance(HOUR);
    await svc.update(true);
    await svc.update(true);
    expect(t.calls()).toBe(1); // a failed call counts too
    expect(t.changes).toEqual(['down']);
    failing = false;
    t.advance(6 * HOUR);
    await svc.update(true);
    expect(svc.snapshot().status).toBe('ok');
    expect(t.changes).toEqual(['down', 'ok']);
    expect(svc.verticalKw(t.now(), 180)).not.toBeNull();
  });
});

describe('the sun in the app', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-10T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };

  function build(facing: ZoneConfig['facing'], fetchOk: boolean, lang: 'en' | 'no' = 'en') {
    const gw = new FakeGateway();
    gw.addZone('living', 'Living');
    gw.addThermostat('t1', 'living', 18, 20);
    const cfg = defaultConfig();
    cfg.climate.curve = [{ t: 0, offset: 0 }];
    cfg.climate.useForecast = false;
    cfg.zones = [{ ...defaultZone('living', 'Living'), thermostats: [{ deviceId: 't1', enabled: true }], facing }];
    const data: Record<string, unknown> = { config: cfg };
    const store = { get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
    const events: DirectorEvent[] = [];
    let calls = 0;
    const solar = new SolarService({
      getLocation: () => OSLO,
      fetchJson: async () => {
        calls++;
        if (!fetchOk) throw new Error('timeout');
        const from = Date.now();
        const time: number[] = [];
        for (let i = -24; i <= 48; i++) time.push(Math.floor(from / 1000) + i * 3600);
        return { hourly: { time, direct_normal_irradiance_instant: time.map(() => 500), diffuse_radiation_instant: time.map(() => 80) } };
      },
      store,
      storeKey: 'solar',
      log: () => {},
      onStatusChange: (s, e) => director.solarStatusChanged(s, e),
    });
    const director: Director = new Director({
      store,
      gateway: gw,
      climate: new ClimateService({ gateway: gw, getConfig: () => director.getConfig().climate, getLocation: () => null, fetchJson: async () => ({}), store, storeKey: 'climate', log: () => {} }),
      price: new PriceService({ getConfig: () => director.getConfig().price, getTimezone: () => TZ, fetchJson: async () => [], store, storeKey: 'prices', log: () => {} }),
      learning: new LearningService({ read: () => null, write: () => {} }),
      solar,
      timers,
      getTimezone: () => TZ,
      getLang: () => lang,
      log: () => {},
      emit: (e) => events.push(e),
    });
    return { gw, director, events, calls: () => calls };
  }

  it('asks the forecast only for a room with a direction, and shows it as in use', async () => {
    const none = build('none', true);
    await none.director.start();
    expect(none.calls()).toBe(0);
    expect(none.director.getStatus().solar.status).toBe('off');
    none.director.stop();
    const south = build('s', true);
    await south.director.start();
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(south.calls()).toBe(1);
    expect(south.director.getStatus().solar).toMatchObject({ needed: true, status: 'ok' });
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(south.calls()).toBe(1); // minutes and hours of ticks, still one call
    south.director.stop();
  });

  it('keeps controlling the room when the forecast is down, tells the owner, and tells again when it is back', async () => {
    const down = build('s', false);
    await down.director.start();
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(down.gw.getDevice('t1')!.values.target_temperature).toBe(21); // the room is heated as usual
    expect(down.director.getStatus().solar).toMatchObject({ needed: true, status: 'down', error: 'timeout' });
    expect(down.director.getLog().some((e) => /sun forecast is not available \(timeout\)/.test(e.text))).toBe(true);
    expect(down.events.filter((e) => e.type === 'solar')).toEqual([{ type: 'solar', status: 'down', error: 'timeout' }]);
    down.director.stop();
  });

  it('exports the room history and the sun forecast history as tables (comma and point in English, semicolon and comma in Norwegian)', async () => {
    const en = build('s', true);
    await en.director.start();
    await vi.advanceTimersByTimeAsync(2 * 60000);
    const hist = en.director.exportHistoryCsv();
    expect(hist.filename).toBe('heatsmart-history.csv');
    const [head, ...rows] = hist.content.split('\n');
    expect(head).toBe('time (Europe/Oslo),room,room temperature °C,target °C,outdoor °C,heat on % of the hour,sunlight on the windows W/m²');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]).toMatch(/^2026-04-10 1\d:00,"Living",20\.0,21\.0,/);
    const sun = en.director.exportSunCsv();
    expect(sun.content.split('\n')[0]).toBe('time (Europe/Oslo),direct sunlight W/m²,diffuse sunlight W/m²');
    expect(sun.content.split('\n').length).toBe(1 + 73);
    expect(sun.content.split('\n')[1]).toMatch(/^2026-04-09 \d\d:\d\d,500,80$/);
    en.director.stop();
    const no = build('s', true, 'no');
    await no.director.start();
    await vi.advanceTimersByTimeAsync(2 * 60000);
    const h = no.director.exportHistoryCsv().content.split('\n');
    expect(h[0]).toBe('tid (Europe/Oslo);rom;romtemperatur °C;mål °C;ute °C;varme på % av timen;sollys på vinduene W/m²');
    expect(h[1]).toMatch(/^2026-04-10 1\d:00;"Living";20,0;21,0;/);
    no.director.stop();
  });

  it('a room has a direction in its settings, none by default', () => {
    expect(defaultZone('z', 'Z').facing).toBe('none');
    expect(sanitizeConfig({ zones: [{ id: 'z', name: 'Z', thermostats: [{ deviceId: 't', enabled: true }], facing: 'sw' }] }).zones[0].facing).toBe('sw');
    expect(sanitizeConfig({ zones: [{ id: 'z', name: 'Z', thermostats: [{ deviceId: 't', enabled: true }], facing: 'up' }] }).zones[0].facing).toBe('none');
  });
});
