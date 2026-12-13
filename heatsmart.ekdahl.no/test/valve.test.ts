import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultConfig, defaultZone } from '../lib/config';
import { Director, DirectorEvent } from '../lib/Director';
import { ClimateService } from '../lib/climate/ClimateService';
import { checkValve, newValveState, stepValve, ValveSample, VALVE_CLEAR_MS, VALVE_CONFIRM_MS } from '../lib/engine/valve';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { Timers } from '../lib/appTypes';
import { FakeGateway } from './helpers/fakeGateway';
import { TZ } from './helpers/ctx';

const MIN = 60000;
const HOUR = 3600000;
const NOW = Date.UTC(2026, 0, 14, 12);

/** 5-minute samples over the last `hours`, from a function of the hours before now (negative). */
function series(hours: number, f: (h: number) => Partial<ValveSample>): ValveSample[] {
  const out: ValveSample[] = [];
  for (let m = -hours * 60; m <= 0; m += 5) {
    out.push({ t: NOW + m * MIN, temp: 22, target: 21, outdoor: 0, heating: false, sun: 0, ...f(m / 60) });
  }
  return out;
}

describe('checkValve: a valve that sticks in a water-heated room', () => {
  // a light water floor: about 0.4 °C/h with 22 °C inside and 0 °C outside when the heat is off (the type's own loss)
  const H = 0.4;

  it('stuck open: the heat has been off for hours, the room is too warm and does not cool', () => {
    const f = checkValve('hydronicLight', H, 0, series(5, (h) => ({ temp: 22.6 + 0.05 * h })), NOW);
    expect(f).toMatchObject({ kind: 'open' });
    expect(f!.gapC).toBeCloseTo(1.6, 1);
    expect(f!.slope).toBeCloseTo(0.05, 2);
    expect(f!.expected).toBeLessThan(-0.3);
    expect(f!.share).toBeGreaterThan(0.9);
  });

  it('a room that cools as it should is not a stuck valve, even when it is too warm', () => {
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ temp: 22.6 - 0.35 * h })), NOW)).toBeNull();
  });

  it('a floor in concrete gets three hours to give off its heat first', () => {
    // off for 5 h: enough for a light floor (1.5 + 3 h), not for concrete (3 + 3 h)
    const s = series(5, (h) => ({ temp: 22.6 + 0.05 * h }));
    expect(checkValve('hydronicLight', H, 0, s, NOW)).not.toBeNull();
    expect(checkValve('hydronic', H, 0, s, NOW)).toBeNull();
    expect(checkValve('hydronic', H, 0, series(6.5, (h) => ({ temp: 22.6 + 0.05 * h })), NOW)).toMatchObject({ kind: 'open' });
  });

  it('says nothing when the data cannot tell', () => {
    const warm = (h: number) => ({ temp: 22.6 + 0.05 * h });
    // electric heating and heat pumps have no valve
    expect(checkValve('electric', H, 0, series(5, warm), NOW)).toBeNull();
    expect(checkValve('airToAir', H, 0, series(5, warm), NOW)).toBeNull();
    // the heat was on in between, or the signal is not known
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ ...warm(h), heating: h > -2 && h < -1.8 ? true : false })), NOW)).toBeNull();
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ ...warm(h), heating: null })), NOW)).toBeNull();
    // sun on the windows
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ ...warm(h), sun: 300 })), NOW)).toBeNull();
    // a sensor that jumps
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ temp: h > -1 && h < -0.9 ? 30 : warm(h).temp })), NOW)).toBeNull();
    // the wanted temperature changed (a setback, a window)
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ ...warm(h), target: h > -1 ? 19 : 21 })), NOW)).toBeNull();
    // no outdoor temperature
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ ...warm(h), outdoor: null })), NOW)).toBeNull();
    // too little data, or old
    expect(checkValve('hydronicLight', H, 0, series(2, warm), NOW)).toBeNull();
    expect(checkValve('hydronicLight', H, 0, series(5, warm), NOW + HOUR)).toBeNull();
    // only a little above the wanted temperature
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ temp: 21.6 + 0.05 * h })), NOW)).toBeNull();
  });

  it('the sun the room has learned is allowed for', () => {
    const s = series(5, (h) => ({ temp: 22.6 + 0.05 * h, sun: 90 }));
    expect(checkValve('hydronicLight', H, 0, s, NOW)).not.toBeNull();
    expect(checkValve('hydronicLight', H, 6, s, NOW)).toBeNull(); // 6 °C/h per kW/m²: 90 W/m² explains the warming
  });

  it('stuck closed: the heat has been on for hours, the room is too cold and cools as if it were off', () => {
    const s = series(5, (h) => ({ temp: 19 - 0.33 * h, target: 21, heating: true }));
    expect(checkValve('hydronicLight', H, 0, s, NOW)).toMatchObject({ kind: 'closed' });
    // a room that warms, however slowly, gets heat
    expect(checkValve('hydronicLight', H, 0, series(5, (h) => ({ temp: 19 + 0.1 * h, target: 21, heating: true })), NOW)).toBeNull();
  });
});

describe('stepValve: told after an hour, let go after two', () => {
  const finding = { kind: 'open' as const, gapC: 1.5, hours: 4.5, slope: 0.05, expected: -0.4, share: 1.1 };
  it('confirms, holds through a gap, and lets go', () => {
    const st = newValveState();
    expect(stepValve(st, finding, 0)).toBeNull();
    expect(stepValve(st, finding, VALVE_CONFIRM_MS - MIN)).toBeNull();
    expect(stepValve(st, finding, VALVE_CONFIRM_MS)).toBe('started');
    expect(st.alerted).toBe(true);
    // a round or two without it does not end it
    expect(stepValve(st, null, VALVE_CONFIRM_MS + 30 * MIN)).toBeNull();
    expect(st.alerted).toBe(true);
    expect(stepValve(st, null, VALVE_CONFIRM_MS + VALVE_CLEAR_MS)).toBe('ended');
    expect(st.kind).toBeNull();
  });
  it('a finding that does not last is forgotten', () => {
    const st = newValveState();
    stepValve(st, finding, 0);
    expect(stepValve(st, null, 20 * MIN)).toBeNull();
    expect(st.kind).toBeNull();
  });
});

describe('a stuck valve in the app', () => {
  const timers: Timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: (h) => clearTimeout(h), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h) };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-14T09:00:00Z')); // 10:00 in Oslo: the Home calendar is at 21 °C all day
  });
  afterEach(() => vi.useRealTimers());

  function build(rooms: string[]) {
    const logs: string[] = [];
    const events: DirectorEvent[] = [];
    const gw = new FakeGateway();
    gw.addDevice({ id: 'out', zoneId: 'root', capabilities: ['measure_temperature'], values: { measure_temperature: 0 }, updated: { measure_temperature: Date.now() } });
    const cfg = defaultConfig();
    cfg.climate.curve = [{ t: 0, offset: 0 }];
    cfg.climate.useForecast = false;
    cfg.climate.outdoorDeviceId = 'out';
    cfg.zones = rooms.map((id) => {
      gw.addZone(id, id);
      gw.addThermostat(`t-${id}`, id, 21, 22.5, ['thermostat_state']);
      gw.getDevice(`t-${id}`)!.values.thermostat_state = false;
      return { ...defaultZone(id, id, 'hydronicLight'), thermostats: [{ deviceId: `t-${id}`, enabled: true }] };
    });
    const data: Record<string, unknown> = { config: cfg };
    const store = { get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
    const director: Director = new Director({
      store,
      gateway: gw,
      climate: new ClimateService({ gateway: gw, getConfig: () => director.getConfig().climate, getLocation: () => null, fetchJson: async () => ({}), store, storeKey: 'climate', log: () => {} }),
      price: new PriceService({ getConfig: () => director.getConfig().price, getTimezone: () => TZ, fetchJson: async () => [], store, storeKey: 'prices', log: () => {} }),
      learning: new LearningService({ read: () => null, write: () => {} }),
      timers,
      getTimezone: () => TZ,
      getLang: () => 'en',
      log: (m: string) => void logs.push(m),
      emit: (e) => void events.push(e),
    });
    return { gw, director, logs, events };
  }

  /**
   * Runs the house for `hours`, the rooms warming `perHour` °C/h with the heat off. The rooms have no model of their own yet: a
   * light water floor's starting values give about 1.1 °C/h at full heat, so a valve that is open lets the room warm.
   */
  async function run(gw: FakeGateway, rooms: Record<string, number>, hours: number, start = 22.5) {
    for (let m = 0; m < hours * 60; m += 5) {
      for (const [id, perHour] of Object.entries(rooms)) gw.emit(`t-${id}`, 'measure_temperature', Math.round((start + (perHour * m) / 60) * 100) / 100);
      gw.emit('out', 'measure_temperature', 0);
      await vi.advanceTimersByTimeAsync(5 * MIN);
    }
  }

  it('warns about the room, tells the flow and the log, and lets go when the room cools again', async () => {
    const { gw, director, logs, events } = build(['Bedroom']);
    await director.start();
    await run(gw, { Bedroom: 0.25 }, 6.5);
    const snap = director.getSnapshot('Bedroom')!;
    expect(snap.warnings.some((w) => /valve looks stuck open/.test(w))).toBe(true);
    expect(logs.filter((l) => l.startsWith('[valve] Bedroom: looks stuck open'))).toHaveLength(1);
    expect(events.filter((e) => e.type === 'valveStuck')).toEqual([expect.objectContaining({ type: 'valveStuck', zone: 'Bedroom', kind: 'open' })]);
    // greased: the room cools; the warning goes after a while
    await run(gw, { Bedroom: -0.4 }, 4, 24);
    expect(director.getSnapshot('Bedroom')!.warnings.some((w) => /valve/.test(w))).toBe(false);
    expect(logs.some((l) => l === '[valve] Bedroom: the room behaves as it should again')).toBe(true);
    director.stop();
  });

  it('several water-heated rooms at once is the heat source, not one valve: no room is warned', async () => {
    const { gw, director, logs, events } = build(['A', 'B', 'C']);
    await director.start();
    await run(gw, { A: 0.25, B: 0.25, C: -0.4 }, 6.5);
    expect(director.getSnapshot('A')!.warnings.some((w) => /valve/.test(w))).toBe(false);
    expect(events.some((e) => e.type === 'valveStuck')).toBe(false);
    expect(logs.filter((l) => /all look like a valve stuck open at once/.test(l))).toHaveLength(1);
    director.stop();
  });
});
