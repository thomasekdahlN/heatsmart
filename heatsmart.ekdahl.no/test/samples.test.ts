import { describe, expect, it } from 'vitest';
import { defaultZone } from '../lib/config';
import { fitModel } from '../lib/learning/analyze';
import { LearningService } from '../lib/learning/LearningService';
import { seedModel } from '../lib/engine/thermal';
import { Row, Samples } from '../lib/learning/samples';

const rowsOf = (s: Samples) => Array.from({ length: s.length }, (_, i) => s.row(i));

describe('Samples: the month of 5-minute samples in typed columns', () => {
  const rows: Row[] = [
    [29_000_000, 215, 42, -53, 1, 412],
    [29_000_005, 214, 42, null, 0, null],
    [29_000_010, -12, 10, 301, 3, 0],
    [29_000_015, 200, 43, 0, 2], // an old sample without sun
    [29_000_020, 201, 43, 0, 1, 0, 840], // with the power of the room's heating
  ];

  it('keeps every value, null included, and grows past its first size', () => {
    const s = new Samples(2);
    for (const r of rows) s.push(r);
    expect(s.length).toBe(5);
    expect(rowsOf(s)).toEqual(rows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5] ?? null, r[6] ?? null]));
  });

  it('is saved as base64 columns and read back the same', () => {
    const s = Samples.from(rows);
    const back = Samples.fromSaved(JSON.parse(JSON.stringify(s.toSaved())));
    expect(back).not.toBeNull();
    expect(rowsOf(back!)).toEqual(rowsOf(s));
  });

  it('reads data saved before there was a power column, and leaves the column out when no sample has power', () => {
    const old = Samples.from(rows.slice(0, 4));
    const saved = old.toSaved()!;
    expect(saved.power).toBeUndefined();
    const back = Samples.fromSaved(JSON.parse(JSON.stringify(saved)))!;
    expect(back.power(0)).toBeNull();
    back.push([29_000_020, 201, 43, 0, 1, 0, 840]);
    expect(back.power(4)).toBe(840);
    expect(back.toSaved()!.power).toBeDefined();
  });

  it('refuses columns that do not fit together, so the caller falls back', () => {
    const saved = Samples.from(rows).toSaved()!;
    expect(Samples.fromSaved({ ...saved, n: 6 })).toBeNull();
    expect(Samples.fromSaved({ ...saved, power: 'AAAA' })).toBeNull();
    expect(Samples.fromSaved({ ...saved, sun: 'AAAA' })).toBeNull();
    expect(Samples.fromSaved(null)).toBeNull();
    expect(Samples.fromSaved({ n: 'x' })).toBeNull();
  });

  it('lets the oldest go from the front and finds a time by halving', () => {
    const s = Samples.from(rows);
    expect(s.countBefore(29_000_010)).toBe(2);
    expect(s.dropFirst(2)).toEqual(rowsOf(Samples.from(rows.slice(0, 2))));
    expect(s.length).toBe(3);
    expect(s.minute(0)).toBe(29_000_010);
    expect(s.power(2)).toBe(840); // the power column moves along with the rest
    s.push([29_000_025, 210, 42, 10, 1, 5]);
    expect(rowsOf(s).map((r) => r[0])).toEqual([29_000_010, 29_000_015, 29_000_020, 29_000_025]);
  });

  it('skips what is not a sample in an old file', () => {
    expect(Samples.from([[1, 2, 3, null, 0], 'x', [1, 'a'], null]).length).toBe(1);
    expect(Samples.from(undefined).length).toBe(0);
  });

  it('fits the same model from the columns as from the rows', () => {
    const series: Row[] = [];
    let T = 19;
    for (let i = 0; i < 12 * 24 * 20; i++) {
      const heating = Math.floor(i / 36) % 2 === 0;
      T += (heating ? 0.9 : 0) * (5 / 60) - 0.03 * (T - 2) * (5 / 60);
      series.push([20_000_000 + i * 5, Math.round(T * 10), 42, 20, heating ? 1 : 0, null]);
    }
    const now = series[series.length - 1][0];
    expect(fitModel(Samples.from(series), seedModel('hydronic'), now)).toEqual(fitModel(series, seedModel('hydronic'), now));
  });
});

describe('Learning data on file', () => {
  const zone = defaultZone('z', 'Z', 'hydronic');

  function filled(now: { t: number }) {
    let saved = '';
    const svc = new LearningService({ read: () => saved || null, write: (s) => void (saved = s) }, () => now.t);
    for (let i = 0; i < 3 * 288; i++) {
      now.t += 5 * 60000;
      svc.sample('z', { roomTemp: 20 + (i % 7) / 10, target: 21, outdoor: i % 5 === 0 ? null : -3, heating: i % 3 === 0, sun: i % 2 ? 150 : null });
    }
    return { svc, file: () => saved };
  }

  it('reads a file from before the columns (rows as arrays) and writes it as columns', () => {
    const now = { t: Date.UTC(2026, 11, 1) };
    const { svc } = filled(now);
    const recent = svc.recent('z', 72);
    const legacy = JSON.stringify({ zones: { z: { rows: recent.map((r) => [r.t / 60000, Math.round(r.temp * 10), Math.round(r.target * 2), r.outdoor === null ? null : Math.round(r.outdoor * 10), r.heating === null ? 3 : r.heating ? 1 : 0, r.sun]) } } });
    let written = '';
    const old = new LearningService({ read: () => legacy, write: (s) => void (written = s) }, () => now.t);
    expect(old.recent('z', 72)).toEqual(recent);
    old.forget('nothing'); // something to save
    old.saveIfDue(true);
    const z = JSON.parse(written).zones.z;
    expect(z.rows).toEqual([]);
    expect(z.samples.n).toBe(recent.length);
    const again = new LearningService({ read: () => written, write: () => {} }, () => now.t);
    expect(again.recent('z', 72)).toEqual(recent);
    expect(again.history('z')).toEqual(old.history('z'));
  });

  it('keeps the learned model, the preheat record and the samples across a restart', () => {
    const now = { t: Date.UTC(2026, 11, 1) };
    const { svc, file } = filled(now);
    svc.recordPreheat('z', 'preset', 1.4);
    svc.analyzeIfDue([zone], true);
    svc.saveIfDue(true);
    const again = new LearningService({ read: file, write: () => {} }, () => now.t);
    expect(again.recent('z', 72)).toEqual(svc.recent('z', 72));
    expect(again.preheatRecord('z')).toEqual(svc.preheatRecord('z'));
    expect(again.getLearned('z')).toEqual(svc.getLearned('z'));
    expect(again.spanDays('z')).toBeCloseTo(svc.spanDays('z'), 6);
  });

  it('keeps 60 days of 10-minute samples by default, the days chosen (30–90) otherwise, and the model looks at the last 30', () => {
    const now = { t: Date.UTC(2026, 10, 1) };
    const svc = new LearningService({ read: () => null, write: () => {} }, () => now.t);
    for (let i = 0; i < 70 * 144; i++) {
      now.t += 10 * 60000;
      svc.sample('z', { roomTemp: 20 + (i % 144 < 72 ? 1 : 0), target: 21, outdoor: -3, heating: i % 144 < 72, sun: 0 });
    }
    const kept = svc.recent('z', 70 * 24);
    expect(kept.length).toBeGreaterThan(60 * 144 - 8);
    expect(kept.length).toBeLessThanOrEqual(60 * 144 + 6);
    expect(svc.spanDays('z')).toBeCloseTo(30, 0);
    // what left the 60 days is in the hourly summaries
    expect(svc.history('z', 120).length).toBeGreaterThan(69 * 24);
    // fewer days: the older samples move to the summaries at the next sample; and never fewer than 30 or more than 90
    svc.setRetentionDays(10);
    now.t += 10 * 60000;
    svc.sample('z', { roomTemp: 20, target: 21, outdoor: -3, heating: false, sun: 0 });
    expect(svc.recent('z', 70 * 24).length).toBeLessThanOrEqual(30 * 144 + 6);
    expect(svc.history('z', 120).length).toBeGreaterThan(69 * 24);
  });

  it('two months of samples for a room is a small file', () => {
    const now = { t: Date.UTC(2026, 11, 1) };
    let saved = '';
    const svc = new LearningService({ read: () => null, write: (s) => void (saved = s) }, () => now.t);
    for (let i = 0; i < 60 * 144; i++) {
      now.t += 10 * 60000;
      svc.sample('z', { roomTemp: 20, target: 21, outdoor: -3, heating: true, sun: 100 });
    }
    svc.saveIfDue(true);
    expect(saved.length).toBeLessThan(170_000); // the arrays were about 290 kB; a room without a meter saves no power column
  });
});
