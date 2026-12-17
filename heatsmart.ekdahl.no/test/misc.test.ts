import { EventLog } from '../lib/EventLog';
import { formatAgoCompact } from '../lib/time';
import { describe, expect, it } from 'vitest';
import { detectFamily, isThermostatCandidate, roundToStep, suggestContactKind, suggestHeatingType } from '../lib/adapters/thermostat';
import { curveOffset, seasonOffset } from '../lib/engine/climate';
import { newWindowRuntime, updateWindow } from '../lib/engine/window';
import { parseMetForecast } from '../lib/climate/met';
import { airPumpCapacity, MAX_PREHEAT_HOURS, maxSetbackC, preheatLeadMs, preheatModelHours, zoneThermal } from '../lib/engine/thermal';
import { defaultZone } from '../lib/config';
import { normalizeLang, t } from '../lib/i18n';
import { renderDecision, renderReason } from '../lib/Reasons';
import { evaluateZone } from '../lib/engine/pipeline';
import { ctx } from './helpers/ctx';

describe('adapters', () => {
  it('detects thermostat families', () => {
    expect(detectFamily(['target_temperature', 'vt_onoff'])).toBe('virtual');
    expect(detectFamily(['target_temperature', 'thermofloor_mode'])).toBe('floor');
    expect(detectFamily(['target_temperature'])).toBe('generic');
  });
  it('suggests the heating type from the device class and the thermostat, an electric panel heater when nothing tells', () => {
    expect(suggestHeatingType(['target_temperature', 'thermofloor_mode', 'measure_power', 'measure_voltage'])).toBe('electric');
    expect(suggestHeatingType(['target_temperature', 'thermofloor_mode'])).toBe('hydronic');
    expect(suggestHeatingType(['target_temperature', 'vt_onoff'])).toBe('panel');
    expect(suggestHeatingType(['target_temperature', 'measure_temperature'])).toBe('panel');
    expect(suggestHeatingType(['target_temperature', 'onoff', 'fan_speed'])).toBe('airToAir'); // a thermostat with a fan
    expect(suggestHeatingType(['target_temperature', 'valve_position'])).toBe('radiator');
    expect(suggestHeatingType(['target_temperature'], 'heater')).toBe('panel');
    expect(suggestHeatingType(['target_temperature'], 'airconditioning')).toBe('airToAir');
    expect(suggestHeatingType(['target_temperature', 'fan_mode'], 'heatpump')).toBe('airToAir');
    expect(suggestHeatingType(['target_temperature'], 'heatpump')).toBe('hydronic');
    expect(suggestHeatingType(['target_temperature'], 'radiator')).toBe('radiator');
    expect(suggestHeatingType(['target_temperature'], 'fireplace')).toBe('fireplace');
  });

  it('offers heaters, radiators, fireplaces and air-to-air heat pumps for a room, but only adds thermostats on its own', () => {
    expect(isThermostatCandidate('thermostat', ['target_temperature'])).toBe(true);
    expect(isThermostatCandidate('heater', ['target_temperature'])).toBe(false); // not added to a room on its own
    for (const cls of ['heater', 'airconditioning', 'radiator', 'fireplace']) expect(isThermostatCandidate(cls, ['target_temperature'], true)).toBe(true);
    expect(isThermostatCandidate('heatpump', ['target_temperature', 'fan_speed'], true)).toBe(true);
    expect(isThermostatCandidate('heatpump', ['target_temperature'], true)).toBe(false); // heats water for the house
    expect(isThermostatCandidate('waterheater', ['target_temperature'], true)).toBe(false);
    expect(isThermostatCandidate('heater', ['onoff'], true)).toBe(false); // no target temperature
  });
  it('rounds to the device step and range', () => {
    expect(roundToStep(20.3, 5, 35, 0.5)).toBe(20.5);
    expect(roundToStep(40, 5, 30, 0.5)).toBe(30);
    expect(roundToStep(20.3, 5, 35, 1)).toBe(20);
  });
  it('suggests contact kinds from names', () => {
    expect(suggestContactKind('Vindu kontor')).toBe('window');
    expect(suggestContactKind('Skyvedør salong')).toBe('exteriorDoor');
    expect(suggestContactKind('Innerdør soverom')).toBe('interiorDoor');
    expect(suggestContactKind('Utgangsdør soverom')).toBe('exteriorDoor');
    expect(suggestContactKind('Dør kontor')).toBe('interiorDoor');
    expect(suggestContactKind('Something')).toBeNull();
  });
});

describe('climate math', () => {
  const curve = [
    { t: -10, offset: 1 },
    { t: 10, offset: -1 },
  ];
  it('interpolates and clamps the curve', () => {
    expect(curveOffset(curve, 0)).toBe(0);
    expect(curveOffset(curve, -30)).toBe(1);
    expect(curveOffset(curve, 30)).toBe(-1);
    expect(curveOffset([], 5)).toBe(0);
  });
  it('season shift', () => {
    expect(seasonOffset(null)).toBe(0);
    expect(seasonOffset(5)).toBe(0);
    expect(seasonOffset(12)).toBeCloseTo(-0.75);
    expect(seasonOffset(20)).toBe(-1.5);
  });
});

describe('window tracking', () => {
  it('debounces opening and closing', () => {
    let rt = newWindowRuntime();
    let r = updateWindow(rt, true, 0, 30000, 60000);
    expect(r.rt.active).toBe(false);
    expect(r.pendingMs).toBe(30000);
    r = updateWindow(r.rt, true, 31000, 30000, 60000);
    expect(r.rt.active).toBe(true);
    r = updateWindow(r.rt, false, 40000, 30000, 60000);
    expect(r.rt.active).toBe(true);
    r = updateWindow(r.rt, false, 101000, 30000, 60000);
    expect(r.rt.active).toBe(false);
    rt = r.rt;
    expect(rt.openSince).toBeNull();
  });
  it('a brief opening does not trigger', () => {
    let r = updateWindow(newWindowRuntime(), true, 0, 30000, 60000);
    r = updateWindow(r.rt, false, 10000, 30000, 60000);
    expect(r.rt.active).toBe(false);
    expect(r.rt.openSince).toBeNull();
  });
});

describe('MET forecast', () => {
  it('parses current and next-10h max', () => {
    const now = Date.parse('2026-06-10T06:00:00Z');
    const json = {
      properties: {
        timeseries: [
          { time: '2026-06-10T06:00:00Z', data: { instant: { details: { air_temperature: 12 } } } },
          { time: '2026-06-10T10:00:00Z', data: { instant: { details: { air_temperature: 19 } } } },
          { time: '2026-06-10T18:00:00Z', data: { instant: { details: { air_temperature: 25 } } } },
        ],
      },
    };
    expect(parseMetForecast(json, now)).toMatchObject({ currentTemp: 12, maxNext10h: 19 });
    expect(parseMetForecast({}, now)).toBeNull();
  });
});

describe('room model and preheat lead', () => {
  const H = 3600000;
  it('lead time grows with the gap and with the cold outside, and is zero when the room is warm', () => {
    const z = defaultZone('z', 'z', 'hydronic'); // hydronic/high preset
    expect(preheatLeadMs(z, 20.9, 21, 5)).toBe(0);
    const near = preheatLeadMs(z, 19.5, 21, 5);
    const far = preheatLeadMs(z, 16, 21, 5);
    expect(far).toBeGreaterThan(near);
    expect(preheatLeadMs(z, 18, 21, -15)).toBeGreaterThan(preheatLeadMs(z, 18, 21, 10));
    expect(preheatLeadMs(z, 5, 24, -20)).toBeLessThanOrEqual(48 * H * 1.1 + 15 * 60000); // never more than 48 h (+margin)
  });

  it('a model that says the room never gets there still gives a short lead for a small step (not 12 h)', () => {
    const z = defaultZone('z', 'z', 'hydronic');
    // pessimistic learned model: full heat only reaches about 21 °C at 0 °C outside, so 22.5 is "unreachable"
    const weak = zoneThermal(z, { k: 0.05, H: 1.05 });
    expect(preheatLeadMs(z, 22, 22.5, 0, weak)).toBeLessThan(2 * H);
    expect(preheatLeadMs(z, 22, 22.5, 0, weak)).toBeGreaterThan(0);
    // a bigger step takes longer, and it is still capped at 48 h
    expect(preheatLeadMs(z, 18, 22.5, 0, weak)).toBeGreaterThan(preheatLeadMs(z, 22, 22.5, 0, weak));
    expect(preheatLeadMs(z, 5, 24, -20, weak)).toBeLessThanOrEqual(48 * H * 1.1 + 15 * 60000);
  });

  it('a quick heating type is never planned slower than 3 × its starting warm-up (Ole, 2026-12: 6 h for a heat pump room)', () => {
    const pump = defaultZone('p', 'TV-Stue', 'airToAir'); // starting value 0.5 h per 2 °C, so at most 1.5 h
    // learned about six times slower than the starting values: +3 °C at -1 °C outside said 5.5 h
    const slow = zoneThermal(pump, { k: 0.02, H: 0.62 });
    expect(slow.heatUpHours).toBeCloseTo(1.5, 2);
    expect(slow.capped).toEqual({ saidHours: expect.any(Number), capHours: 1.5 });
    expect(slow.capped!.saidHours!).toBeGreaterThan(3);
    expect(preheatModelHours(pump, 18, 21, -1, slow)).toBeLessThan(2.5);
    // a learned model that says it never gets there is held too
    const never = zoneThermal(pump, { k: 0.05, H: 0.9 });
    expect(never.heatUpHours).toBeCloseTo(1.5, 2);
    expect(never.capped!.saidHours).toBeNull();
    // what earlier preheats took is held as well: model × factor never passes the ceiling
    const withFactor = zoneThermal(pump, { k: 0.02, H: 3 }, 2.5);
    expect(withFactor.heatUpHours * (withFactor.factor ?? 1)).toBeLessThanOrEqual(1.5 + 1e-6);
    expect(withFactor.capped).toBeDefined();
    // inside the ceiling nothing changes, and nothing is shown
    const ok = zoneThermal(pump, { k: 0.02, H: 2 });
    expect(ok.capped).toBeUndefined();
    expect(ok.H).toBe(2);
    // a panel heater: 0.6 h, so at most 1.8 h; a water floor has no ceiling
    expect(zoneThermal(defaultZone('a', 'a', 'panel'), { k: 0.02, H: 0.5 }).heatUpHours).toBeCloseTo(1.8, 2);
    const floor = zoneThermal(defaultZone('f', 'f', 'hydronic'), { k: 0.02, H: 0.5 });
    expect(floor.capped).toBeUndefined();
    expect(floor.heatUpHours).toBeGreaterThan(5);
  });

  it('the preset model reproduces its own heat-up hours (18 → 20 °C at 0 °C outside)', () => {
    const z = defaultZone('z', 'z', 'hydronic'); // 5 h per 2 °C
    const lead = preheatLeadMs(z, 18, 20, 0);
    expect(lead).toBeCloseTo(5 * H * 1.1 + 15 * 60000, -3);
  });

  it('a water floor back from the holiday level in the cold gets the day it needs, not 12 hours', () => {
    const z = defaultZone('z', 'z', 'hydronic');
    // 17 → 21 °C at -10 °C with the starting values takes the model about 12.8 h; at -15 °C about 14.7 h
    expect(preheatModelHours(z, 17, 21, -10)).toBeGreaterThan(12.5);
    expect(preheatLeadMs(z, 17, 21, -15)).toBeGreaterThan(14.5 * H * 1.1);
    expect(MAX_PREHEAT_HOURS).toBe(48);
  });

  it('what the room\'s preheats have really taken moves the lead: a room twice as slow as its model starts twice as early', () => {
    const z = defaultZone('z', 'z', 'hydronic');
    const model = zoneThermal(z);
    const slow = zoneThermal(z, null, 2);
    expect(slow.factor).toBe(2);
    const base = preheatModelHours(z, 19, 21, 0, model);
    expect(preheatLeadMs(z, 19, 21, 0, slow)).toBe(Math.round(base * 2 * H * 1.1) + 15 * 60000);
    expect(preheatModelHours(z, 19, 21, 0, slow)).toBe(base); // the model's own hours are what a preheat is measured against
    // and the short away level is set no deeper than the room really gets back from in 4 hours
    expect(maxSetbackC(z, 21, 0, slow)).toBeLessThan(maxSetbackC(z, 21, 0, model));
  });

  it('an air-to-air heat pump gives less heat in the cold, so it starts earlier on a cold day than the plain model says', () => {
    expect(airPumpCapacity(5)).toBe(1);
    expect(airPumpCapacity(-15)).toBeCloseTo(0.85, 6);
    expect(airPumpCapacity(-40)).toBe(0.7);
    const pump = defaultZone('p', 'P', 'airToAir');
    const asIfPanel = { ...pump, heatingType: 'panel' as const };
    const m = zoneThermal(pump);
    expect(preheatModelHours(pump, 18, 21, -15, m)).toBeGreaterThan(preheatModelHours(asIfPanel, 18, 21, -15, m));
    expect(preheatModelHours(pump, 18, 21, 5, m)).toBeCloseTo(preheatModelHours(asIfPanel, 18, 21, 5, m), 6);
  });

  it('a faster learned room starts later than a slower one', () => {
    const z = defaultZone('z', 'z', 'hydronic');
    const fast = zoneThermal(z, { k: 0.02, H: 1.6 });
    const slow = zoneThermal(z, { k: 0.02, H: 0.8 });
    expect(preheatLeadMs(z, 18, 21, 0, fast)).toBeLessThan(preheatLeadMs(z, 18, 21, 0, slow));
  });

  it('learned values beat the preset', () => {
    const z = defaultZone('z', 'Z', 'hydronic'); // hydronic/high: 5 h / 12 h
    const preset = zoneThermal(z);
    expect(preset.heatUpHours).toBeCloseTo(5, 6);
    expect(preset.coastHours).toBeCloseTo(12, 6);
    const learned = zoneThermal(z, { k: 0.02, H: 0.9 });
    expect(learned.coastHours).toBeCloseTo(Math.log(20 / 18) / 0.02, 6);
    expect(zoneThermal(z, { k: null, H: null })).toEqual(preset);
  });
});

describe('i18n and reasons', () => {
  it('maps language codes and falls back to en', () => {
    expect(normalizeLang('nb')).toBe('no');
    expect(normalizeLang('de')).toBe('en');
    expect(t('no', 'state.home')).toBe('Hjemme');
    expect(t('en', 'missing.key')).toBe('missing.key');
  });
  it('renders a decision in both languages', () => {
    const d = evaluateZone(ctx({ windowActive: true, windowSince: Date.parse('2026-01-14T10:50:00Z') }));
    expect(renderDecision('en', d).short).toBe('At least 1 is home · Window open');
    expect(renderDecision('no', d).short).toBe('Minst 1 er hjemme · Åpent vindu');
  });

  it('says who is home instead of "the house is home"', () => {
    const r = (lang: 'en' | 'no', source: string, mode: string, since = '08:12') => renderReason(lang, { code: 'rule.house', params: { mode, source, since } });
    expect(r('en', 'persons', 'home')).toBe('At least 1 is home');
    expect(r('no', 'persons', 'home')).toBe('Minst 1 er hjemme');
    expect(r('no', 'persons', 'away')).toBe('Ingen er hjemme');
    expect(r('no', 'persons', 'holiday')).toBe('Ferie');
    expect(r('no', 'forced', 'away')).toBe('Huset satt manuelt til Borte');
    expect(r('en', 'none', 'home', '–')).toBe('No people set up');
    // the house card still says since when
    const house = renderReason('no', { code: 'rule.house', params: { mode: 'home', source: 'persons', since: '3t' } }, false);
    expect(house).toBe('Minst 1 er hjemme (for 3t siden)'); // how long ago, never a date
  });

  it('the short status is the presence reason plus at most one small extra, with no times', () => {
    const home = { mode: 'home' as const, since: Date.UTC(2026, 0, 14, 7), source: 'persons' as const };
    const plain = renderDecision('no', evaluateZone(ctx({ house: home })));
    expect(plain.short).toBe('Minst 1 er hjemme');
    const boost = renderDecision('no', evaluateZone(ctx({ house: home, modeOverride: { mode: 'boost', until: Date.UTC(2030, 0, 1) } })));
    expect(boost.short).toBe('Minst 1 er hjemme · Boost');
    const shed = renderDecision('no', evaluateZone(ctx({ house: home, shed: { dropC: 2, projectedKw: 6, limitKw: 5 } })));
    expect(shed.short).toBe('Minst 1 er hjemme · Senket for å holde effektgrensen');
    const people = renderDecision('no', evaluateZone(ctx({ persons: [{ id: 'l', name: 'Lilje', state: 'home', since: 1, present: true, leftAt: null, countsForHouse: true }] }, { rule: { type: 'people', personIds: ['l'] } })));
    expect(people.short).toBe('Lilje er hjemme');
    const any = [plain, boost, shed, people].map((x) => x.short).join(' ');
    expect(any).not.toMatch(/\d{1,2}:\d{2}|siden|kl\./);
    for (const x of [plain, boost, shed, people]) expect((x.short.match(/hjemme/gi) ?? []).length).toBeLessThanOrEqual(1); // never repeated within one status
    expect(any).not.toMatch(/Modus|modus/);
  });

  it('formats how long ago in a compact form', () => {
    expect(formatAgoCompact(5 * 60000, 'no')).toBe('5 min');
    expect(formatAgoCompact(5 * 3600000, 'no')).toBe('5t');
    expect(formatAgoCompact(5 * 3600000, 'en')).toBe('5h');
    expect(formatAgoCompact(3 * 86400000 + 4 * 3600000, 'no')).toBe('3d 4t');
    expect(formatAgoCompact(3 * 86400000, 'en')).toBe('3d');
  });

  it('saves the log with the timers it is given, so they belong to the app', () => {
    const calls: string[] = [];
    let pending: (() => void) | null = null;
    const data: Record<string, unknown> = {};
    const log = new EventLog({ get: (k) => data[k], set: (k, v) => void (data[k] = v) }, 'log', () => 1000, {
      setTimeout: (fn, ms) => {
        calls.push(`set ${ms}`);
        pending = fn;
        return 'handle';
      },
      clearTimeout: (h) => void calls.push(`clear ${String(h)}`),
    });
    log.add('x', 'one');
    log.add('x', 'two'); // one save is scheduled, not two
    expect(calls).toEqual(['set 5000']);
    pending?.();
    expect((data.log as unknown[]).length).toBe(2);
    log.add('x', 'three');
    log.flush();
    expect(calls).toEqual(['set 5000', 'set 5000', 'clear handle']);
    expect((data.log as unknown[]).length).toBe(3);
  });
});
