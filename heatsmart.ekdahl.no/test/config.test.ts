import { describe, expect, it } from 'vitest';
import { defaultConfig, sanitizeConfig } from '../lib/config';
import { MESSAGES } from '../lib/i18n';

describe('config', () => {
  it('turns garbage into a valid default config', () => {
    expect(sanitizeConfig(null)).toEqual(defaultConfig());
    expect(sanitizeConfig('x').zones).toEqual([]);
  });
  it('clamps and normalises zones', () => {
    const c = sanitizeConfig({ zones: [{ id: 'z', minTemp: 99, maxTemp: 1, rule: { type: 'minPeople', min: 0 }, weather: { scale: 9 }, heatingType: 'nope' }, { id: 'z' }, {}] });
    expect(c.zones).toHaveLength(1);
    expect(c.zones[0].minTemp).toBe(25);
    expect(c.zones[0].maxTemp).toBeGreaterThanOrEqual(c.zones[0].minTemp);
    expect(c.zones[0].rule).toMatchObject({ type: 'minPeople', min: 1 });
    expect(c.zones[0].weather.scale).toBe(2);
    expect(c.zones[0].heatingType).toBe('hydronic');
  });
  it('drops duplicate persons and bad exceptions', () => {
    const c = sanitizeConfig({ persons: [{ id: 'a', exceptions: [{ from: 'x', to: 'y' }] }, { id: 'a' }] });
    expect(c.persons).toHaveLength(1);
    expect(c.persons[0].exceptions).toEqual([]);
  });
  it('every message has both languages', () => {
    for (const [key, m] of Object.entries(MESSAGES)) {
      expect(m.en, key).toBeTruthy();
      expect(m.no, key).toBeTruthy();
    }
  });

  it('defaults the monthly limit to 10 kW in winter (Nov-Mar) and 5 kW otherwise', () => {
    const c = defaultConfig().capacity.limitsKw;
    expect(c).toEqual([10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 10, 10]);
  });

  it('moves untouched earlier default tables (all 5, or 7 in winter) to the current one once, but respects other choices', () => {
    expect(sanitizeConfig({ capacity: { limitsKw: Array(12).fill(5) } }).capacity.limitsKw[0]).toBe(10);
    const v2 = sanitizeConfig({ capacity: { defaultsVersion: 2, limitsKw: [7, 7, 7, 5, 5, 5, 5, 5, 5, 5, 7, 7] } });
    expect(v2.capacity.limitsKw[0]).toBe(10);
    expect(v2.capacity.limitsKw[5]).toBe(5);
    expect(sanitizeConfig({ capacity: { limitsKw: Array(12).fill(6) } }).capacity.limitsKw.every((v) => v === 6)).toBe(true);
    const mixed = sanitizeConfig({ capacity: { defaultsVersion: 2, limitsKw: [7, 7, 8, 5, 5, 5, 5, 5, 5, 5, 7, 7] } });
    expect(mixed.capacity.limitsKw[2]).toBe(8); // a deliberate choice is kept
    expect(sanitizeConfig({ capacity: { defaultsVersion: 3, limitsKw: Array(12).fill(5) } }).capacity.limitsKw.every((v) => v === 5)).toBe(true);
  });

  it("defaults other charges to Lede's current grid energy charge and taxes (24.42 øre/kWh incl. VAT)", () => {
    expect(defaultConfig().price.otherChargesNok).toBeCloseTo(0.1426 + 0.0891 + 0.0125, 4);
    expect(sanitizeConfig({ price: { otherChargesNok: 0 } }).price.otherChargesNok).toBeCloseTo(0.2442, 4); // untouched old default
    expect(sanitizeConfig({ price: { otherChargesNok: 0.3 } }).price.otherChargesNok).toBe(0.3); // own value kept
    expect(sanitizeConfig({ price: { defaultsVersion: 2, otherChargesNok: 0 } }).price.otherChargesNok).toBe(0); // saved as 0 on purpose
  });

  it('uses one temperature each for away (17) and holiday (12), and converts old hourly settings once', () => {
    const z = sanitizeConfig({ zones: [{ id: 'a' }] }).zones[0];
    expect(z.setpoints.away).toBe(17);
    expect(z.setpoints.holiday).toBe(12);
    expect(z.setpoints.home).toHaveLength(24);
    const hourly = (away: number, holiday: number, version?: number) => sanitizeConfig({ zones: [{ id: 'a', setpointsVersion: version, setpoints: { home: Array(24).fill(21), away: Array(24).fill(away), holiday: Array(24).fill(holiday) } }] }).zones[0];
    expect(hourly(18, 14).setpoints).toMatchObject({ away: 17, holiday: 12 }); // untouched old defaults
    expect(hourly(16, 14).setpoints).toMatchObject({ away: 16, holiday: 12 }); // a deliberate choice is kept
    expect(hourly(18, 14, 2).setpoints).toMatchObject({ away: 18, holiday: 14 }); // already migrated settings
    const uneven = sanitizeConfig({ zones: [{ id: 'a', setpointsVersion: 2, setpoints: { home: Array(24).fill(21), away: [...Array(20).fill(16), ...Array(4).fill(19)], holiday: 13 } }] }).zones[0];
    expect(uneven.setpoints.away).toBe(16); // the usual value of the old hourly list
    expect(uneven.setpoints.holiday).toBe(13);
  });

  it('counts manual changes in hours (4 h by default) and converts older settings that used minutes', () => {
    const fresh = sanitizeConfig({});
    expect(fresh.manualOverrideHours).toBe(4);
    expect(fresh.boostHours).toBe(4);
    expect(fresh.presence.awayDelayHours).toBe(0.25);
    const old = sanitizeConfig({ manualOverrideMinutes: 120, boostHours: 2 }); // untouched old defaults
    expect(old.manualOverrideHours).toBe(4);
    expect(old.boostHours).toBe(4);
    const custom = sanitizeConfig({ manualOverrideMinutes: 90, boostHours: 3 });
    expect(custom.manualOverrideHours).toBe(1.5);
    expect(custom.boostHours).toBe(3);
    const saved = sanitizeConfig({ overridesVersion: 2, manualOverrideMinutes: 240, boostHours: 2, presence: { awayDelayMin: 45 } });
    expect(saved.manualOverrideHours).toBe(4);
    expect(saved.boostHours).toBe(2);
    expect(saved.presence.awayDelayHours).toBe(0.75);
    // the old default of half an hour moves to a quarter once; a value chosen later, or another one, stays
    expect(sanitizeConfig({ presence: { awayDelayHours: 0.5 } }).presence.awayDelayHours).toBe(0.25);
    expect(sanitizeConfig({ presence: { awayDelayHours: 0.5, defaultsVersion: 2 } }).presence.awayDelayHours).toBe(0.5);
    expect(sanitizeConfig({ presence: { awayDelayHours: 1 } }).presence.awayDelayHours).toBe(1);
    expect(sanitizeConfig({ manualOverrideHours: 6, presence: { awayDelayHours: 1 } })).toMatchObject({ manualOverrideHours: 6, presence: { awayDelayHours: 1 } });
  });

  it('waits 120 seconds before reacting to an open window and before restoring, and moves untouched old defaults once', () => {
    const fresh = sanitizeConfig({}).windows;
    expect([fresh.openDelaySec, fresh.closeDelaySec]).toEqual([120, 120]);
    const old = sanitizeConfig({ windows: { openDelaySec: 30, closeDelaySec: 60, setpoint: 12 } }).windows;
    expect([old.openDelaySec, old.closeDelaySec]).toEqual([120, 120]);
    const own = sanitizeConfig({ windows: { openDelaySec: 45, closeDelaySec: 60 } }).windows;
    expect([own.openDelaySec, own.closeDelaySec]).toEqual([45, 120]);
    const saved = sanitizeConfig({ windows: { defaultsVersion: 2, openDelaySec: 30, closeDelaySec: 60 } }).windows;
    expect([saved.openDelaySec, saved.closeDelaySec]).toEqual([30, 60]);
  });

  it('has separate weekday and weekend Home tables; older settings get a copy of the weekday table for weekends', () => {
    const fresh = sanitizeConfig({ zones: [{ id: 'a' }] }).zones[0];
    expect(fresh.setpoints.homeWeekend).toEqual(fresh.setpoints.home);
    const old = sanitizeConfig({ zones: [{ id: 'a', setpointsVersion: 2, setpoints: { home: Array(24).fill(20), away: 17, holiday: 12 } }] }).zones[0];
    expect(old.setpoints.homeWeekend).toEqual(Array(24).fill(20));
    const own = sanitizeConfig({ zones: [{ id: 'a', setpointsVersion: 2, setpoints: { home: Array(24).fill(20), homeWeekend: Array(24).fill(22), away: 17, holiday: 12 } }] }).zones[0];
    expect(own.setpoints.homeWeekend[3]).toBe(22);
    expect(own.setpoints.home[3]).toBe(20);
  });

  it('keeps the motion rule when settings are saved', () => {
    const c = sanitizeConfig({ zones: [{ id: 'a', thermostats: [{ deviceId: 't' }], rule: { type: 'micro', holdMinutes: 30 } }] });
    expect(c.zones[0].rule).toEqual({ type: 'micro', holdMinutes: 30 });
  });

  it('keeps tariff prices in whole kroner, also when old settings had decimals', () => {
    expect(defaultConfig().capacity.tiers.map((x) => x.priceNok)).toEqual([269, 459, 648, 838, 1028, 1596]);
    const c = sanitizeConfig({ capacity: { tiers: [{ fromKw: 0, toKw: 5, priceNok: 268.75 }, { fromKw: 5, toKw: null, priceNok: 458.4 }] } });
    expect(c.capacity.tiers.map((x) => x.priceNok)).toEqual([269, 458]);
  });

  it('keeps a presence device that has not been picked yet empty, instead of inventing one', () => {
    const c = sanitizeConfig({ persons: [{ id: 'a', name: 'A', source: { type: 'device', id: '' } }, { id: 'b', name: 'B', source: { type: 'manual', id: 'whatever' } }] });
    expect(c.persons[0].source).toEqual({ type: 'device', id: '' });
    expect(c.persons[1].source).toEqual({ type: 'manual', id: 'b' });
  });

  it('moves the old 120 minute default for lowering a room to 180 once, and keeps a value you chose', () => {
    const zone = (shed: object) => ({ id: 'z', name: 'Z', thermostats: [{ deviceId: 't', enabled: true }], shed });
    const z = (shed: object) => sanitizeConfig({ zones: [zone(shed)] }).zones[0].shed;
    expect(z({ maxMinutes: 120 }).maxMinutes).toBe(180); // untouched old default
    expect(z({ maxMinutes: 90 }).maxMinutes).toBe(90);
    expect(z({ maxMinutes: 120, defaultsVersion: 2 }).maxMinutes).toBe(120); // chosen after the change
    expect(sanitizeConfig({ zones: [zone({})] }).zones[0].shed.maxMinutes).toBe(180);
  });

  it('always has one hot water tank, ready to be set up, and keeps what was set', () => {
    expect(sanitizeConfig({}).waterHeaters).toEqual([{ id: 'w1', name: 'Water heater', deviceId: null, powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 }]);
    expect(sanitizeConfig({ waterHeaters: [] }).waterHeaters).toHaveLength(1);
    const set = sanitizeConfig({ waterHeaters: [{ id: 'w1', deviceId: 'sw', nominalKw: 3, priority: 1.5, maxOffMinutes: 180 }] }).waterHeaters;
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({ deviceId: 'sw', nominalKw: 3, priority: 1.5, maxOffMinutes: 180 });
  });
});
