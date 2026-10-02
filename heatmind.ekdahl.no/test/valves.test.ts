import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropDetector } from '../lib/engine/drop';
import { defaultConfig, defaultZone } from '../lib/config';
import { Director, Timers } from '../lib/Director';
import { ClimateService } from '../lib/climate/ClimateService';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { Config, ZoneConfig } from '../lib/types';
import { evaluateZone } from '../lib/engine/pipeline';
import { FakeGateway } from './helpers/fakeGateway';
import { ctx, TZ } from './helpers/ctx';

const MIN = 60000;
describe('DropDetector', () => {
  const feed = (d: DropDetector, temps: number[], start = 0, stepMin = 1) => temps.map((v, i) => (d.push(start + i * stepMin * MIN, v), start + i * stepMin * MIN));

  it('detects a quick drop when it is cold outside', () => {
    const d = new DropDetector();
    const times = feed(d, [21, 21, 21, 21, 21, 21, 20.6, 20.4, 20.3, 20.2]);
    const r = d.update(times[times.length - 1], { outdoor: -3, targetLoweredAt: null });
    expect(r.active).toBe(true);
  });

  it('ignores slow drift, mild outdoor and recent setpoint reductions', () => {
    const slow = new DropDetector();
    const t1 = feed(slow, [21, 20.95, 20.9, 20.85, 20.8, 20.75, 20.7, 20.65, 20.6, 20.55]);
    expect(slow.update(t1[t1.length - 1], { outdoor: -3, targetLoweredAt: null }).active).toBe(false);
    const mild = new DropDetector();
    const t2 = feed(mild, [21, 21, 21, 21, 21, 21, 20.4, 20.3, 20.2, 20.2]);
    expect(mild.update(t2[t2.length - 1], { outdoor: 18, targetLoweredAt: null }).active).toBe(false);
    const lowered = new DropDetector();
    const t3 = feed(lowered, [21, 21, 21, 21, 21, 21, 20.4, 20.3, 20.2, 20.2]);
    expect(lowered.update(t3[t3.length - 1], { outdoor: -3, targetLoweredAt: t3[t3.length - 1] - 10 * MIN }).active).toBe(false);
  });

  it('clears when the temperature recovers or after 30 minutes, then rests', () => {
    const d = new DropDetector();
    let times = feed(d, [21, 21, 21, 21, 21, 21, 20.4, 20.3, 20.2, 20.2]);
    let t = times[times.length - 1];
    expect(d.update(t, { outdoor: -3, targetLoweredAt: null }).active).toBe(true);
    t += MIN;
    d.push(t, 20.3);
    t += MIN;
    d.push(t, 20.5);
    t += MIN;
    d.push(t, 20.6);
    expect(d.update(t, { outdoor: -3, targetLoweredAt: null }).active).toBe(false);
    // immediately falling again does not retrigger during the cooldown
    times = feed(d, [20.6, 20.6, 20.0, 19.8, 19.7], t + MIN);
    expect(d.update(times[times.length - 1], { outdoor: -3, targetLoweredAt: null }).active).toBe(false);
  });
});

describe('window drop reason', () => {
  it('explains a detected drop differently from a contact sensor', () => {
    const d = evaluateZone(ctx({ windowActive: true, windowKind: 'drop', windowSince: Date.UTC(2026, 0, 14, 10, 50) }));
    expect(d.state).toBe('window');
    expect(d.reasons[d.headline].code).toBe('window.drop');
  });
});

// ───────────── Director integration ─────────────
function makeStore() {
  const data: Record<string, unknown> = {};
  return { data, get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
}
const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };

function setup(over: (c: Config, g: FakeGateway) => void = () => {}) {
  const gw = new FakeGateway();
  gw.addZone('living', 'Living');
  gw.addZone('hall', 'Hall');
  gw.addThermostat('t1', 'living', 18, 19, ['onoff']);
  gw.getDevice('t1')!.values.onoff = true;
  gw.addDevice({ id: 'sensor', zoneId: 'living', capabilities: ['measure_temperature'], values: { measure_temperature: 19.0 }, updated: { measure_temperature: Date.now() } });
  const cfg = defaultConfig();
  cfg.climate.useForecast = false;
  cfg.climate.curve = [{ t: 0, offset: 0 }];
  const z: ZoneConfig = { ...defaultZone('living', 'Living'), thermostats: [{ deviceId: 't1', enabled: true }], tempSensorId: 'sensor' };
  cfg.zones = [z];
  over(cfg, gw);
  const store = makeStore();
  store.data.config = cfg;
  const climate = new ClimateService({ gateway: gw, getConfig: () => d.getConfig().climate, getLocation: () => null, fetchJson: async () => ({}), store, storeKey: 'climate', log: () => {} });
  const d: Director = new Director({
    store,
    gateway: gw,
    climate,
    price: new PriceService({ getConfig: () => d.getConfig().price, getTimezone: () => TZ, fetchJson: async () => [], store, storeKey: 'prices', log: () => {} }),
    learning: new LearningService({ read: () => null, write: () => {} }),
    timers,
    getTimezone: () => TZ,
    getLang: () => 'en',
    log: () => {},
  });
  return { gw, d, cfg };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-14T11:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('Director drop detection (automatic without a window sensor)', () => {
  it('detects an open window from a temperature drop in a room without contact sensors', async () => {
    const { gw, d } = setup();
    const out = gw.addDevice({ id: 'out', zoneId: 'root', capabilities: ['measure_temperature'], values: { measure_temperature: -4 }, updated: { measure_temperature: Date.now() } });
    void out;
    const cfg = JSON.parse(JSON.stringify(d.getConfig()));
    cfg.climate.outdoorDeviceId = 'out';
    await d.saveConfig(cfg);
    await d.start();
    for (const v of [21, 21, 21, 21, 21, 21]) {
      gw.emit('sensor', 'measure_temperature', v);
      gw.emit('out', 'measure_temperature', -4);
      await vi.advanceTimersByTimeAsync(MIN);
    }
    for (const v of [20.5, 20.3, 20.2]) {
      gw.emit('sensor', 'measure_temperature', v);
      gw.emit('out', 'measure_temperature', -4);
      await vi.advanceTimersByTimeAsync(MIN);
    }
    expect(d.getSnapshot('living')?.state).toBe('window');
    expect(d.getSnapshot('living')?.reasonShort).toMatch(/Open window \(sudden temperature drop\)/);
    expect(d.getLog()[0].text).toMatch(/12°C\. Open window \(sudden temperature drop\)/); // the log says why
    await d.stop();
  });

  it('is not used in rooms that have a window sensor', async () => {
    const { gw, d } = setup((c, g) => {
      g.addDevice({ id: 'win', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
      c.zones[0].contacts = [{ deviceId: 'win', kind: 'window' }];
      g.addDevice({ id: 'out', zoneId: 'root', capabilities: ['measure_temperature'], values: { measure_temperature: -4 }, updated: { measure_temperature: Date.now() } });
      c.climate.outdoorDeviceId = 'out';
    });
    await d.start();
    for (const v of [21, 21, 21, 21, 21, 21, 20.5, 20.3, 20.2]) {
      gw.emit('sensor', 'measure_temperature', v);
      gw.emit('out', 'measure_temperature', -4);
      await vi.advanceTimersByTimeAsync(MIN);
    }
    expect(d.getSnapshot('living')?.state).not.toBe('window');
    await d.stop();
  });
});
