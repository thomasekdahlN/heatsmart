import { describe, expect, it } from 'vitest';
import { ARCHIVE_DAYS, LearningService } from '../lib/learning/LearningService';
import { HISTORY_DAYS, SolarService } from '../lib/solar/SolarService';

const DAY = 86400000;
const HOUR = 3600000;

describe('four months of history, rolling', () => {
  function learning() {
    let clock = Date.UTC(2026, 0, 1);
    let saved: string | null = null;
    const svc = new LearningService({ read: () => saved, write: (d) => void (saved = d) }, () => clock);
    const feed = (days: number, over: (day: number, hour: number) => { temp: number; target: number; outdoor: number | null; heating: boolean | null; sun: number | null }) => {
      for (let m = 0; m < days * 1440; m += 5) {
        const hour = Math.floor(m / 60) % 24;
        const o = over(Math.floor(m / 1440), hour);
        svc.sample('z', { roomTemp: o.temp, target: o.target, outdoor: o.outdoor, heating: o.heating, sun: o.sun });
        clock += 5 * 60000;
      }
    };
    return { svc, feed, now: () => clock, saved: () => saved, advance: (ms: number) => void (clock += ms), flush: () => svc.saveIfDue(true) };
  }

  it('keeps 10-minute samples for the days chosen and squeezes older ones into hourly summaries', () => {
    const t = learning();
    t.svc.setRetentionDays(30);
    // day d: temperature 20 + d/10, heating on 30 minutes of every hour, sun only at noon
    t.feed(40, (d, h) => ({ temp: 20 + d / 10, target: 21, outdoor: 2, heating: ((t.now() / 60000) % 60) < 30, sun: h === 12 ? 300 : 0 }));
    const recent = t.svc.recent('z', 24 * 40);
    expect(recent.length).toBeLessThanOrEqual(30 * 144 + 6);
    expect(recent[0].t).toBeGreaterThanOrEqual(t.now() - 30 * DAY - HOUR);
    expect(recent[0].t).toBeLessThan(t.now() - 29 * DAY); // and really about a month back
    const history = t.svc.history('z');
    expect(history.length).toBeGreaterThan(40 * 24 - 24); // nearly every hour of the 40 days, summarised or by the hour
    expect(history[0].t).toBeLessThan(t.now() - 30 * DAY); // reaches back past the month
    const old = history[10]; // day 0, ten hours in
    expect(old.temp).toBeCloseTo(20, 1);
    expect(old.target).toBe(21);
    expect(old.outdoor).toBe(2);
    expect(old.heatShare).toBeGreaterThanOrEqual(45);
    expect(old.heatShare).toBeLessThanOrEqual(55); // heat on 30 of 60 minutes
  });

  it('drops summaries older than four months, and stays small', () => {
    const t = learning();
    t.feed(135, () => ({ temp: 20, target: 21, outdoor: 0, heating: false, sun: null }));
    const history = t.svc.history('z', 400);
    expect(history[0].t).toBeGreaterThanOrEqual(t.now() - (ARCHIVE_DAYS + 1) * DAY - HOUR);
    expect(history.length).toBeLessThan((ARCHIVE_DAYS + 1) * 24);
    t.flush();
    // one room, four months: well under two megabytes
    expect((t.saved() as string).length).toBeLessThan(2_000_000);
  });

  it('survives a restart with its history', () => {
    const t = learning();
    t.feed(18, () => ({ temp: 20, target: 21, outdoor: 1, heating: true, sun: 50 }));
    t.flush();
    const again = new LearningService({ read: () => t.saved(), write: () => {} }, t.now);
    expect(again.history('z').length).toBe(t.svc.history('z').length);
  });
});

describe('four months of sunlight, rolling', () => {
  it('keeps what was forecast for the hours that have passed, drops anything older than four months and does not join across holes', async () => {
    let clock = Date.UTC(2026, 0, 1, 12);
    const store: Record<string, unknown> = {};
    const make = () =>
      new SolarService({
        getLocation: () => ({ lat: 59.91, lon: 10.75 }),
        fetchJson: async () => {
          const time: number[] = [];
          for (let i = -24; i <= 48; i++) time.push(Math.floor(clock / 1000) + i * 3600);
          return { hourly: { time, direct_normal_irradiance_instant: time.map(() => 400), diffuse_radiation_instant: time.map(() => 60) } };
        },
        store: { get: (k) => store[k], set: (k, v) => void (store[k] = JSON.parse(JSON.stringify(v))) },
        storeKey: 'solar',
        now: () => clock,
        log: () => {},
      });
    const svc = make();
    // a fetch every 6 hours for 130 days
    for (let i = 0; i < 130 * 4; i++) {
      await svc.update(true);
      clock += 6 * HOUR;
    }
    const saved = store.solar as { series: Array<[number, number, number]> };
    const span = (saved.series[saved.series.length - 1][0] - saved.series[0][0]) / 86400;
    expect(span).toBeGreaterThan(HISTORY_DAYS);
    expect(span).toBeLessThan(HISTORY_DAYS + 3.5); // the past four months plus the days ahead
    expect(saved.series.length).toBeLessThan((HISTORY_DAYS + 4) * 24);
    expect(JSON.stringify(saved).length).toBeLessThan(250_000);
    // a past day is still there, a day beyond four months is not
    clock -= 6 * HOUR;
    expect(svc.verticalKw(clock - 60 * DAY, 180)).not.toBeNull(); // a day two months back is still known
    expect(svc.verticalKw(clock - (HISTORY_DAYS + 5) * DAY, 180)).toBeNull(); // beyond four months it is gone
    expect(saved.series.some((e) => e[0] * 1000 < clock - 100 * DAY)).toBe(true);
    expect(saved.series.some((e) => e[0] * 1000 < clock - (HISTORY_DAYS + 1) * DAY)).toBe(false);
  });
});
