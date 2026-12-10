import { describe, expect, it } from 'vitest';
import { defaultConfig, defaultZone, sanitizeConfig, sanitizeZone } from '../lib/config';
import { defaultLagMinutes } from '../lib/capacity/shedPlanner';
import { preheatLeadMs } from '../lib/engine/thermal';
import { AIR_TO_AIR_COP_CURVE, copAt, DEFAULT_COP_CURVES, electricityCop, HEATING_TYPES, heatingProfile, STORES_HEAT_COAST_HOURS, storageComfortCost } from '../lib/heatingTypes';
import { evaluateZone } from '../lib/engine/pipeline';
import { defaultCalendars } from '../lib/config';
import { HeatingType } from '../lib/types';

const H = 3600000;

describe('heating types', () => {
  it('a new room is an electric panel heater, and there is no thermal storage choice', () => {
    const z = defaultZone('z', 'Z');
    expect(z.heatingType).toBe('panel');
    expect('preset' in z).toBe(false);
    expect(sanitizeZone({ id: 'z' }).heatingType).toBe('panel');
    expect('preset' in sanitizeZone({ id: 'z', heatingType: 'hydronic', preset: 'high' })).toBe(false); // dropped when saved again
  });

  it('a floor with low thermal storage from earlier versions becomes the light-floor kind; the rest keep their kind', () => {
    expect(sanitizeZone({ id: 'z', heatingType: 'hydronic', preset: 'low' }).heatingType).toBe('hydronicLight');
    expect(sanitizeZone({ id: 'z', heatingType: 'electric', preset: 'low' }).heatingType).toBe('electricLight');
    for (const preset of ['high', 'medium', undefined]) {
      expect(sanitizeZone({ id: 'z', heatingType: 'hydronic', preset }).heatingType).toBe('hydronic');
      expect(sanitizeZone({ id: 'z', heatingType: 'electric', preset }).heatingType).toBe('electric');
    }
    expect(sanitizeZone({ id: 'z', heatingType: 'other', preset: 'low' }).heatingType).toBe('other');
    expect(sanitizeZone({ id: 'z', heatingType: 'hydronicLight', preset: 'low' }).heatingType).toBe('hydronicLight');
  });

  it('keeps the kinds saved by earlier versions', () => {
    for (const t of ['hydronic', 'electric', 'other']) expect(sanitizeZone({ id: 'z', heatingType: t }).heatingType).toBe(t);
    expect(sanitizeZone({ id: 'z', heatingType: 'panel', preset: 'low' }).heatingType).toBe('panel');
    for (const t of HEATING_TYPES) expect(sanitizeZone({ id: 'z', heatingType: t }).heatingType).toBe(t);
  });

  it('a floor in concrete is slower both ways than the same floor in a light floor', () => {
    for (const [heavy, light] of [['hydronic', 'hydronicLight'], ['electric', 'electricLight']] as const) {
      expect(heatingProfile(light).seed.heatUpHours).toBeLessThan(heatingProfile(heavy).seed.heatUpHours);
      expect(heatingProfile(light).seed.coastHours).toBeLessThan(heatingProfile(heavy).seed.coastHours);
    }
    for (const t of HEATING_TYPES) expect(heatingProfile(t).seed.heatUpHours).toBeGreaterThan(0);
  });

  it('only a room that keeps its heat stores it when power is cheap and is lowered first by the power guard', () => {
    const stores = HEATING_TYPES.filter((t) => heatingProfile(t).seed.coastHours >= STORES_HEAT_COAST_HOURS);
    expect(stores).toEqual(['hydronic']); // until learned: only a water floor in concrete
    expect(storageComfortCost(12)).toBeLessThan(storageComfortCost(5));
    expect(storageComfortCost(5)).toBeLessThan(storageComfortCost(2));
  });

  it('the preheat starts later for quick heating than for a water floor (2 °C, 0 °C outside, default storage)', () => {
    const lead = (t: HeatingType) => preheatLeadMs(defaultZone('z', 'Z', t), 19, 21, 0);
    expect(lead('airToAir')).toBeLessThan(lead('panel'));
    expect(lead('panel')).toBeLessThan(lead('electric'));
    expect(lead('electric')).toBeLessThan(lead('hydronic'));
    expect(lead('radiator')).toBeLessThan(lead('hydronic'));
    expect(lead('airToAir')).toBeLessThan(1 * H);
    expect(lead('hydronic')).toBeGreaterThan(4 * H);
  });

  it('an air-to-air heat pump does not start a 13:00 step at 7 (the case that started this)', () => {
    const zone = defaultZone('mid', 'Midtrommet', 'airToAir');
    const temps = Array.from({ length: 24 }, (_, h) => (h >= 13 && h < 22 ? 22.5 : 20.5));
    zone.setpoints = { ...zone.setpoints, calendars: defaultCalendars(temps) };
    const tz = 'Europe/Oslo';
    const at = (h: number, m = 0) => Date.UTC(2026, 10, 24, h - 1, m); // Oslo is UTC+1 in November
    const run = (now: number, roomTemp: number) =>
      evaluateZone({
        now,
        tz,
        zone,
        config: { windows: defaultConfig().windows, climate: { ...defaultConfig().climate, curve: [] } },
        house: { mode: 'home', since: 0, source: 'presence' } as never,
        persons: [],
        nextArrivals: {},
        arrivalOverride: null,
        motion: { active: false, lastAt: null },
        roomTemp,
        roomTempAgeHours: 0,
        outdoor: { temp: -2, avg7: null, stale: false },
        windowActive: false,
        windowSince: null,
        modeOverride: null,
        manualTarget: null,
        warnings: [],
      });
    expect(run(at(7, 5), 20.5).state).toBe('home'); // the old default (water floor) started at about 06:40
    expect(run(at(11), 20.5).state).toBe('home');
    const d = run(at(12, 15), 20.5);
    expect(d.state).toBe('preheat');
    expect(d.target).toBe(22.5);
  });

  it('the power guard waits longer for water heating than for electric heating', () => {
    expect(defaultLagMinutes('panel')).toBeLessThanOrEqual(2);
    expect(defaultLagMinutes('electric')).toBe(2);
    expect(defaultLagMinutes('airToAir')).toBe(5);
    expect(defaultLagMinutes('hydronic')).toBe(30);
    expect(defaultLagMinutes('hydronicLight')).toBeLessThan(defaultLagMinutes('hydronic'));
    expect(defaultLagMinutes('radiator')).toBeGreaterThan(defaultLagMinutes('airToAir'));
  });

  it('savings count electricity: water via the plant COP, an air-to-air heat pump via its own, a fire not at all', () => {
    const flat = [{ t: 0, cop: 3.5 }];
    expect(electricityCop('panel', 0, flat, false)).toBe(1);
    expect(electricityCop('electric', 0, flat, false)).toBe(1);
    expect(electricityCop('hydronic', 0, flat, false)).toBe(3.5);
    expect(electricityCop('radiator', -20, flat, false)).toBe(3.5);
    expect(electricityCop('airToAir', 0, flat, false)).toBeCloseTo(copAt(AIR_TO_AIR_COP_CURVE, 0), 6);
    expect(electricityCop('fireplace', 0, flat, false)).toBeNull();
    expect(electricityCop('fireplace', 0, flat, true)).toBe(1); // an electric fireplace with its power given
  });

  it('the COP follows the outdoor temperature: linear between points, flat beyond the ends, never below 1', () => {
    const c = DEFAULT_COP_CURVES.airToWater;
    expect(copAt(c, 10)).toBeCloseTo(4.6, 6);
    expect(copAt(c, 20)).toBeCloseTo(4.6, 6); // beyond the warm end
    expect(copAt(c, -30)).toBeCloseTo(1.5, 6); // beyond the cold end
    expect(copAt(c, -11)).toBeCloseTo(2.3, 6); // halfway between -15 (2) and -7 (2.6)
    expect(copAt(c, null)).toBeCloseTo(copAt(c, 5), 6); // unknown outdoor temperature: 5 °C, as the room model
    expect(copAt([{ t: 0, cop: 0.5 }], 0)).toBe(1);
    // an air-to-water heat pump falls off with the cold, a ground-source one hardly, an electric boiler is 1
    expect(copAt(c, -15) / copAt(c, 7)).toBeLessThan(0.5);
    expect(copAt(DEFAULT_COP_CURVES.ground, -15) / copAt(DEFAULT_COP_CURVES.ground, 7)).toBeGreaterThan(0.85);
    expect(copAt(DEFAULT_COP_CURVES.electricBoiler, -15)).toBe(1);
    // an air-to-air heat pump in a room: about 4 in mild weather, 2 in hard frost
    expect(copAt(AIR_TO_AIR_COP_CURVE, 7)).toBeGreaterThan(4);
    expect(copAt(AIR_TO_AIR_COP_CURVE, -15)).toBeCloseTo(2, 6);
  });

  it('each plant kind keeps its own COP curve; the single curve and number of earlier versions go to the chosen plant', () => {
    const d = DEFAULT_COP_CURVES;
    expect(sanitizeConfig({}).savings).toEqual({ plantType: 'airToWater', copCurves: d, airCopCurve: AIR_TO_AIR_COP_CURVE });
    expect(sanitizeConfig({ savings: { copHydronic: 3 } }).savings.copCurves).toEqual(d);
    expect(sanitizeConfig({ savings: { copHydronic: 3.8 } }).savings.copCurves).toEqual({ ...d, airToWater: [{ t: 0, cop: 3.8 }] });
    expect(sanitizeConfig({ savings: { plantType: 'ground', copHydronic: 3.8 } }).savings.copCurves).toEqual({ ...d, ground: [{ t: 0, cop: 3.8 }] });
    expect(sanitizeConfig({ savings: { plantType: 'ground', copCurve: [{ t: 0, cop: 4.4 }] } }).savings.copCurves).toEqual({ ...d, ground: [{ t: 0, cop: 4.4 }] });
    const own = sanitizeConfig({ savings: { copCurves: { ground: [{ t: 7, cop: 4 }, { t: -10, cop: 0.2 }, { t: 'x', cop: 2 }] } } }).savings.copCurves;
    expect(own.ground).toEqual([{ t: -10, cop: 1 }, { t: 0, cop: 2 }, { t: 7, cop: 4 }]); // sorted, limited to 1-8, a bad number is 0 °C
    expect(own.airToWater).toEqual(d.airToWater); // the others keep theirs
    expect(sanitizeConfig({ savings: { plantType: 'nope' } }).savings.plantType).toBe('airToWater');
    // the air-to-air curve is the user's own when given (sorted, limited), the built-in one otherwise
    expect(sanitizeConfig({ savings: { airCopCurve: [{ t: 5, cop: 9 }, { t: -5, cop: 2 }] } }).savings.airCopCurve).toEqual([{ t: -5, cop: 2 }, { t: 5, cop: 8 }]);
    expect(sanitizeConfig({ savings: { airCopCurve: [] } }).savings.airCopCurve).toEqual(AIR_TO_AIR_COP_CURVE);
    expect(electricityCop('airToAir', 0, [], false, [{ t: 0, cop: 2 }])).toBe(2);
  });

});
