import { describe, expect, it } from 'vitest';
import { PriceService, parsePriceSlots, priceUrl } from '../lib/price/PriceService';
import { defaultPrice, defaultZone } from '../lib/config';
import { SavingsLedger, savingsStep } from '../lib/savings';
import { fitModel, Row } from '../lib/learning/analyze';
import { coastHoursFromK } from '../lib/learning/model';
import { LearningService } from '../lib/learning/LearningService';
import { seedModel } from '../lib/engine/thermal';
import { evaluateZone } from '../lib/engine/pipeline';
import { ctx, TZ } from './helpers/ctx';

function memStore() {
  const data: Record<string, unknown> = {};
  return { data, get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
}

function hourly(day: string, zone: string, prices: number[]) {
  return prices.map((p, h) => ({
    NOK_per_kWh: p,
    EUR_per_kWh: p / 11,
    EXR: 11,
    time_start: `${day}T${String(h).padStart(2, '0')}:00:00+01:00`,
    time_end: `${day}T${String((h + 1) % 24).padStart(2, '0')}:00:00+01:00`.replace(/T00:00/, h === 23 ? 'T24:00' : 'T00:00'),
  }));
}

describe('PriceService', () => {
  it('parses slots with any key casing and ignores junk', () => {
    const json = [
      { nok_per_kwh: 1.2, time_start: '2026-01-14T00:00:00+01:00', time_end: '2026-01-14T00:15:00+01:00' },
      { NOK_per_kWh: 0.8, time_start: '2026-01-14T00:15:00+01:00', time_end: '2026-01-14T00:30:00+01:00' },
      { foo: 1 },
    ];
    const slots = parsePriceSlots(json);
    expect(slots.map((s) => s.nok)).toEqual([1.2, 0.8]);
    expect(slots[0].end - slots[0].start).toBe(15 * 60000);
    expect(parsePriceSlots('x')).toEqual([]);
  });

  it('builds the zone url', () => {
    expect(priceUrl(2026, 1, 4, 'NO1')).toBe('https://www.hvakosterstrommen.no/api/v1/prices/2026/01-04_NO1.json');
  });

  it('returns the fixed price (incl. other charges) without fetching', async () => {
    let fetched = 0;
    const cfg = { ...defaultPrice(), otherChargesNok: 0.1 };
    const p = new PriceService({ getConfig: () => cfg, getTimezone: () => TZ, fetchJson: async () => void fetched++, store: memStore(), storeKey: 'p', log: () => {} });
    await p.update();
    expect(fetched).toBe(0);
    expect(p.nokPerKwh()).toBe(0.6);
    expect(p.level()).toBeNull();
  });

  it('fetches spot prices, applies VAT and classifies cheap/expensive', async () => {
    const urls: string[] = [];
    const prices = [0.4, 0.4, 0.4, 0.4, 0.5, 0.6, 1.0, 1.5, 1.6, 1.2, 1.0, 0.9, 0.8, 0.8, 0.9, 1.0, 1.4, 1.8, 1.7, 1.3, 1.0, 0.8, 0.6, 0.5];
    const cfg = { ...defaultPrice(), otherChargesNok: 0, type: 'spot' as const };
    let now = Date.parse('2026-01-14T01:00:00+01:00');
    const p = new PriceService({
      getConfig: () => cfg,
      getTimezone: () => TZ,
      fetchJson: async (url: string) => {
        urls.push(url);
        return url.includes('01-14') ? hourly('2026-01-14', 'NO1', prices) : hourly('2026-01-15', 'NO1', prices);
      },
      store: memStore(),
      storeKey: 'p',
      log: () => {},
      now: () => now,
    });
    await p.update();
    expect(urls).toHaveLength(1); // tomorrow only after 13:00
    expect(p.nokPerKwh(now)).toBeCloseTo(0.5, 3); // 0.4 × 1.25
    expect(p.level(now)).toBe('cheap');
    now = Date.parse('2026-01-14T08:00:00+01:00');
    expect(p.level(now)).toBe('expensive');
    now = Date.parse('2026-01-14T13:30:00+01:00');
    await p.update();
    expect(urls.some((u) => u.includes('01-15'))).toBe(true);
  });

  it('treats a flat price curve as normal', async () => {
    const cfg = { ...defaultPrice(), type: 'spot' as const };
    const now = Date.parse('2026-01-14T10:00:00+01:00');
    const p = new PriceService({ getConfig: () => cfg, getTimezone: () => TZ, fetchJson: async () => hourly('2026-01-14', 'NO1', Array(24).fill(1)), store: memStore(), storeKey: 'p', log: () => {}, now: () => now });
    await p.update();
    expect(p.level(now)).toBe('normal');
  });
});

describe('savings', () => {
  it('turns degrees below baseline into kWh and NOK', () => {
    // 2 °C lower for 10 h on a 2 kW room: 2 × (2/40) × 10 = 1 kWh heat, / COP 2 = 0.5 kWh
    const s = savingsStep({ baseline: 21, target: 19, dtHours: 10, nominalKw: 2, cop: 2, nokPerKwh: 1 });
    expect(s.kwh).toBeCloseTo(0.5, 6);
    expect(s.nok).toBeCloseTo(0.5, 6);
    expect(savingsStep({ baseline: 21, target: 22, dtHours: 1, nominalKw: 1, cop: 1, nokPerKwh: 1 }).kwh).toBeLessThan(0);
  });

  it('summarises today, last 7 days, month and total', () => {
    const store = memStore();
    const l = new SavingsLedger(store, 's');
    const day = (d: number) => Date.UTC(2026, 0, d, 12);
    l.add(day(14), TZ, 2, 3);
    l.add(day(10), TZ, 1, 1);
    l.add(day(2), TZ, 4, 5);
    const s = l.summary(day(14), TZ);
    expect(s.today).toEqual({ kwh: 2, nok: 3 });
    expect(s.last7).toEqual({ kwh: 3, nok: 4 });
    expect(s.month).toEqual({ kwh: 7, nok: 9 });
    l.save();
    expect(new SavingsLedger(store, 's').summary(day(14), TZ).total.kwh).toBe(7);
  });
});

/** Simulates a room with a bang-bang thermostat to produce 5-minute samples. */
function simulate(days: number, k: number, H: number, opts: { noise?: number; code?: 'signal' | 'inferred'; outdoor?: (i: number) => number; startMin?: number; band?: [number, number]; target?: (i: number) => number } = {}): Row[] {
  const { noise = 0.03, code = 'signal', band = [-0.6, 0.2] } = opts;
  const rows: Row[] = [];
  let T = 20.5;
  let heating = false;
  const t0 = opts.startMin ?? Math.floor(Date.UTC(2026, 0, 1) / 60000);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  for (let i = 0; i < days * 288; i++) {
    const out = opts.outdoor ? opts.outdoor(i) : -3 + 4 * Math.sin((i / 288) * 2 * Math.PI);
    const target = opts.target ? opts.target(i) : 21;
    if (T < target + band[0]) heating = true;
    if (T >= target + band[1]) heating = false;
    const dt = 5 / 60;
    T += ((heating ? H : 0) - k * (T - out)) * dt;
    rows.push([t0 + i * 5, Math.round((T + noise * rnd()) * 10), Math.round(target * 2), Math.round(out * 10), code === 'signal' ? (heating ? 1 : 0) : 3]);
  }
  return rows;
}

const nowOf = (rows: Row[]) => rows[rows.length - 1][0];

describe('thermal learning (one room model: dT/dt = H·u − k·(T − Tout))', () => {
  const prior = seedModel('hydronic');

  it('recovers cooling and heating behaviour from a simulated room', () => {
    const k = 0.02;
    const H = 0.9;
    const rows = simulate(30, k, H);
    const fit = fitModel(rows, prior, nowOf(rows));
    expect(fit.usable).toBe(true);
    expect(fit.k).toBeGreaterThan(k * 0.8);
    expect(fit.k).toBeLessThan(k * 1.2);
    expect(fit.H).toBeGreaterThan(H * 0.75);
    expect(fit.H).toBeLessThan(H * 1.25);
    expect(fit.coastHours).toBeCloseTo(coastHoursFromK(k), 0);
    expect(fit.idleSamples).toBeGreaterThan(96);
    expect(fit.heatSamples).toBeGreaterThan(96);
  });

  it('uses the outdoor temperature: a room losing heat faster in cold weather still gives the right k', () => {
    const k = 0.015;
    const H = 1.2;
    const cold = simulate(30, k, H, { outdoor: (i) => -12 + 5 * Math.sin(i / 90) });
    const fit = fitModel(cold, prior, nowOf(cold));
    expect(fit.k).toBeGreaterThan(k * 0.8);
    expect(fit.k).toBeLessThan(k * 1.2);
  });

  it('uses the wanted temperature when the thermostat gives no heating signal', () => {
    const k = 0.02;
    const H = 0.9;
    // a thermostat without signal, but with the usual night setback (21 °C by day, 18 °C from 22:00 to 06:00)
    const night = (i: number) => { const h = (i / 12) % 24; return h >= 22 || h < 6 ? 18 : 21; };
    const rows = simulate(30, k, H, { code: 'inferred', band: [-0.3, 0], target: night });
    const fit = fitModel(rows, prior, nowOf(rows));
    expect(fit.usable).toBe(true);
    expect(fit.k).toBeGreaterThan(k * 0.6);
    expect(fit.k).toBeLessThan(k * 1.4);
    expect(fit.H).toBeGreaterThan(H * 0.55);
    expect(fit.H).toBeLessThan(H * 1.6);
  });

  it('stays at the preset with too little data and is not marked usable', () => {
    const rows = simulate(0.3, 0.02, 0.9);
    const fit = fitModel(rows, prior, nowOf(rows));
    expect(fit.usable).toBe(false);
    expect(fit.k).toBeCloseTo(prior.k, 2);
  });

  it('is not usable until it has a month of data, however many windows that holds: the preset stays', () => {
    const three = simulate(21, 0.02, 0.9);
    const short = fitModel(three, prior, nowOf(three));
    expect(short.idleSamples).toBeGreaterThanOrEqual(96); // plenty of windows of both kinds, on plenty of days...
    expect(short.heatSamples).toBeGreaterThanOrEqual(96);
    expect(Math.min(short.idleDays, short.heatDays)).toBeGreaterThanOrEqual(10);
    expect(short.spanDays).toBeLessThan(28);
    expect(short.usable).toBe(false); // ...but not a month
    const month = simulate(30, 0.02, 0.9);
    const full = fitModel(month, prior, nowOf(month));
    expect(full.spanDays).toBeGreaterThanOrEqual(28);
    expect(full.usable).toBe(true);
  });

  it('keeps a model that was good when the sliding month no longer holds enough heating (the room does not forget its winter in summer)', () => {
    let blob: string | null = null;
    let now = Date.UTC(2026, 0, 1);
    const z = defaultZone('z', 'Z', 'hydronic');
    const svc = new LearningService({ read: () => blob, write: (d) => void (blob = d) }, () => now);
    const feed = (days: number, heating: (i: number) => boolean) => {
      const rows = simulate(days, 0.02, 0.9, { startMin: Math.floor(now / 60000) });
      for (const r of rows) {
        now = r[0] * 60000;
        svc.sample('z', { roomTemp: r[1] / 10, target: 21, outdoor: (r[3] as number) / 10, heating: heating(r[0]) ? r[4] === 1 : false });
      }
    };
    feed(30, () => true);
    svc.analyzeIfDue([z], true);
    const winter = svc.getLearned('z')!;
    expect(winter.usable).toBe(true);
    // a warm month: the heating never comes on, so the month has no heating windows to learn from
    now += 5 * 60000;
    feed(31, () => false);
    svc.analyzeIfDue([z], true);
    expect(svc.getLearned('z')).toMatchObject({ usable: true, k: winter.k, H: winter.H });
    expect(svc.spanDays('z')).toBeGreaterThan(28);
  });

  it('ignores excluded samples (window open)', () => {
    const rows = simulate(10, 0.02, 0.9).map((r) => [r[0], r[1], r[2], r[3], 2] as Row);
    const fit = fitModel(rows, prior, nowOf(rows));
    expect(fit.usable).toBe(false);
    expect(fit.idleSamples + fit.heatSamples).toBe(0);
  });

  it('keeps learning: newer data move the model, older data fade (seasons)', () => {
    const winter = simulate(30, 0.02, 0.9, { startMin: Math.floor(Date.UTC(2026, 0, 1) / 60000) });
    const lastWinter = nowOf(winter);
    const spring = simulate(30, 0.01, 0.9, { startMin: lastWinter + 5 });
    const all = [...winter, ...spring];
    const fit = fitModel(all, prior, nowOf(all));
    const winterOnly = fitModel(winter, prior, lastWinter);
    expect(fit.k).toBeLessThan(winterOnly.k); // the room now holds heat better, and the model follows
    expect(Math.abs(fit.k - 0.01)).toBeLessThan(Math.abs(fit.k - 0.02));
  });

  it('LearningService stores samples (incl. excluded and no-signal ones), refits hourly and persists', () => {
    let blob: string | null = null;
    let now = Date.UTC(2026, 0, 1);
    const z = defaultZone('z', 'Z', 'hydronic');
    const svc = new LearningService({ read: () => blob, write: (d) => void (blob = d) }, () => now);
    const rows = simulate(30, 0.02, 0.9);
    for (const r of rows) {
      now = r[0] * 60000;
      svc.sample('z', { roomTemp: r[1] / 10, target: 21, outdoor: (r[3] as number) / 10, heating: r[4] === 1 });
    }
    svc.analyzeIfDue([z], true);
    const learned = svc.getLearned('z');
    expect(learned?.usable).toBe(true);
    expect(learned?.k).not.toBeNull();
    svc.saveIfDue(true);
    const again = new LearningService({ read: () => blob, write: () => {} }, () => now);
    again.analyzeIfDue([z], true);
    expect(again.getLearned('z')?.k).toBeCloseTo(learned!.k as number, 6);
    // not due again within the hour, due after it
    const before = svc.getLearned('z')!.updatedAt;
    now += 10 * 60000;
    svc.analyzeIfDue([z]);
    expect(svc.getLearned('z')!.updatedAt).toBe(before);
    now += 60 * 60000;
    svc.analyzeIfDue([z]);
    expect(svc.getLearned('z')!.updatedAt).toBeGreaterThan(before);
    expect(svc.recent('z', 2).length).toBeGreaterThan(0);
  });
});

describe('pipeline: price and shed stages', () => {
  const price = (level: 'cheap' | 'expensive' | 'normal', coastMinutes = 0) => ({ level, nokPerKwh: 0.5, coastMinutes, maxOverheatC: 1, coastDropC: 1 });

  it('stores heat when power is cheap, automatically in rooms that keep their heat only', () => {
    const d = evaluateZone(ctx({ price: price('cheap') }));
    expect(d.target).toBe(22);
    expect(d.reasons[d.headline].code).toBe('price.cheap'); // the room says why
    expect(evaluateZone(ctx({ price: price('cheap') }, { heatingType: 'panel' })).target).toBe(21); // keeps its heat about 4 h: no
    expect(evaluateZone(ctx({ price: price('cheap') }, { maxTemp: 21.5 })).target).toBe(21.5);
  });

  it('coasts when expensive if the room is warm and has enough storage, for a limited time', () => {
    const thermal = { heatUpHours: 5, coastHours: 12 };
    const z = {};
    const d = evaluateZone(ctx({ price: price('expensive'), thermal, roomTemp: 21 }, z));
    expect(d.target).toBe(20);
    expect(d.reasons[d.headline].code).toBe('price.expensive');
    expect(evaluateZone(ctx({ price: price('expensive'), thermal, roomTemp: 19 }, z)).target).toBe(21); // already cold
    expect(evaluateZone(ctx({ price: price('expensive', 400), thermal, roomTemp: 21 }, z)).target).toBe(21); // coasted long enough
    expect(evaluateZone(ctx({ price: price('expensive'), thermal: { heatUpHours: 1, coastHours: 2 }, roomTemp: 21 }, z)).target).toBe(21); // low storage
  });

  it('does not shift price in away or holiday', () => {
    const c = ctx({ price: price('cheap'), house: { mode: 'away', since: 1, source: 'persons' } }, {});
    expect(evaluateZone(c).target).toBe(20);
  });

  it('capacity shed lowers the target and is explained', () => {
    const d = evaluateZone(ctx({ shed: { dropC: 2, projectedKw: 6.2, limitKw: 5 } }));
    expect(d).toMatchObject({ state: 'shed', target: 19, unshedTarget: 21 });
    expect(d.reasons[d.headline].code).toBe('shed.capacity');
  });

  it('shed never goes below the room minimum, nor touches manual/window', () => {
    expect(evaluateZone(ctx({ shed: { dropC: 20, projectedKw: 6, limitKw: 5 } }, { minTemp: 17 })).target).toBe(17);
    expect(evaluateZone(ctx({ shed: { dropC: 2, projectedKw: 6, limitKw: 5 }, manualTarget: { target: 22, until: Date.UTC(2030, 0, 1) } })).target).toBe(22);
    expect(evaluateZone(ctx({ shed: { dropC: 2, projectedKw: 6, limitKw: 5 }, windowActive: true })).state).toBe('window');
  });
});
