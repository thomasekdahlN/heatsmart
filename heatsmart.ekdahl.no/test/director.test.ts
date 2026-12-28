import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimateService } from '../lib/climate/ClimateService';
import { defaultCalendars, defaultConfig, defaultZone } from '../lib/config';
import { Director, DirectorEvent, Timers } from '../lib/Director';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { Config, HeatingType, ZoneConfig } from '../lib/types';
import { AIR_TO_AIR_COP_CURVE, copAt } from '../lib/heatingTypes';
import { FakeGateway } from './helpers/fakeGateway';
import { TZ } from './helpers/ctx';

function makeStore(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  return { data, get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
}

const timers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h),
};

function setup(over: (cfg: Config, gw: FakeGateway) => void = () => {}, store = makeStore(), fetchJson: (url: string) => Promise<unknown> = async () => []) {
  const gw = new FakeGateway();
  gw.addZone('living', 'Living room');
  gw.addThermostat('t1', 'living', 18, 20);
  const cfg = defaultConfig();
  cfg.climate.curve = [{ t: 0, offset: 0 }];
  cfg.climate.useForecast = false;
  const zone: ZoneConfig = { ...defaultZone('living', 'Living room', 'hydronic'), thermostats: [{ deviceId: 't1', enabled: true }] };
  cfg.zones = [zone];
  over(cfg, gw);
  store.data.config = cfg;
  const events: DirectorEvent[] = [];
  const notes: string[] = [];
  const climate = new ClimateService({
    gateway: gw,
    getConfig: () => director.getConfig().climate,
    getLocation: () => null,
    fetchJson: async () => ({}),
    store,
    storeKey: 'climate',
    log: () => {},
  });
  const director: Director = new Director({
    store,
    gateway: gw,
    climate,
    price: new PriceService({ getConfig: () => director.getConfig().price, getTimezone: () => TZ, fetchJson, store, storeKey: 'prices', log: () => {} }),
    learning: new LearningService({ read: () => null, write: () => {} }),
    timers,
    getTimezone: () => TZ,
    getLang: () => 'en',
    log: () => {},
    emit: (e) => events.push(e),
    notify: (text) => notes.push(text),
  });
  return { gw, director, store, events, notes };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-14T11:00:00Z')); // 12:00 Oslo, Wednesday
});
afterEach(() => vi.useRealTimers());

describe('Director', () => {
  it('writes the decided target to the thermostat in active mode', async () => {
    const { gw, director } = setup();
    await director.start();
    expect(gw.writes).toEqual([{ deviceId: 't1', capabilityId: 'target_temperature', value: 21 }]);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'home', target: 21 });
    director.stop();
  });

  it('follows people: away after the delay, trip after 12 h, holiday after 36 h', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: true } });
    await director.start();
    expect(director.getStatus().house.mode).toBe('home');
    gw.emit('dev-p', 'presence', false);
    await vi.advanceTimersByTimeAsync(31 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(20);
    await vi.advanceTimersByTimeAsync(12 * 3600000);
    expect(director.getStatus().house.mode).toBe('trip');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(17); // half past midnight: the night temperature 19 minus 2
    await vi.advanceTimersByTimeAsync(24 * 3600000);
    expect(director.getStatus().house.mode).toBe('holiday');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(16); // the fixed Holiday temperature, day and night
    director.stop();
  });

  it('an expected arrival makes every room preheat for it, and ends when someone comes home', async () => {
    const { gw, director, store } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: true } });
    await director.start();
    gw.emit('dev-p', 'presence', false);
    await vi.advanceTimersByTimeAsync(31 * 60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'away', target: 20 });
    // days away: the room stays at its level until the preheat has to begin
    director.setExpectedArrival(Date.now() + 20 * 3600000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().house.expectedArrival).toBe(director.getExpectedArrival());
    expect(director.getSnapshot('living')?.state).toBe('holiday'); // on holiday at once, with the date known
    // close to the arrival the room heats to the Home temperature
    director.setExpectedArrival(Date.now() + 20 * 60000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'preheat', target: 21 });
    // it is kept with the rest of the state
    await vi.advanceTimersByTimeAsync(60000);
    expect((store.data.runtime as { expectedArrival: number | null }).expectedArrival).toBe(director.getExpectedArrival());
    // somebody comes home: the arrival is over
    gw.emit('dev-p', 'presence', true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getExpectedArrival()).toBeNull();
    expect(director.getSnapshot('living')?.state).toBe('home');
    director.stop();
  });

  it('an expected arrival warms the rooms that follow the house, and the rooms of the person named; not the other rooms', async () => {
    const { gw, director } = setup((c, g) => {
      c.persons = [
        { id: 'dad', name: 'Dad', source: { type: 'device', id: 'dev-dad' }, countsForHouse: true, schedule: [], exceptions: [] },
        { id: 'kid', name: 'Kid', source: { type: 'device', id: 'dev-kid' }, countsForHouse: true, schedule: [], exceptions: [] },
      ];
      const room = (id: string, rule: ZoneConfig['rule']): ZoneConfig => ({ ...defaultZone(id, id), thermostats: [{ deviceId: `t-${id}`, enabled: true }], rule });
      c.zones = [room('house', { type: 'house' }), room('dad', { type: 'people', personIds: ['dad'] }), room('kid', { type: 'people', personIds: ['kid'] }), room('two', { type: 'minPeople', min: 2 }), room('motion', { type: 'micro', holdMinutes: 20 })];
      for (const z of c.zones) {
        g.addZone(z.id, z.id);
        g.addThermostat(`t-${z.id}`, z.id, 18, 20);
      }
      g.addDevice({ id: 'dev-dad', capabilities: ['presence'], values: { presence: false } });
      g.addDevice({ id: 'dev-kid', capabilities: ['presence'], values: { presence: false } });
    });
    await director.start();
    await vi.advanceTimersByTimeAsync(40 * 60000);
    const states = () => Object.fromEntries(['house', 'dad', 'kid', 'two', 'motion'].map((id) => [id, director.getSnapshot(id)?.state]));
    expect(states()).toEqual({ house: 'away', dad: 'away', kid: 'away', two: 'away', motion: 'away' });
    // nobody named: the rooms that follow the house
    expect(director.setExpectedArrival(Date.now() + 20 * 60000)).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(states()).toEqual({ house: 'preheat', dad: 'holiday', kid: 'holiday', two: 'holiday', motion: 'holiday' });
    // Dad is coming: his room too, not the kid's
    director.setExpectedArrival(Date.now() + 20 * 60000, 'dad');
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(states()).toEqual({ house: 'preheat', dad: 'preheat', kid: 'away', two: 'away', motion: 'away' });
    expect(director.getExpectedArrivalPerson()).toBe('dad');
    // somebody who is not in the settings cannot be coming
    expect(director.setExpectedArrival(Date.now() + 3600000, 'nobody')).toBe(false);
    director.stop();
    void gw;
  });

  it('the widgets show the house, who is home and the arrival, and every active room', async () => {
    const { director } = setup((c, g) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
      const off: ZoneConfig = { ...defaultZone('off', 'Off room'), enabled: false, thermostats: [{ deviceId: 't-off', enabled: true }] };
      g.addZone('off', 'Off room');
      g.addThermostat('t-off', 'off', 18, 20);
      const second: ZoneConfig = { ...defaultZone('bath', 'Bath'), thermostats: [{ deviceId: 't-bath', enabled: true }] };
      g.addZone('bath', 'Bath');
      g.addThermostat('t-bath', 'bath', 18, 20);
      c.zones.push(off, second);
    });
    await director.start();
    const { arrivalWidget, houseWidget, roomsWidget } = await import('../lib/widgets');
    const tz = 'Europe/Oslo';
    let h = houseWidget(director, 'en', Date.now());
    expect(h).toMatchObject({ mode: 'home', forced: false, persons: [{ id: 'p', name: 'Pat', home: true }] });
    let a = arrivalWidget(director, 'en', tz, Date.now());
    expect(a).toMatchObject({ arrival: { at: null, text: '', personId: null }, persons: [{ id: 'p', name: 'Pat' }] });
    const snap = director.getStatus().house;
    expect(snap).toMatchObject({ peopleHome: 1, houseLevel: 0 });
    expect(typeof director['houseSnapshot']().savingsTodayKwh).toBe('number');
    expect(a.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(a.locale).toBe('en-GB');
    expect(h.strings['ui.lastSeen']).toBe('last seen {ago}');
    expect(h.strings['ui.agoDay']).toBeTruthy();
    expect(h.strings['ui.modeLegend']).toBeUndefined(); // the widget carries no explanations
    expect(h.strings['ui.mode.trip']).toBe('Trip');
    expect(h.strings['ui.arrival.title']).toBeUndefined(); // the arrival has its own widget
    expect(a.strings['ui.arrival.title']).toBe('Coming home');
    director.setHouseMode('away');
    director.setExpectedArrival(Date.now() + 26 * 3600000, 'p');
    await vi.advanceTimersByTimeAsync(2 * 60000);
    h = houseWidget(director, 'en', Date.now());
    a = arrivalWidget(director, 'en', tz, Date.now());
    expect(h).toMatchObject({ mode: 'away', forced: true });
    expect(a.arrival).toMatchObject({ personId: 'p' });
    expect(a.arrival.text).toMatch(/Thu|Fri/);
    const r = roomsWidget(director, 'en');
    expect(r.rooms.map((x) => x.name)).toEqual(['Bath', 'Living room']); // sorted, and a room that is switched off is not listed
    expect(r.rooms[0]).toMatchObject({ choice: 'auto', mode: 'away' });
    expect(r.strings['ui.widget.noRooms']).toBeTruthy();
    director.stop();
  });

  it('tells the flows who came home or left, when a time was given, and when a room starts to preheat; the timeline hears of the first preheat', async () => {
    const { gw, director, events, notes } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: true } });
    await director.start();
    gw.emit('dev-p', 'presence', false);
    await vi.advanceTimersByTimeAsync(31 * 60000);
    expect(events.filter((e) => e.type === 'personHomeChanged')).toEqual([{ type: 'personHomeChanged', person: 'Pat', home: false, peopleHome: 0 }]);
    director.setExpectedArrival(Date.now() + 20 * 3600000, 'p');
    const set = events.find((e) => e.type === 'arrivalSet');
    expect(set).toMatchObject({ type: 'arrivalSet', personId: 'p', person: 'Pat' });
    expect(notes).toEqual([]);
    director.setExpectedArrival(Date.now() + 20 * 60000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    const pre = events.filter((e) => e.type === 'preheatStarted');
    expect(pre).toHaveLength(1);
    expect(pre[0]).toMatchObject({ zone: 'Living room', target: 21 });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/Preheating for your arrival .*Living room/);
    gw.emit('dev-p', 'presence', true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(events.filter((e) => e.type === 'personHomeChanged').pop()).toEqual({ type: 'personHomeChanged', person: 'Pat', home: true, peopleHome: 1 });
    director.stop();
  });

  it('a thermostat that stays unavailable is a problem: the alarm comes on after 15 minutes and one message is sent', async () => {
    const { gw, director, notes } = setup();
    await director.start();
    expect(director['houseSnapshot']().problem).toBe(false);
    gw.getDevice('t1')!.available = false;
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(director['houseSnapshot']().problem).toBe(false);
    expect(notes).toEqual([]);
    await vi.advanceTimersByTimeAsync(8 * 60000);
    expect(director['houseSnapshot']().problem).toBe(true);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^Living room: The thermostat is not responding/);
    await vi.advanceTimersByTimeAsync(60 * 60000);
    expect(notes).toHaveLength(1); // not again
    gw.getDevice('t1')!.available = true;
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director['houseSnapshot']().problem).toBe(false);
    director.stop();
  });

  it('the messages can be switched off in the settings', async () => {
    const { gw, director, notes } = setup((c) => {
      c.notifications.devices = false;
    });
    await director.start();
    gw.getDevice('t1')!.available = false;
    await vi.advanceTimersByTimeAsync(20 * 60000);
    expect(notes).toEqual([]);
    expect(director['houseSnapshot']().problem).toBe(true); // the alarm does not depend on it
    director.stop();
  });

  it('giving an arrival date puts the rooms on Holiday at once, says why, and ends with the arrival', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: true } });
    await director.start();
    gw.emit('dev-p', 'presence', false);
    await vi.advanceTimersByTimeAsync(31 * 60000);
    // away for half an hour: the Away level, 20 °C
    expect(director.getSnapshot('living')).toMatchObject({ state: 'away', target: 20 });
    const before = director.getLog().length;
    // home in three days: Holiday now (16 °C), without waiting 36 hours
    director.setExpectedArrival(Date.now() + 3 * 86400000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().house.mode).toBe('holiday');
    expect(director.getSnapshot('living')).toMatchObject({ state: 'holiday', target: 16 });
    expect(director.getStatus().house.reason).toMatch(/^Home again \d\d\.\d\d \d\d:\d\d: Holiday until then/);
    const log = director.getLog();
    expect(log.length).toBe(before + 1);
    expect(log[0].text).toMatch(/^Living room: 20°C → 16°C\. Home again \d\d\.\d\d \d\d:\d\d: Holiday until then/);
    // forgetting the date puts the room back on its level
    director.setExpectedArrival(null);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'away', target: 20 });
    director.stop();
  });

  it('an expected arrival is forgotten two hours after its time, or when cleared', async () => {
    const { director } = setup();
    await director.start();
    director.setExpectedArrival(Date.now() + 3600000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getExpectedArrival()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(3 * 3600000 + 60000);
    expect(director.getExpectedArrival()).toBeNull();
    director.setExpectedArrival(Date.now() + 3600000);
    director.setExpectedArrival(null);
    expect(director.getExpectedArrival()).toBeNull();
    director.stop();
  });

  it('an unreadable presence value never turns an empty house into a home one', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: false } });
    await director.start();
    await vi.advanceTimersByTimeAsync(40 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    gw.getDevice('dev-p')!.values.presence = null; // the device reports nothing for a moment
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    gw.getDevice('dev-p')!.values.presence = false; // and is back, still away: the timers have not restarted
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    await vi.advanceTimersByTimeAsync(12 * 3600000);
    expect(director.getStatus().house.mode).toBe('trip');
    await vi.advanceTimersByTimeAsync(24 * 3600000);
    expect(director.getStatus().house.mode).toBe('holiday');
    director.stop();
  });

  it('motion in a motion room does not bring it home while nobody is home, and a stuck sensor is ignored', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
      c.zones[0].rule = { type: 'micro', holdMinutes: 20 };
      c.zones[0].motionDeviceIds = ['pir'];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: true } });
    gw.addDevice({ id: 'pir', zoneId: 'living', capabilities: ['alarm_motion'], values: { alarm_motion: false } });
    await director.start();
    gw.emit('dev-p', 'presence', false);
    await vi.advanceTimersByTimeAsync(40 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    gw.emit('pir', 'alarm_motion', true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'away', target: 20 });
    // somebody is home again: a sensor that has been "on" for hours is stuck, not a person
    gw.emit('dev-p', 'presence', true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getSnapshot('living')?.state).toBe('home'); // fresh motion counts
    gw.emit('pir', 'alarm_motion', true);
    await vi.advanceTimersByTimeAsync(2 * 3600000); // no further change from the sensor
    expect(director.getSnapshot('living')?.state).toBe('away');
    director.stop();
  });

  it('points out a stuck motion sensor, in the room status and in discovery', async () => {
    const { gw, director } = setup((c) => {
      c.zones[0].motionDeviceIds = ['pir'];
      c.zones[0].rule = { type: 'micro', holdMinutes: 20 }; // a room that uses its motion sensor
    });
    gw.addDevice({ id: 'pir', name: 'Sensor stue', zoneId: 'living', capabilities: ['alarm_motion'], values: { alarm_motion: true } });
    gw.getDevice('pir')!.updated.alarm_motion = Date.now() - 3 * 86400000; // "motion" for three days
    await director.start();
    expect(director.getStatus().zones.find((z) => z.id === 'living')?.warnings.join(' ')).toMatch(/Sensor stue.*(stuck|fastlåst)/);
    const found = (await director.discover()).zoneDevices.living.motion.find((m: any) => m.id === 'pir');
    expect(found?.stuckSince).toBeLessThan(Date.now() - 86400000);
    // a room that does not follow motion does not care about its sensor
    const other = JSON.parse(JSON.stringify(director.getConfig()));
    other.zones[0].rule = { type: 'house' };
    await director.saveConfig(other);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().zones.find((z) => z.id === 'living')?.warnings.join(' ')).not.toMatch(/Sensor stue/);
    other.zones[0].rule = { type: 'micro', holdMinutes: 20 };
    await director.saveConfig(other);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().zones.find((z) => z.id === 'living')?.warnings.join(' ')).toMatch(/Sensor stue/);
    gw.emit('pir', 'alarm_motion', false); // it lets go: the warning is gone
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(director.getStatus().zones.find((z) => z.id === 'living')?.warnings.join(' ')).not.toMatch(/Sensor stue/);
    director.stop();
  });

  it('a person added without a source is left out, and changing the source starts from scratch', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: false } });
    await director.start();
    director.setPersonPresent('p', false);
    await vi.advanceTimersByTimeAsync(40 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    // switching to a presence device that has not been picked yet: no source, so no say about the house
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.persons[0].source = { type: 'device', id: '' };
    cfg.persons.push({ id: 'q', name: 'Quinn', source: { type: 'manual', id: 'q' }, countsForHouse: true, schedule: [], exceptions: [] });
    await director.saveConfig(cfg);
    expect(director.getConfig().persons[0].source).toEqual({ type: 'device', id: '' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getStatus().house.persons.find((p) => p.id === 'p')?.unresolved).toBe(true);
    // pick the device (away): counts as away at once, with no 30 minute "still home" period
    director.setPersonPresent('q', false);
    cfg.persons[0].source = { type: 'device', id: 'dev-p' };
    await director.saveConfig(cfg);
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getStatus().house.persons.find((p) => p.id === 'p')).toMatchObject({ state: 'away', unresolved: false });
    await vi.advanceTimersByTimeAsync(31 * 60000); // Quinn's own grace period is over
    expect(director.getStatus().house.mode).toBe('away');
    director.stop();
  });

  it('drops removed thermostats and sensors, and activates a new thermostat in a room it controls', async () => {
    const { gw, director } = setup((c) => {
      c.zones[0].motionDeviceIds = ['pir'];
      c.zones[0].contacts = [{ deviceId: 'w1', kind: 'window' }];
      c.zones[0].tempSensorId = 'ts';
    });
    gw.addDevice({ id: 'pir', zoneId: 'living', capabilities: ['alarm_motion'], values: { alarm_motion: false } });
    gw.addDevice({ id: 'w1', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    gw.addDevice({ id: 'ts', zoneId: 'living', capabilities: ['measure_temperature'], values: { measure_temperature: 20 } });
    await director.start();
    expect(director.getConfig().zones[0].thermostats).toEqual([{ deviceId: 't1', enabled: true }]);
    // the thermostat stops responding: it is deleted in Homey and added again
    gw.devices.delete('t1');
    gw.devices.delete('pir');
    gw.devices.delete('w1');
    gw.devices.delete('ts');
    gw.addThermostat('t2', 'living', 20, 21);
    await director.refreshDevices();
    const z = director.getConfig().zones[0];
    expect(z.thermostats).toEqual([{ deviceId: 't2', enabled: true }]);
    expect(z.motionDeviceIds).toEqual([]);
    expect(z.contacts).toEqual([]);
    expect(z.tempSensorId).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(gw.writes.some((w) => w.deviceId === 't2')).toBe(true); // the new thermostat is controlled
    // a second thermostat appears in the room
    gw.addThermostat('t3', 'living', 20, 21);
    await director.refreshDevices();
    expect(director.getConfig().zones[0].thermostats).toEqual([{ deviceId: 't2', enabled: true }, { deviceId: 't3', enabled: true }]);
    // a settings page that was open before the change and saves its old list does not bring the removed devices back
    const stale = JSON.parse(JSON.stringify(director.getConfig()));
    stale.zones[0].thermostats = [{ deviceId: 't1', enabled: true }, { deviceId: 't2', enabled: true }];
    stale.zones[0].motionDeviceIds = ['pir'];
    const saved = await director.saveConfig(stale);
    expect(saved.zones[0].thermostats.map((t) => t.deviceId)).toEqual(['t2', 't3']);
    expect(saved.zones[0].motionDeviceIds).toEqual([]);
    // an unreadable device list never empties a room
    gw.devices.clear();
    await director.refreshDevices();
    expect(director.getConfig().zones[0].thermostats.length).toBe(2);
    director.stop();
  });

  it('adds new sensors to the room they are placed in, but never brings back one you left out', async () => {
    const { gw, director } = setup();
    gw.addDevice({ id: 'old-pir', zoneId: 'living', capabilities: ['alarm_motion'], values: { alarm_motion: false } }); // there before HeatSmart looked, and not picked
    await director.start();
    expect(director.getConfig().zones[0].motionDeviceIds).toEqual([]);
    gw.addDevice({ id: 'new-pir', zoneId: 'living', capabilities: ['alarm_motion'], values: { alarm_motion: false } });
    gw.addDevice({ id: 'new-win', name: 'Vindu stue', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    gw.addDevice({ id: 'new-door', name: 'Innerdør stue', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    gw.addDevice({ id: 'elsewhere', zoneId: 'root', capabilities: ['alarm_motion'], values: { alarm_motion: false } }); // not in a room HeatSmart controls
    await director.refreshDevices();
    const z = director.getConfig().zones[0];
    expect(z.motionDeviceIds).toEqual(['new-pir']);
    expect(z.contacts).toEqual([{ deviceId: 'new-win', kind: 'window' }]); // interior doors never count
    // the user removes the new motion sensor from the room: it is not added again
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones[0].motionDeviceIds = [];
    await director.saveConfig(cfg);
    await director.refreshDevices();
    expect(director.getConfig().zones[0].motionDeviceIds).toEqual([]);
    director.stop();
  });

  it('previews custody weeks: arrives Sunday 19:00 in odd weeks and leaves Sunday 19:00 a week later', async () => {
    const { director } = setup();
    await director.start();
    const person = { id: 'k', name: 'Kids', source: { type: 'manual', id: 'k' }, schedule: [{ id: 's', enabled: true, weeks: 'odd', arrivalDay: 0, arrivalTime: '19:00', departureDay: 0, departureTime: '19:00' }], exceptions: [] };
    const r = director.previewStays(person);
    expect(r.week).toBe(3); // Wednesday 14 January 2026
    expect(r.stays.length).toBeGreaterThanOrEqual(2);
    const [first, second] = r.stays;
    expect(new Date(first.start).toISOString()).toBe('2026-01-18T18:00:00.000Z'); // Sunday 19:00 Oslo
    expect(new Date(first.end).toISOString()).toBe('2026-01-25T18:00:00.000Z'); // the Sunday after: one week
    expect(new Date(second.start).toISOString()).toBe('2026-02-01T18:00:00.000Z'); // two weeks after the first arrival
    director.stop();
  });

  it('lists only visits that have not begun: one that is under way, or over, is not "coming"', async () => {
    const { director } = setup();
    await director.start();
    // Wednesday 14 January 2026 (week 3): the even-week visit from Sunday 11 January 19:00 is under way until Sunday 18 January
    const person = { id: 'k', name: 'Kids', source: { type: 'manual', id: 'k' }, schedule: [{ id: 's', enabled: true, weeks: 'even', arrivalDay: 0, arrivalTime: '19:00', departureDay: 0, departureTime: '19:00' }], exceptions: [] };
    const r = director.previewStays(person);
    expect(r.stays.length).toBeGreaterThanOrEqual(2);
    expect(r.stays.every((s) => s.start > Date.now())).toBe(true);
    expect(new Date(r.stays[0].start).toISOString()).toBe('2026-01-25T18:00:00.000Z'); // the next even-week Sunday, not the one a few days ago
    director.stop();
  });

  it('does not log drifts of less than half a degree, only the change once it adds up', async () => {
    const { gw, director } = setup((c, g) => {
      c.climate.curve = [{ t: 0, offset: 0 }, { t: 10, offset: -2 }];
      c.climate.seasonEnabled = false;
      c.climate.outdoorDeviceId = 'out';
      g.addDevice({ id: 'out', zoneId: 'root', capabilities: ['measure_temperature'], values: { measure_temperature: 0 }, updated: { measure_temperature: Date.now() } });
    });
    await director.start();
    // the outdoor temperature rises a tenth of a degree at a time: the weather offset follows it slowly
    for (let i = 1; i <= 60; i++) {
      gw.emit('out', 'measure_temperature', i / 10);
      await vi.advanceTimersByTimeAsync(10 * 60000);
    }
    const lines = director.getLog().filter((e) => e.kind === 'temperature').map((e) => /: ([\d.]+)°C → ([\d.]+)°C/.exec(e.text)).filter((m): m is RegExpExecArray => !!m);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(lines.length).toBeLessThanOrEqual(4); // a few real steps over six degrees, not a line for every tenth
    for (const m of lines) expect(Math.abs(Number(m[1]) - Number(m[2]))).toBeGreaterThanOrEqual(0.5);
    director.stop();
  });

  it('forced home brings the house home and ends when a person arrives', async () => {
    const { gw, director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'device', id: 'dev-p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    gw.addDevice({ id: 'dev-p', capabilities: ['presence'], values: { presence: false } });
    await director.start();
    await vi.advanceTimersByTimeAsync(40 * 60000);
    expect(director.getStatus().house.mode).toBe('away');
    director.setHouseMode('home');
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getStatus().house).toMatchObject({ mode: 'home', forced: true });
    gw.emit('dev-p', 'presence', true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getStatus().house).toMatchObject({ mode: 'home', forced: false });
    director.stop();
  });

  it('opens a window after the debounce and restores after closing', async () => {
    const { gw, director } = setup((c) => {
      c.zones[0].contacts = [{ deviceId: 'w1', kind: 'window' }];
    });
    gw.addDevice({ id: 'w1', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    gw.emit('w1', 'alarm_contact', true);
    await vi.advanceTimersByTimeAsync(100000);
    expect(director.getSnapshot('living')?.state).toBe('home'); // not yet: people may be passing through, 120 s
    await vi.advanceTimersByTimeAsync(30000);
    expect(director.getSnapshot('living')?.state).toBe('window');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(12);
    gw.emit('w1', 'alarm_contact', false);
    await vi.advanceTimersByTimeAsync(90000);
    expect(director.getSnapshot('living')?.state).toBe('window'); // close delay 120 s
    await vi.advanceTimersByTimeAsync(40000);
    expect(director.getSnapshot('living')?.state).toBe('home');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('interior doors never trigger the window state', async () => {
    const { gw, director } = setup((c) => {
      c.zones[0].contacts = [{ deviceId: 'd1', kind: 'interiorDoor' }];
    });
    gw.addDevice({ id: 'd1', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: true } });
    await director.start();
    await vi.advanceTimersByTimeAsync(120000);
    expect(director.getSnapshot('living')?.state).toBe('home');
    director.stop();
  });

  it('treats a change made on the thermostat itself as a manual override', async () => {
    const { gw, director } = setup();
    await director.start();
    gw.emit('t1', 'target_temperature', 23);
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'manual', target: 23 });
    director.stop();
  });

  it('ignores the echo of its own writes', async () => {
    const { gw, director } = setup();
    await director.start();
    gw.emit('t1', 'target_temperature', 21); // echo of our write
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getSnapshot('living')?.state).toBe('home');
    director.stop();
  });

  it('a thermostat that goes back to its old setpoint after our write is not a change by hand: the write is repeated', async () => {
    const { gw, director } = setup();
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    const writes = gw.writes.length;
    gw.emit('t1', 'target_temperature', 18); // the thermostat falls back to what it held before (it was 18 when we took over)
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(director.getSnapshot('living')?.state).toBe('home');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    expect(gw.writes.length).toBe(writes + 1);
    director.stop();
  });

  it('a thermostat that keeps going back is taken for a change by hand after a few tries', async () => {
    const { gw, director } = setup();
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('t1', 'target_temperature', 18);
      await vi.advanceTimersByTimeAsync(4 * 60000);
    }
    expect(director.getSnapshot('living')).toMatchObject({ state: 'manual', target: 18 });
    director.stop();
  });

  it('room chips override the mode and auto clears them', async () => {
    const { gw, director } = setup();
    await director.start();
    director.setZoneMode('living', 'away');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(20);
    expect(director.getSnapshot('living')?.modeChoice).toBe('away');
    director.setZoneMode('living', 'auto');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('manual target expires after the configured time', async () => {
    const { gw, director } = setup();
    await director.start();
    director.setZoneTarget('living', 24);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(24);
    await vi.advanceTimersByTimeAsync(241 * 60000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('keeps every thermostat in a room in sync', async () => {
    const { gw, director } = setup((c, g) => {
      g.addThermostat('t2', 'living', 15, 20);
      c.zones[0].thermostats.push({ deviceId: 't2', enabled: true });
    });
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('disabling a zone restores the original setpoints', async () => {
    const { gw, director } = setup();
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones[0].enabled = false;
    await director.saveConfig(cfg);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(18);
    expect(director.getSnapshot('living')?.state).toBe('disabled');
    director.stop();
  });

  it('removing a zone restores the original setpoints', async () => {
    const { gw, director } = setup();
    await director.start();
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones = [];
    await director.saveConfig(cfg);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(18);
    expect(director.getConfig().zones).toHaveLength(0);
    director.stop();
  });

  it('survives write failures', async () => {
    const { gw, director } = setup();
    gw.failWrites = true;
    await director.start();
    expect(director.getSnapshot('living')?.state).toBe('home');
    director.stop();
  });

  it('warns on the room and logs once when a thermostat does not answer, and logs when it answers again', async () => {
    const { gw, director } = setup();
    gw.failWrites = true;
    await director.start();
    await vi.advanceTimersByTimeAsync(11 * 60000); // retried twice, every 5 minutes
    expect(director.getSnapshot('living')!.warnings.some((w) => /does not answer when its temperature is set/.test(w))).toBe(true);
    const failed = director.getLog().filter((e) => e.kind === 'device' && /did not answer when set to 21°C \(write failed\)/.test(e.text));
    expect(failed).toHaveLength(1);
    expect(failed[0].text.startsWith('Living room: ')).toBe(true);
    gw.failWrites = false;
    await vi.advanceTimersByTimeAsync(6 * 60000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    expect(director.getLog().some((e) => e.kind === 'device' && /answers again after \d+ min and [2-9] tries without an answer/.test(e.text))).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    // three missed writes in a day: still pointed out, as a weak link, not as a thermostat that does not answer now
    const warnings = director.getSnapshot('living')!.warnings;
    expect(warnings.some((w) => /does not answer when/.test(w))).toBe(false);
    expect(warnings.some((w) => /did not answer \d+ times in the last day/.test(w))).toBe(true);
    director.stop();
  });

  it('emits flow events on house and zone changes', async () => {
    const { gw, director, events } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    await director.start();
    director.setPersonPresent('p', false);
    await vi.advanceTimersByTimeAsync(31 * 60000);
    expect(events.some((e) => e.type === 'houseModeChanged' && e.mode === 'away')).toBe(true);
    expect(events.some((e) => e.type === 'zoneStateChanged' && e.state === 'away')).toBe(true);
    expect(gw.writes.length).toBeGreaterThan(0);
    director.stop();
  });

  it('persists runtime so durations survive a restart', async () => {
    const store = makeStore();
    const first = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    }, store);
    await first.director.start();
    first.director.setPersonPresent('p', false);
    await vi.advanceTimersByTimeAsync(20 * 60000);
    first.director.stop();
    const second = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    }, store);
    await second.director.start();
    await vi.advanceTimersByTimeAsync(11 * 60000); // 31 min after the original departure
    expect(second.director.getStatus().house.mode).toBe('away');
    second.director.stop();
  });

  it('sheds rooms when the meter shows a power peak and restores them afterwards', async () => {
    const { gw, director, events } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.zones[0].heatingType = 'electric';
      c.zones[0].shed.nominalKw = 2;
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
    });
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(director.getSnapshot('living')?.state).toBe('shed');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(19);
    expect(director.getStatus().capacity.shedRooms).toHaveLength(1);
    expect(events.some((e) => e.type === 'capacity' && e.event.type === 'sheddingStarted')).toBe(true);
    for (let i = 0; i < 40; i++) {
      gw.emit('meter', 'measure_power', 500);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(director.getSnapshot('living')?.state).toBe('home');
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    // the log says that the end of the power limit is the reason for the way back up, not just who is home
    expect(director.getLog().some((e) => /^Living room: 19°C → 21°C\. Back under the power limit$/.test(e.text))).toBe(true);
    expect(director.getLog().some((e) => /21°C → 19°C\. Lowered to stay under the power limit/.test(e.text))).toBe(true);
    director.stop();
  });

  it('switches the hot water heater off first when the house draws too much, logs why, and keeps it on as long as it was off', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.zones[0].heatingType = 'electric';
      c.zones[0].shed.nominalKw = 2;
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', name: 'Bereder bryter', capabilities: ['onoff'], values: { onoff: true } });
    });
    await director.start();
    expect(director.getStatus().waterHeaters[0].lines[0]).toMatch(/switched off early/); // never switched off yet
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false);
    const off = director.getLog().find((e) => e.text.includes('Hot water tank: switched off'));
    expect(off?.text).toMatch(/switched off to stay under the power limit\. The house draws 9 kW, hour average expected .* kW \(limit 5 kW\)/);
    const why = director.getStatus().waterHeaters[0].lines;
    expect(why[0]).toMatch(/Off since .*: the house was drawing 9 kW/);
    expect(why[1]).toMatch(/Back on at .* at the latest \(at most 240 min off\)/);
    // the power falls: it comes on again, and says why
    for (let i = 0; i < 60 && gw.getDevice('wh')!.values.onoff !== true; i++) {
      gw.emit('meter', 'measure_power', 500);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    expect(director.getLog().some((e) => /Hot water tank: switched on again after \d+ min\. The hour average is now expected/.test(e.text))).toBe(true);
    const after = director.getStatus().waterHeaters[0].lines;
    expect(after[0]).toMatch(/^On since .*: the expected hour average fell/);
    expect(after[1]).toMatch(/It was off for \d+ min, so it stays on until/);
    // high power again straight away: it has not been on as long as it was off, so it stays on
    for (let i = 0; i < 2; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(20000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    director.stop();
  });

  it('brings the heater back after the longest time off, even when the power stays high, and then keeps it on as long', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 60 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', capabilities: ['onoff'], values: { onoff: true } });
    });
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false);
    for (let i = 0; i < 70 && gw.getDevice('wh')!.values.onoff !== true; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(60000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    expect(director.getStatus().waterHeaters[0].lines[0]).toMatch(/it had been off for the longest allowed time \(60 min\)/);
    expect(director.getStatus().waterHeaters[0].lines[1]).toMatch(/It was off for 6\d min, so it stays on until/);
    // it stays on while the 60 minutes it was off have not passed, whatever the power does
    for (let i = 0; i < 50; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(60000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    director.stop();
  });

  it('only switches a heater off for real: unavailable, switched off by hand or without a switch', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }, { id: 'w2', name: 'Ingen bryter', deviceId: null, powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', capabilities: ['onoff'], values: { onoff: false } }); // somebody switched it off
    });
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(director.getLog().some((e) => e.text.includes('Hot water tank'))).toBe(false);
    const st = director.getStatus().waterHeaters;
    expect(st[0].lines[0]).toMatch(/HeatSmart did not switch it off/);
    expect(st[1].lines[0]).toMatch(/No switch is picked/);
    director.stop();
  });

  it('a switch-off that reaches the heater but times out is still ours: the tank is switched on again, not left off as if by hand', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 60 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', capabilities: ['onoff'], values: { onoff: true } });
      g.lateOff.add('wh');
    });
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false); // the command did reach it
    expect(director.getStatus().waterHeaters[0].lines[0]).not.toMatch(/by hand/);
    for (let i = 0; i < 70 && gw.getDevice('wh')!.values.onoff !== true; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(60000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    director.stop();
  });

  it('turns a heater on again when it is removed or gets another switch while it is off', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', capabilities: ['onoff'], values: { onoff: true } });
    });
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false);
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.waterHeaters = [];
    await director.saveConfig(cfg);
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    director.stop();
  });

  it('stores heat in cheap hours for rooms that opted in (spot price)', async () => {
    const prices = Array.from({ length: 24 }, (_, h) => (h < 6 ? 0.4 : h < 12 ? 1.0 : 1.6));
    const day = (h: number) => `2026-01-14T${String(h).padStart(2, '0')}:00:00+01:00`;
    const fetchJson = async () => prices.map((p, h) => ({ NOK_per_kWh: p, time_start: day(h), time_end: h === 23 ? '2026-01-15T00:00:00+01:00' : day(h + 1) }));
    vi.setSystemTime(new Date('2026-01-14T02:00:00+01:00'));
    const { gw, director } = setup((c) => {
      c.price.type = 'spot';
    }, makeStore(), fetchJson);
    await director.start();
    // night setpoint is 19; cheap hour adds 1 °C
    expect(director.getSnapshot('living')).toMatchObject({ state: 'home', target: 20 });
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(20);
    expect(director.getStatus().price).toMatchObject({ type: 'spot', level: 'cheap' });
    director.stop();
  });

  it('accumulates estimated savings', async () => {
    const { director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
      c.zones[0].shed.nominalKw = 2;
      c.savings.copCurves[c.savings.plantType] = [{ t: 0, cop: 3 }]; // a flat COP of 3: enough saved in three hours to show (rounded to 0.1 kWh)
    });
    await director.start();
    director.setPersonPresent('p', false);
    await vi.advanceTimersByTimeAsync(40 * 60000);
    await vi.advanceTimersByTimeAsync(3 * 3600000);
    const s = director.getStatus().savings;
    expect(s.today.kwh).toBeGreaterThan(0);
    director.stop();
  });

  it('shows learned thermal values and their source on the room snapshot', async () => {
    const { director } = setup();
    await director.start();
    const l = director.getSnapshot('living')?.learned;
    expect(l).toMatchObject({ heatUpHours: 5, coastHours: 12, source: { heatUp: 'preset', coast: 'preset' }, usable: false });
    expect(l?.k).toBeCloseTo(l!.presetK, 9); // no learning yet: the model in use is the preset
    expect(l?.H).toBeCloseTo(l!.presetH, 9);
    director.stop();
  });

  it('logs only changes of the set temperature, with the reason', async () => {
    const { director } = setup((c) => {
      c.persons = [{ id: 'p', name: 'Pat', source: { type: 'manual', id: 'p' }, countsForHouse: true, schedule: [], exceptions: [] }];
    });
    await director.start();
    director.setPersonPresent('p', false); // not logged
    await vi.advanceTimersByTimeAsync(31 * 60000);
    const log = director.getLog();
    expect(log).toHaveLength(1);
    expect(log[0].text).toMatch(/^Living room: 21°C → 20°C\. Nobody is home/);
    director.stop();
  });

  it('does not mistake repeated events or rounding for a manual change', async () => {
    const { gw, director } = setup((c) => {
      c.zones[0].setpoints.calendars.forEach((cal) => { cal.temps = Array(24).fill(20.8); }); // not a multiple of the device step 0.5
    });
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    gw.emit('t1', 'target_temperature', 21); // repeated value (e.g. renewed subscription)
    await vi.advanceTimersByTimeAsync(2000);
    gw.emit('t1', 'target_temperature', 20.5); // a person changed it
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getSnapshot('living')?.state).toBe('manual');
    director.setZoneMode('living', 'auto');
    await vi.advanceTimersByTimeAsync(2000);
    gw.emit('t1', 'target_temperature', 21); // equals what HeatSmart wants (rounded): not manual
    await vi.advanceTimersByTimeAsync(2000);
    expect(director.getSnapshot('living')?.state).toBe('home');
    director.stop();
  });

  it('forgets manual temperatures when the app restarts', async () => {
    const store = makeStore();
    const first = setup(() => {}, store);
    await first.director.start();
    first.director.setZoneTarget('living', 24);
    await vi.advanceTimersByTimeAsync(1000);
    first.director.stop();
    const second = setup(() => {}, store);
    await second.director.start();
    expect(second.director.getSnapshot('living')?.state).toBe('home');
    second.director.stop();
  });

  it('an unreachable thermostat does not hold up the other rooms, and is not retried every minute', async () => {
    const { gw, director } = setup((c, g) => {
      g.addZone('bed', 'Bedroom');
      g.addThermostat('t2', 'bed', 15, 18);
      g.slowDevices.add('t1');
      const z2 = { ...defaultZone('bed', 'Bedroom'), thermostats: [{ deviceId: 't2', enabled: true }] };
      c.zones.push(z2);
    });
    await director.start(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(21); // written while t1 is still timing out
    await vi.advanceTimersByTimeAsync(12000);
    await vi.advanceTimersByTimeAsync(2 * 60000);
    expect(gw.writes.filter((w) => w.deviceId === 't1')).toHaveLength(0);
    director.stop();
  });

  it('a thermostat belongs to the room it is placed in, not to its parent zone', async () => {
    const { gw, director } = setup((c, g) => {
      g.addZone('floor', 'Floor');
      g.zones.find((z) => z.id === 'living')!.parent = 'floor';
      const parent = { ...defaultZone('floor', 'Floor'), thermostats: [{ deviceId: 't1', enabled: true }] };
      c.zones.unshift(parent); // saved before the room itself
    });
    await director.start();
    const zones = director.getConfig().zones;
    expect(zones.find((z) => z.id === 'floor')).toBeUndefined(); // left without a thermostat, so it is no room at all
    expect(zones.find((z) => z.id === 'living')!.thermostats).toHaveLength(1);
    expect(director.discover().zones.find((z) => z.id === 'floor')).toBeUndefined(); // no own thermostats
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('counts the heat output of a water-floor room as electricity via the COP', async () => {
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.savings.copCurves[c.savings.plantType] = [{ t: 0, cop: 3 }]; // a flat COP of 3
      c.zones[0].heatingType = 'hydronic';
      c.zones[0].shed.nominalKw = 3; // 3 kW of heat = 1 kW of electricity at COP 3
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 9000 }, updated: { measure_power: Date.now() } });
    });
    await director.start();
    for (let i = 0; i < 6; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(director.getStatus().capacity.shedRooms[0]?.estKw).toBeCloseTo(1, 1);
    director.stop();
  });

  it('a water-floor room frees more electricity in the cold: the COP curve at the outdoor temperature', async () => {
    const run = async (outdoor: number) => {
      const { gw, director } = setup((c, g) => {
        c.capacity.enabled = true;
        c.capacity.meterDeviceId = 'meter';
        c.capacity.limitsKw = Array(12).fill(5);
        c.climate.outdoorDeviceId = 'out';
        c.zones[0].shed.nominalKw = 3; // 3 kW of heat
        g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 9000 }, updated: { measure_power: Date.now() } });
        g.addDevice({ id: 'out', capabilities: ['measure_temperature'], values: { measure_temperature: outdoor }, updated: { measure_temperature: Date.now() } });
      });
      await director.start();
      for (let i = 0; i < 6; i++) {
        gw.emit('meter', 'measure_power', 9000);
        gw.emit('out', 'measure_temperature', outdoor);
        await vi.advanceTimersByTimeAsync(30000);
      }
      const est = director.getStatus().capacity.shedRooms[0]?.estKw;
      director.stop();
      return est;
    };
    expect(await run(10)).toBeCloseTo(3 / 4.6, 1); // mild: COP 4.6, about 0.65 kW
    expect(await run(-15)).toBeCloseTo(3 / 2, 1); // hard frost: COP 2, 1.5 kW
  });

  it('uses the measured power of any thermostat that measures, and applies the COP only to estimated heat output', async () => {
    const run = async (measuredW: number | null, heatingType: HeatingType, nominalKw: number | null = 3) => {
      const { gw, director } = setup((c, g) => {
        c.capacity.enabled = true;
        c.capacity.meterDeviceId = 'meter';
        c.capacity.limitsKw = Array(12).fill(5);
        c.savings.copCurves[c.savings.plantType] = [{ t: 0, cop: 3 }]; // a flat COP of 3
        c.zones[0].heatingType = heatingType;
        c.zones[0].shed.nominalKw = nominalKw;
        g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 9000 }, updated: { measure_power: Date.now() } });
        if (measuredW !== null) {
          const t = g.getDevice('t1')!;
          t.capabilities.push('measure_power');
          t.values.measure_power = measuredW;
        }
      });
      await director.start();
      for (let i = 0; i < 6; i++) {
        gw.emit('meter', 'measure_power', 9000);
        await vi.advanceTimersByTimeAsync(30000);
      }
      const est = director.getStatus().capacity.shedRooms[0]?.estKw;
      director.stop();
      return est;
    };
    expect(await run(1500, 'hydronic')).toBeCloseTo(1.5, 1); // measured, no COP
    expect(await run(1500, 'electric')).toBeCloseTo(1.5, 1);
    expect(await run(null, 'hydronic')).toBeCloseTo(1, 1); // 3 kW heat / COP 3
    expect(await run(null, 'electric')).toBeCloseTo(3, 1); // 1:1
    expect(await run(null, 'panel')).toBeCloseTo(3, 1); // 1:1
    expect(await run(null, 'radiator')).toBeCloseTo(1, 1); // water from the heat pump: / COP
    expect(await run(null, 'airToAir')).toBeCloseTo(3 / copAt(AIR_TO_AIR_COP_CURVE, 5), 1); // the room's own heat pump: / its COP (5 °C when the outdoor temperature is unknown)
    expect(await run(null, 'panel', null)).toBeCloseTo(1, 1); // nothing given: a 1 kW panel heater
    expect(await run(null, 'fireplace', null)).toBeUndefined(); // a fire frees no electricity: never lowered for the power limit
  });

  it('warns once, in one line, when the only thermostat of a room is unavailable', async () => {
    const { gw, director } = setup();
    gw.getDevice('t1')!.available = false;
    await director.start();
    const snap = director.getSnapshot('living')!;
    expect(snap.warnings.filter((w) => /thermostat/i.test(w))).toEqual(['The thermostat is not responding: t1']); // once, in one line
    director.stop();
  });

  it('a room that was just switched off disappears from the status at once, before the next evaluation', async () => {
    const { director } = setup();
    await director.start();
    expect(director.getStatus().zones[0].enabled).toBe(true);
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones[0].enabled = false;
    await director.saveConfig(cfg);
    const zones = director.getStatus().zones;
    expect(zones).toHaveLength(1);
    expect(zones[0]).toMatchObject({ enabled: false, state: 'disabled', target: null });
    expect(director.getSnapshot('living')?.enabled).toBe(false);
    director.stop();
  });

  it('a room waiting for a thermostat is kept and shown with a warning; a new room without one is not created', async () => {
    const { director } = setup((c, g) => {
      g.addZone('floor', 'Floor');
      g.addZone('den', 'Den');
      c.zones.push({ ...defaultZone('floor', 'Floor'), thermostats: [] });
    });
    await director.start();
    expect(director.getConfig().zones.map((z) => z.id)).toEqual(['living', 'floor']);
    expect(director.getStatus().zones.map((z) => z.id)).toEqual(['living', 'floor']);
    expect(director.getSnapshot('floor')!.warnings.some((w) => /no thermostat/.test(w))).toBe(true);
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones.push({ ...defaultZone('den', 'Den'), thermostats: [] });
    const saved = await director.saveConfig(cfg);
    expect(saved.zones.map((z) => z.id)).toEqual(['living', 'floor']);
    director.stop();
  });

  it('names rooms and devices by the room only, without the floor in front', async () => {
    const { gw, director } = setup((c, g) => {
      g.addZone('floor2', '2nd floor');
      g.zones.find((z) => z.id === 'living')!.parent = 'floor2';
      g.addDevice({ id: 'win', name: 'Window', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
      void c;
    });
    await director.start();
    const d = director.discover();
    expect(d.zones.find((z) => z.id === 'living')?.name).toBe('Living room');
    expect(JSON.stringify(d)).not.toContain('2nd floor >');
    void gw;
    director.stop();
  });

  it("never offers or keeps HeatSmart's own room devices as thermostats", async () => {
    const { gw, director } = setup((c, g) => {
      g.addZone('den', 'Den');
      // HeatSmart's own room device for the living room, and a zone that only contains such a device
      g.addDevice({ id: 'own1', name: 'Living room', zoneId: 'living', class: 'thermostat', driverId: 'homey:app:no.ekdahl.heatsmart:room', capabilities: ['target_temperature', 'measure_temperature', 'heatsmart_mode'], values: { target_temperature: 21, measure_temperature: 21 } });
      g.addDevice({ id: 'own2', name: 'Den', zoneId: 'den', class: 'thermostat', driverId: 'homey:app:no.ekdahl.heatsmart:room', capabilities: ['target_temperature', 'measure_temperature', 'heatsmart_mode'], values: { target_temperature: 21, measure_temperature: 21 } });
      c.zones[0].thermostats.push({ deviceId: 'own1', enabled: true });
      c.zones.push({ ...defaultZone('den', 'Den'), thermostats: [{ deviceId: 'own2', enabled: true }] });
    });
    await director.start();
    const zones = director.getConfig().zones;
    expect(zones.map((z) => z.id)).toEqual(['living']); // 'den' only had HeatSmart's own device, so it is no room
    expect(zones[0].thermostats.map((t) => t.deviceId)).toEqual(['t1']);
    const found = director.discover().zones;
    expect(found.find((z) => z.id === 'den')).toBeUndefined();
    expect(found.find((z) => z.id === 'living')?.thermostats.map((t) => t.id)).toEqual(['t1']);
    void gw;
    director.stop();
  });

  it('still treats devices of the app under its old name as its own, never as thermostats', async () => {
    const { gw, director } = setup();
    gw.addDevice({ id: 'old-room', name: 'Heatmind room', zoneId: 'living', class: 'thermostat', capabilities: ['target_temperature', 'measure_temperature', 'heatmind_mode'], values: { target_temperature: 21, measure_temperature: 21 }, driverId: 'homey:app:no.ekdahl.heatmind:room' });
    await director.start();
    await director.refreshDevices();
    expect(director.getConfig().zones[0].thermostats.map((x) => x.deviceId)).toEqual(['t1']);
    expect(director.discover().zones.find((z) => z.id === 'living')?.thermostats.map((x) => x.id)).toEqual(['t1']);
    director.stop();
  });
});

describe('Director robustness', () => {
  const heaterSetup = () =>
    setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.zones[0].heatingType = 'electric';
      c.zones[0].shed.nominalKw = 2;
      c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }];
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
      g.addDevice({ id: 'wh', name: 'Bereder bryter', capabilities: ['onoff'], values: { onoff: true } });
    });

  it('keeps controlling the rooms when the device list cannot be read', async () => {
    const { gw, director } = setup();
    await director.start();
    gw.refresh = async () => {
      throw new Error('Homey API is down');
    };
    await vi.advanceTimersByTimeAsync(6 * 60000);
    director.setHouseMode('away');
    await vi.advanceTimersByTimeAsync(5000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(20);
    director.stop();
  });

  it('gives up on a device list that never answers instead of freezing', async () => {
    const { gw, director } = setup();
    await director.start();
    gw.refresh = () => new Promise<void>(() => {});
    await vi.advanceTimersByTimeAsync(6 * 60000);
    director.setHouseMode('away');
    await vi.advanceTimersByTimeAsync(60000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(20);
    director.stop();
  });

  it('starts a new evaluation when the previous one has hung for five minutes', async () => {
    // the first write to the thermostat never answers: the first evaluation hangs waiting for it
    const { gw, director } = setup();
    const write = gw.setCapability.bind(gw);
    let first = true;
    gw.setCapability = (d, c, v) => (first ? ((first = false), new Promise<void>(() => {})) : write(d, c, v));
    await director.start(true);
    await vi.advanceTimersByTimeAsync(4 * 60000);
    expect(gw.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(3 * 60000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('does not wait for a price service that never answers: the rooms are evaluated after its time limit', async () => {
    const { gw, director } = setup((c) => {
      c.price.type = 'spot';
    }, makeStore(), () => new Promise(() => {}));
    await director.start(true);
    await vi.advanceTimersByTimeAsync(20000);
    expect(gw.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    director.stop();
  });

  it('switches a hot water tank it has switched off back on when it stops', async () => {
    const { gw, director } = heaterSetup();
    await director.start();
    for (let i = 0; i < 4; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false);
    await director.stop();
    expect(gw.getDevice('wh')!.values.onoff).toBe(true);
    expect(director.getStatus().waterHeaters[0].offByUs).toBe(false);
    expect(director.getLog().some((e) => /Hot water tank: switched on again after \d+ min\. HeatSmart was stopped/.test(e.text))).toBe(true);
  });

  it('leaves a tank alone that someone else switched off when it stops', async () => {
    const { gw, director } = heaterSetup();
    await director.start();
    gw.getDevice('wh')!.values.onoff = false;
    await director.stop();
    expect(gw.getDevice('wh')!.values.onoff).toBe(false);
  });

  it('does not let the power guard release the rooms it remembers before the rooms are evaluated after a start', async () => {
    const store = makeStore({ capacity: { active: [['living', { since: Date.now(), dropC: 2, estKw: 1 }]] } });
    const { gw, director } = setup((c, g) => {
      c.capacity.enabled = true;
      c.capacity.meterDeviceId = 'meter';
      c.capacity.limitsKw = Array(12).fill(5);
      c.price.type = 'spot'; // the first evaluation waits for prices that never come (and for the user list)
      g.refreshUsers = () => new Promise<void>(() => {});
      g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
    }, store, () => new Promise(() => {}));
    await director.start(true);
    gw.emit('meter', 'measure_power', 1000);
    await vi.advanceTimersByTimeAsync(40000);
    expect(director.getCapacity().shedRooms.map((r) => r.id)).toEqual(['living']);
    director.stop();
  });

  it('warns about a window that has been reported open for half a day', async () => {
    const { gw, director } = setup((c, g) => {
      c.zones[0].contacts = [{ deviceId: 'win', kind: 'window' }];
      g.addDevice({ id: 'win', name: 'Window', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
    });
    await director.start();
    gw.emit('win', 'alarm_contact', true);
    await vi.advanceTimersByTimeAsync(2 * 3600000);
    expect(director.getSnapshot('living')!.warnings.some((w) => /reported open since/.test(w))).toBe(false);
    await vi.advanceTimersByTimeAsync(11 * 3600000);
    expect(director.getSnapshot('living')!.state).toBe('window');
    expect(director.getSnapshot('living')!.warnings.some((w) => /reported open since .* held at 12 °C/.test(w))).toBe(true);
    director.stop();
  });

  it('hands a removed room back its thermostat and does not touch it again', async () => {
    const { gw, director } = setup();
    await director.start();
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    const cfg = JSON.parse(JSON.stringify(director.getConfig()));
    cfg.zones = [];
    await director.saveConfig(cfg);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(18);
    await vi.advanceTimersByTimeAsync(3 * 60000);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(18);
    director.stop();
  });

  it('writes the log export with the same separator as the other tables, and no spreadsheet formulas', async () => {
    const { director } = setup((c) => {
      c.zones[0].name = '=HYPERLINK("x")';
    });
    await director.start();
    director.setHouseMode('away');
    await vi.advanceTimersByTimeAsync(10 * 60000);
    const log = director.exportLogCsv().content.split('\n');
    expect(log[0]).toBe('time (Europe/Oslo),text');
    expect(log.slice(1).every((l) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,"/.test(l))).toBe(true);
    const history = director.exportHistoryCsv().content;
    expect(history).toContain(`"'=HYPERLINK(""x"")"`); // quoted, and a leading ' so the spreadsheet shows it as text
    expect(history).not.toMatch(/(^|[,;])"=HYPERLINK/m);
    director.stop();
  });
});


describe('Director hand-back and limits', () => {
  const twoThermostats = () =>
    setup((c, g) => {
      g.addThermostat('t2', 'living', 19, 20);
      c.zones[0].thermostats = [{ deviceId: 't1', enabled: true }, { deviceId: 't2', enabled: true }];
    });

  it('gives a thermostat its own temperature back at once when it is switched off in its room', async () => {
    const { gw, director } = twoThermostats();
    await director.start();
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(21);
    const next = JSON.parse(JSON.stringify(director.getConfig()));
    next.zones[0].thermostats[1].enabled = false;
    await director.saveConfig(next);
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(19);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21); // the other one is still controlled
    await vi.advanceTimersByTimeAsync(5 * 60000);
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(19); // and nothing writes to the one that was let go
    await director.stop();
  });

  it('hands a thermostat back when it is taken out of the room, but not when it moved to another controlled room', async () => {
    const { gw, director } = setup((c, g) => {
      g.addZone('hall', 'Hall');
      g.addThermostat('t2', 'living', 19, 20);
      g.addThermostat('t3', 'living', 16, 20);
      g.addThermostat('t4', 'hall', 17, 20);
      c.zones[0].thermostats = [{ deviceId: 't1', enabled: true }, { deviceId: 't2', enabled: true }, { deviceId: 't3', enabled: true }];
      c.zones.push({ ...defaultZone('hall', 'Hall'), thermostats: [{ deviceId: 't4', enabled: true }] });
    });
    await director.start();
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(21);
    const next = JSON.parse(JSON.stringify(director.getConfig()));
    next.zones[0].thermostats = [{ deviceId: 't1', enabled: true }];
    next.zones[1].thermostats = [{ deviceId: 't4', enabled: true }, { deviceId: 't3', enabled: true }];
    await director.saveConfig(next);
    expect(gw.getDevice('t2')!.values.target_temperature).toBe(19); // out of every room: back to its own
    expect(gw.getDevice('t3')!.values.target_temperature).toBe(21); // controlled by the hall now: not handed back
    await director.stop();
  });

  it('forgets what it held about a room that is removed, so a room added again starts clean', async () => {
    const { director } = setup();
    await director.start();
    const rooms = (director as any).rooms;
    expect(rooms.lastDecision.has('living')).toBe(true);
    const next = JSON.parse(JSON.stringify(director.getConfig()));
    next.zones = [];
    await director.saveConfig(next);
    for (const map of ['lastDecision', 'lastKey', 'lastLoggedTarget', 'snapshots', 'zoneRt']) expect(rooms[map].has('living')).toBe(false);
    await director.stop();
  });

  it('rejects a power limit that is not a number from 0 to 100 and accepts 0 (no limit)', async () => {
    const { director } = setup();
    await director.start();
    for (const bad of [NaN, -1, 101, Infinity]) expect(director.setMonthLimit(bad)).toBe(false);
    const month = new Date(Date.now()).getUTCMonth();
    expect(director.setMonthLimit(7.5)).toBe(true);
    expect(director.getConfig().capacity.limitsKw[month]).toBe(7.5);
    expect(director.setMonthLimit(0)).toBe(true);
    expect(director.getConfig().capacity.limitsKw[month]).toBe(0);
    await director.stop();
  });

  it('keeps a power limit set by a flow when a settings page that was opened earlier saves', async () => {
    const { director, store } = setup();
    await director.start();
    const month = new Date(Date.now()).getUTCMonth();
    const opened = JSON.parse(JSON.stringify(director.getConfig())); // what the page was given
    const edited = JSON.parse(JSON.stringify(opened));
    edited.zones[0].name = 'Stue';
    director.setMonthLimit(6); // a flow, while the page is open
    const saved = await director.saveConfig(edited, opened);
    expect(saved.zones.find((z) => z.id === 'living')?.name).toBe('Stue'); // the page's own change
    expect(saved.capacity.limitsKw[month]).toBe(6); // the flow's change survives
    expect((store.data.config as Config).capacity.limitsKw[month]).toBe(6);
    // restoring a file (no base) replaces everything
    const restored = await director.saveConfig(opened);
    expect(restored.capacity.limitsKw[month]).toBe(opened.capacity.limitsKw[month]);
    await director.stop();
  });

  it('lets the power guard act without first asking Homey, the weather and the prices again', async () => {
    const heater = () =>
      setup((c, g) => {
        c.capacity.enabled = true;
        c.capacity.meterDeviceId = 'meter';
        c.capacity.limitsKw = Array(12).fill(5);
        c.waterHeaters = [{ id: 'w1', name: 'Bereder', deviceId: 'wh', powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }];
        g.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: 1000 }, updated: { measure_power: Date.now() } });
        g.addDevice({ id: 'wh', name: 'Bereder bryter', capabilities: ['onoff'], values: { onoff: true } });
      });
    const { gw, director } = heater();
    let users = 0;
    gw.refreshUsers = async () => void users++;
    await director.start();
    const before = users;
    for (let i = 0; i < 5; i++) {
      gw.emit('meter', 'measure_power', 9000);
      await vi.advanceTimersByTimeAsync(10000);
    }
    expect(gw.getDevice('wh')!.values.onoff).toBe(false); // switched off within the minute
    expect(users).toBe(before); // by a round that did not read the users again
    await director.stop();
  });

  it('does not write to the thermostats once it has been stopped', async () => {
    const { gw, director } = setup();
    await director.start();
    await director.stop();
    gw.writes.length = 0;
    await director.tick();
    expect(gw.writes).toHaveLength(0);
  });
});


describe('Director: Home calendars of earlier settings', () => {
  it('moves the weekday and weekend tables on the Homey to calendars and saves them at once', () => {
    const { director, store } = setup((c) => {
      (c.zones[0] as any).setpoints = { home: Array(24).fill(20), homeWeekend: Array(24).fill(22), away: 17, holiday: 12 };
    });
    const saved = (store.data.config as Config).zones[0].setpoints as any;
    expect(saved.home).toBeUndefined();
    expect(saved.calendars.map((c: any) => [c.days, c.temps[5]])).toEqual([[[1, 2, 3, 4, 5], 20], [[6, 0], 22]]);
    expect(director.getConfig().zones[0].setpoints.calendars).toHaveLength(2);
  });
});

describe('Director: Always on (a room rule)', () => {
  const alwaysRoom = (c: Config) => {
    c.zones[0].rule = { type: 'always' };
  };

  it('keeps the room on the Home table while the house is away', async () => {
    const { gw, director } = setup(alwaysRoom);
    await director.start();
    director.setHouseMode('away');
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'always', modeChoice: 'auto', zoneMode: 'home', target: 21 });
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    await vi.advanceTimersByTimeAsync(3 * 24 * 3600000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'always', target: 21 });
    await director.stop();
  });

  it('a temperature set by hand wins for its hours, then the room is back on the table', async () => {
    const { gw, director } = setup(alwaysRoom);
    await director.start();
    gw.emit('t1', 'target_temperature', 23); // someone turns the dial
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'manual', target: 23 });
    await vi.advanceTimersByTimeAsync(5 * 3600000); // the 4 hours are over
    expect(director.getSnapshot('living')).toMatchObject({ state: 'always', target: 21 });
    await director.stop();
  });

  it('can be chosen in the settings: the rule survives saving and changing back', async () => {
    const { director } = setup();
    await director.start();
    const next = JSON.parse(JSON.stringify(director.getConfig()));
    next.zones[0].rule = { type: 'always' };
    director.setHouseMode('away');
    await director.saveConfig(next);
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getConfig().zones[0].rule).toEqual({ type: 'always' });
    expect(director.getSnapshot('living')).toMatchObject({ state: 'always', target: 21 });
    next.zones[0].rule = { type: 'house' };
    await director.saveConfig(next);
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'away', target: 20 });
    await director.stop();
  });

  it('is never offered to the guard as a room it may lower, and an open window does not lower it', async () => {
    const { gw, director } = setup((c, g) => {
      alwaysRoom(c);
      g.addDevice({ id: 'win', zoneId: 'living', capabilities: ['alarm_contact'], values: { alarm_contact: false } });
      c.zones[0].contacts = [{ deviceId: 'win', kind: 'window' }];
    });
    await director.start();
    const rooms = (director as any).rooms;
    expect(rooms.shedZones()[0].protectedRoom).toBe(true);
    gw.emit('win', 'alarm_contact', true);
    await vi.advanceTimersByTimeAsync(5 * 60000);
    expect(director.getSnapshot('living')).toMatchObject({ state: 'always', target: 21 });
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(21);
    await vi.advanceTimersByTimeAsync(13 * 3600000);
    expect(director.getSnapshot('living')!.warnings.filter((w) => /window|vindu/i.test(w))).toEqual([]); // no "stuck window" warning
    await director.stop();
  });
});

describe("Director: another day's calendar for one date", () => {
  // weekdays 17 °C, the weekend 22 °C, all day
  const twoWeeks = (c: Config) => {
    c.zones[0].setpoints = { ...c.zones[0].setpoints, calendars: defaultCalendars(Array(24).fill(17), Array(24).fill(22)) };
  };

  it('the whole house follows the chosen calendar that day, it is saved, and it is dropped at midnight', async () => {
    const { director, store } = setup(twoWeeks);
    await director.start();
    expect(director.getSnapshot('living')?.target).toBe(17);
    expect(director.setDayCalendar('2026-01-14', 6)).toBe(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getSnapshot('living')?.target).toBe(22);
    expect(director.getStatus().house.dayCalendars).toEqual([{ date: '2026-01-14', day: 6, today: true }]);
    expect((store.data.runtime as { dayCalendars: Record<string, number> }).dayCalendars).toEqual({ '2026-01-14': 6 });
    expect(director.getLog(5).some((e) => e.text === "Today the house uses Saturday's calendar")).toBe(true);
    // a restart keeps it
    director.stop();
    const again = setup(twoWeeks, store).director;
    await again.start();
    expect(again.getSnapshot('living')?.target).toBe(22);
    // after midnight the normal week is back and the date is forgotten
    await vi.advanceTimersByTimeAsync(13 * 3600000);
    expect(again.getSnapshot('living')?.target).toBe(17);
    expect(again.getDayCalendars()).toEqual([]);
    expect((store.data.runtime as { dayCalendars: Record<string, number> }).dayCalendars).toEqual({});
    again.stop();
  });

  it('a later date is listed as coming, can be replaced and dropped, and a past date or a bad weekday is refused', async () => {
    const { director } = setup(twoWeeks);
    await director.start();
    expect(director.setDayCalendar('2026-01-16', 6)).toBe(true);
    expect(director.setDayCalendar('2026-01-16', 0)).toBe(true);
    expect(director.getDayCalendars()).toEqual([{ date: '2026-01-16', day: 0, today: false }]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(director.getSnapshot('living')?.target).toBe(17);
    expect(director.setDayCalendar('2026-01-16', null)).toBe(true);
    expect(director.getDayCalendars()).toEqual([]);
    expect(director.setDayCalendar('2026-01-13', 6)).toBe(false);
    expect(director.setDayCalendar('2026-01-16', 7)).toBe(false);
    expect(director.setDayCalendar('16.01.2026', 6)).toBe(false);
    director.stop();
  });

  it("the Today's calendar widget shows today and the later dates, and the Coming home widget no longer does", async () => {
    const { director } = setup(twoWeeks);
    await director.start();
    const { arrivalWidget, dayCalendarWidget } = await import('../lib/widgets');
    const tz = 'Europe/Oslo';
    let w = dayCalendarWidget(director, 'no', tz, Date.now());
    expect(w).toMatchObject({ today: '2026-01-14', weekday: 3, todayDay: null, later: [] });
    expect(w.weekdays[6]).toBe('lørdag');
    expect(w.strings['ui.dayCal.widget']).toBe('Dagens kalender');
    expect(w.strings['ui.arrival.title']).toBeUndefined();
    director.setDayCalendar('2026-01-14', 6);
    director.setDayCalendar('2026-01-20', 0);
    w = dayCalendarWidget(director, 'no', tz, Date.now());
    expect(w).toMatchObject({ todayDay: 6, later: [{ date: '2026-01-20', day: 0 }] });
    const a = arrivalWidget(director, 'no', tz, Date.now()) as unknown as Record<string, unknown>;
    expect(a.dayCalendars).toBeUndefined();
    expect((a.strings as Record<string, string>)['ui.dayCal.title']).toBeUndefined();
    director.stop();
  });
});
