import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimateService } from '../lib/climate/ClimateService';
import { defaultConfig, defaultZone } from '../lib/config';
import { Director, Timers } from '../lib/Director';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { Config } from '../lib/types';
import { FakeGateway } from './helpers/fakeGateway';
import { TZ } from './helpers/ctx';

const MIN = 60000;
const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };

function setup(over: (cfg: Config, gw: FakeGateway) => void = () => {}) {
  const gw = new FakeGateway();
  gw.addZone('office', 'Office');
  gw.addThermostat('old', 'office', 18, 20);
  gw.addDevice({ id: 'lamp', name: 'Lamp', zoneId: 'office', class: 'light', capabilities: ['onoff'], values: { onoff: false } });
  const cfg = defaultConfig();
  cfg.onboarded = true;
  cfg.climate.useForecast = false;
  cfg.zones = [{ ...defaultZone('office', 'Office', 'panel'), thermostats: [{ deviceId: 'old', enabled: true }], rule: { type: 'micro', holdMinutes: 30 } }];
  cfg.zones[0].setpoints.holiday = 13;
  over(cfg, gw);
  const data: Record<string, unknown> = { config: cfg };
  const store = { get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
  const logs: string[] = [];
  const notes: string[] = [];
  const director: Director = new Director({
    store,
    gateway: gw,
    climate: new ClimateService({ gateway: gw, getConfig: () => director.getConfig().climate, getLocation: () => null, fetchJson: async () => ({}), store, storeKey: 'climate', log: () => {} }),
    price: new PriceService({ getConfig: () => director.getConfig().price, getTimezone: () => TZ, fetchJson: async () => [], store, storeKey: 'prices', log: () => {} }),
    learning: new LearningService({ read: () => null, write: () => {} }),
    timers,
    getTimezone: () => TZ,
    getLang: () => 'en',
    log: (m) => void logs.push(m),
    notify: (text) => void notes.push(text),
  });
  const eventLog = () => director.getLog(200).map((e: { text: string }) => e.text);
  return { gw, director, logs, notes, eventLog };
}

describe('rooms follow Homey', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T09:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('a thermostat swapped in two steps: the room is kept with its settings and a warning, and takes the new one in use', async () => {
    const { gw, director, logs, notes } = setup();
    await director.start();
    // the old thermostat is removed in Homey
    gw.devices.delete('old');
    await director.refreshDevices();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    const room = director.getConfig().zones.find((z) => z.id === 'office')!;
    expect(room.thermostats).toEqual([]);
    expect(room.rule).toEqual({ type: 'micro', holdMinutes: 30 });
    expect(room.setpoints.holiday).toBe(13);
    expect(director.getStatus().zones.map((z) => z.id)).toEqual(['office']);
    expect(director.getSnapshot('office')!.warnings.some((w) => /no thermostat/.test(w))).toBe(true);
    expect(notes.some((n) => /Office: The room has no thermostat/.test(n))).toBe(true);
    expect(logs.some((l) => /Office: its last thermostat is gone; the room is kept/.test(l))).toBe(true);
    // the new one is placed in the room: taken in use, with the room's settings as they were
    gw.addThermostat('new', 'office', 18, 20);
    await director.refreshDevices();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    const after = director.getConfig().zones.find((z) => z.id === 'office')!;
    expect(after.thermostats).toEqual([{ deviceId: 'new', enabled: true }]);
    expect(after.rule).toEqual({ type: 'micro', holdMinutes: 30 });
    expect(director.getSnapshot('office')!.warnings.some((w) => /no thermostat/.test(w))).toBe(false);
    expect(gw.writes.some((w) => w.deviceId === 'new' && w.capabilityId === 'target_temperature')).toBe(true);
    director.stop();
  });

  it('a new thermostat in a room HeatSmart does not control makes it a room, with its contacts and motion sensors', async () => {
    const { gw, director, logs, eventLog } = setup();
    await director.start();
    gw.addZone('den', 'Den');
    gw.addDevice({ id: 'win', name: 'Window den', zoneId: 'den', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    gw.addDevice({ id: 'pir', name: 'Motion den', zoneId: 'den', capabilities: ['alarm_motion'], values: { alarm_motion: false } });
    gw.addThermostat('t-den', 'den', 18, 20);
    await director.refreshDevices();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    const den = director.getConfig().zones.find((z) => z.id === 'den')!;
    expect(den).toMatchObject({ name: 'Den', enabled: true, thermostats: [{ deviceId: 't-den', enabled: true }], motionDeviceIds: ['pir'] });
    expect(den.contacts).toEqual([{ deviceId: 'win', kind: 'window' }]);
    expect(director.getSnapshot('den')).toBeTruthy();
    expect(logs.some((l) => /Den: a new thermostat was placed in it in Homey, so it is now a room HeatSmart controls/.test(l))).toBe(true);
    expect(eventLog().some((l) => /Den: a new thermostat was placed in this room in Homey/.test(l))).toBe(true);
    director.stop();
  });

  it('a room left out on purpose is not taken over, and nothing is added before the setup is done', async () => {
    const left = setup((c, g) => {
      g.addZone('garage', 'Garage');
      g.addThermostat('t-garage', 'garage', 10, 8);
      void c;
    });
    await left.director.start();
    await left.director.refreshDevices();
    expect(left.director.getConfig().zones.map((z) => z.id)).toEqual(['office']);
    left.director.stop();

    const fresh = setup((c) => void (c.onboarded = false));
    await fresh.director.start();
    fresh.gw.addZone('den', 'Den');
    fresh.gw.addThermostat('t-den', 'den', 18, 20);
    await fresh.director.refreshDevices();
    expect(fresh.director.getConfig().zones.map((z) => z.id)).toEqual(['office']);
    fresh.director.stop();
  });

  it('a room whose zone is deleted in Homey is let go', async () => {
    const { gw, director } = setup();
    await director.start();
    gw.devices.delete('old');
    gw.zones = gw.zones.filter((z) => z.id !== 'office');
    await director.refreshDevices();
    director.stop();
    // the zone list is looked at when the app starts
    await director.start();
    expect(director.getConfig().zones).toEqual([]);
    director.stop();
  });

  it('on Holiday a temperature turned on the thermostat is put back to the Holiday temperature', async () => {
    const { gw, director, logs } = setup();
    await director.start();
    director.setZoneMode('office', 'holiday', 48);
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(gw.getDevice('old')!.values.target_temperature).toBe(13);
    gw.emit('old', 'target_temperature', 25);
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(director.getSnapshot('office')!.state).toBe('holiday');
    expect(gw.getDevice('old')!.values.target_temperature).toBe(13);
    expect(logs.some((l) => /Office: 25 °C set on the thermostat while the room is on Holiday/.test(l))).toBe(true);
    director.stop();
  });

  it('a value outside the room minimum and maximum that HeatSmart did not set is a glitch, not a change by hand', async () => {
    const { gw, director, logs } = setup((cfg) => { cfg.zones[0].maxTemp = 26; });
    await director.start();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    const before = gw.getDevice('old')!.values.target_temperature;
    // a heat pump that starts again and reports its top value (Ole, 2026-12: 30 °C at 02:00)
    gw.emit('old', 'target_temperature', 30);
    await vi.advanceTimersByTimeAsync(3 * MIN);
    expect(director.getSnapshot('office')!.state).not.toBe('manual');
    expect(gw.getDevice('old')!.values.target_temperature).toBe(before);
    expect(logs.some((l) => /reported 30 °C, outside the room's .*–26 °C/.test(l))).toBe(true);
    // a value inside the range is still a change by hand
    gw.emit('old', 'target_temperature', 24);
    await vi.advanceTimersByTimeAsync(1 * MIN);
    expect(director.getSnapshot('office')!.state).toBe('manual');
    director.stop();
  });
});
