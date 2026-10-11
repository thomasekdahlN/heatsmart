import { describe, expect, it } from 'vitest';
import { sunReport, SunSample } from '../lib/learning/sunReport';

const MIN = 60000;
const K = 0.04;
const H = 1.0;
const S_TRUE = 2;

/** A room simulated on a week of real-looking weather: sunshine from 8 to 16 on most days, a thermostat that keeps 21 °C. */
function week(sunStrength: number): SunSample[] {
  const rows: SunSample[] = [];
  let T = 20.5;
  let heating = false;
  const t0 = Date.UTC(2026, 3, 1);
  for (let m = 0; m < 7 * 1440; m += 5) {
    const hour = (m / 60) % 24;
    const day = Math.floor(m / 1440);
    const cloud = day % 3 === 1 ? 0.25 : 1;
    const sunKw = hour > 8 && hour < 16 ? Math.sin(((hour - 8) / 8) * Math.PI) * 0.7 * cloud : 0;
    const out = 4 + 3 * Math.sin((m / 1440) * 2 * Math.PI);
    if (T < 20.5) heating = true;
    if (T >= 21) heating = false;
    rows.push({ t: t0 + m * MIN, temp: Math.round(T * 10) / 10, target: 21, outdoor: out, heating, sun: Math.round(sunKw * 1000) });
    T += ((heating ? H : 0) - K * (T - out) + sunStrength * sunKw) * (5 / 60);
  }
  return rows;
}

describe('sun report', () => {
  it('follows a room that the sun warms closer with the learned sun term than without it', () => {
    const r = sunReport(week(S_TRUE), { k: K, H, S: S_TRUE });
    expect(r.hasSun).toBe(true);
    expect(r.measured.length).toBe(r.withSun.length);
    expect(r.maeWithSun).not.toBeNull();
    expect(r.maeWithSun as number).toBeLessThan(r.maeWithoutSun as number);
    expect(r.sunnyHours).toBeGreaterThan(20);
  });

  it('shows no gain from the sun for a room the sun does not warm', () => {
    const r = sunReport(week(0), { k: K, H, S: 0 });
    expect(r.maeWithSun).toBe(r.maeWithoutSun); // no sun term: the two lines are the same
  });

  it('measures the extra warming by strength of sunlight, close to what the room has learned', () => {
    const r = sunReport(week(S_TRUE), { k: K, H, S: S_TRUE });
    expect(r.bins.length).toBeGreaterThanOrEqual(3);
    for (const b of r.bins) {
      expect(b.n).toBeGreaterThanOrEqual(3);
      expect(b.predicted).toBeCloseTo(S_TRUE * b.sunKw, 1);
    }
    // the stronger the sun, the more the room warmed beyond the model without the sun
    const first = r.bins[0];
    const last = r.bins[r.bins.length - 1];
    expect(last.observed).toBeGreaterThan(first.observed);
    // and it is about what the sun term says (the thermostat and rounding add some noise)
    expect(Math.abs(last.observed - last.predicted)).toBeLessThan(0.6);
  });

  it('tells when there is no sunlight data at all, and copes with few readings', () => {
    const rows = week(S_TRUE).map((x) => ({ ...x, sun: null }));
    expect(sunReport(rows, { k: K, H, S: S_TRUE })).toMatchObject({ hasSun: false, sunnyHours: 0, bins: [] });
    expect(sunReport([], { k: K, H, S: 1 })).toMatchObject({ measured: [], maeWithSun: null, hasSun: false });
  });
});
