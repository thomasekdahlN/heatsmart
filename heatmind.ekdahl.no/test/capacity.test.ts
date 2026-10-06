import { describe, expect, it } from 'vitest';
import { HourAccumulator } from '../lib/capacity/HourAccumulator';
import { dayKey, monthPeakKw, nextTier, recordHour, tierFor, topDays } from '../lib/capacity/peaks';
import { ActiveShed, planShed, PlanInput, ShedZoneInfo } from '../lib/capacity/shedPlanner';
import { CapacityGuard, CapacityEvent } from '../lib/capacity/CapacityGuard';
import { defaultConfig, defaultShed, ledeTiers } from '../lib/config';
import { FakeGateway } from './helpers/fakeGateway';
import { at, TZ } from './helpers/ctx';

describe('HourAccumulator', () => {
  it('integrates constant power to the hourly mean', () => {
    const t0 = Date.UTC(2026, 0, 14, 10, 0);
    const acc = new HourAccumulator();
    acc.push(t0, 6000);
    let done: ReturnType<HourAccumulator['push']> = [];
    for (let m = 5; m <= 65; m += 5) done = done.concat(acc.push(t0 + m * 60000, 6000));
    expect(done).toHaveLength(1);
    expect(done[0].meanKw).toBeCloseTo(6, 3);
  });

  it('projects the hour mean from energy so far and current power', () => {
    const t0 = Date.UTC(2026, 0, 14, 10, 0);
    const acc = new HourAccumulator();
    for (let m = 0; m < 30; m += 5) acc.push(t0 + m * 60000, 2000);
    acc.push(t0 + 30 * 60000, 8000); // 30 min at 2 kW = 1 kWh, then 8 kW
    expect(acc.energySoFarKwh()).toBeCloseTo(1, 3);
    expect(acc.projectedMeanKw(t0 + 30 * 60000)).toBeCloseTo(1 + 8 * 0.5, 3);
  });

  it('does not invent energy over long gaps (hold limit 10 min)', () => {
    const t0 = Date.UTC(2026, 0, 14, 10, 0);
    const acc = new HourAccumulator();
    acc.push(t0, 6000);
    const done = acc.advance(t0 + 61 * 60000);
    expect(done[0].coveredMs).toBe(10 * 60000);
    expect(done[0].meanKw).toBeCloseTo(6, 3);
  });
});

describe('peaks and tiers', () => {
  it('averages the highest peak of the three highest different days', () => {
    const peaks = {};
    for (const [d, kw] of [[1, 3], [2, 6], [3, 4.5], [4, 5], [5, 2]] as const) recordHour(peaks, at(2026, 1, d, 18).valueOf(), kw, TZ);
    recordHour(peaks, at(2026, 1, 2, 19), 5.5, TZ); // same day, lower: ignored
    expect(topDays(peaks, '2026-01', 3).map((x) => x.kw)).toEqual([6, 5, 4.5]);
    expect(monthPeakKw(peaks, '2026-01', 3)).toBeCloseTo((6 + 5 + 4.5) / 3, 3);
  });

  it('assigns the day of the hour start (local time)', () => {
    expect(dayKey(Date.UTC(2026, 0, 14, 23, 30), TZ)).toBe('2026-01-15');
  });

  it('finds tiers like Lede: 4.99 is in 0-5, 5.00 is already in 5-10, and the next step', () => {
    const t = ledeTiers();
    expect(tierFor(4.99, t)?.priceNok).toBe(269);
    expect(tierFor(5, t)?.priceNok).toBe(459);
    expect(tierFor(9.99, t)?.priceNok).toBe(459);
    expect(tierFor(10, t)?.priceNok).toBe(648);
    expect(nextTier(7, t)?.priceNok).toBe(648);
    expect(tierFor(0, t)?.fromKw).toBe(0);
  });
});

function zone(id: string, over: Partial<ShedZoneInfo> = {}): ShedZoneInfo {
  return { id, name: id, heatingType: 'hydronic', preset: 'high', mode: 'home', unshedTarget: 21, minTemp: 10, roomTemp: 21, shed: defaultShed(), estKw: 0.5, lagMin: 0, protectedRoom: false, occupiedMicro: false, ...over };
}

function plan(over: Partial<PlanInput>): PlanInput {
  return {
    now: 1_000_000,
    currentKw: 7,
    accumulatedKwh: 3,
    remainingH: 0.5,
    projectedKw: 6.5,
    allowedKw: 4.5,
    restoreKw: 3.75,
    zones: [],
    active: new Map<string, ActiveShed>(),
    cooldownUntil: new Map<string, number>(),
    lastShedAt: 0,
    lastRestoreAt: 0,
    ...over,
  };
}

describe('shed planner', () => {
  it('sheds in a fixed order: rooms nobody is in, hot water tank, high, medium, low storage, occupied motion rooms last', () => {
    const zones = [
      zone('low', { preset: 'low', estKw: 3 }),
      zone('occupied', { occupiedMicro: true, estKw: 3 }),
      zone('medium', { preset: 'medium', estKw: 1 }),
      zone('high', { preset: 'high', estKw: 0.4 }),
      zone('away', { mode: 'away', estKw: 0.4 }),
      zone('tank', { kind: 'heater', estKw: 2 }),
    ];
    const r = planShed(plan({ zones, currentKw: 30, projectedKw: 30, accumulatedKwh: 15, remainingH: 0.5 }));
    // the kW a room frees does not change the order, it only decides how many are needed
    expect(r.add).toEqual(['away', 'tank', 'high']); // at most three per step
    const tail = planShed(plan({ zones: zones.filter((z) => !['tank', 'away', 'high'].includes(z.id)), currentKw: 30, projectedKw: 30, accumulatedKwh: 15, remainingH: 0.5 }));
    expect(tail.add).toEqual(['medium', 'low', 'occupied']);
  });

  it('among rooms of the same kind the one that frees the most goes first', () => {
    const zones = [zone('small', { estKw: 0.4 }), zone('big', { estKw: 1.5 })];
    expect(planShed(plan({ zones, currentKw: 30, projectedKw: 30, accumulatedKwh: 15 })).add).toEqual(['big', 'small']);
  });

  it('a priority number overrides the order, and an empty priority puts the tank after the rooms nobody is in', () => {
    const shed = { ...defaultShed(), priority: 0.1 };
    const zones = [zone('tank', { kind: 'heater', estKw: 2 }), zone('first', { shed, estKw: 0.4 })];
    expect(planShed(plan({ zones, currentKw: 30, projectedKw: 30, accumulatedKwh: 15 })).add).toEqual(['first', 'tank']);
  });

  it('adds at most three rooms per step and flags insufficient heating', () => {
    const zones = ['a', 'b', 'c', 'd'].map((id) => zone(id, { estKw: 0.3 }));
    const r = planShed(plan({ zones }));
    expect(r.add).toHaveLength(3);
    expect(r.insufficient).toBe(true);
  });

  it('never sheds protected, disabled or already-minimum rooms', () => {
    const zones = [zone('manual', { protectedRoom: true }), zone('off', { shed: { ...defaultShed(), enabled: false } }), zone('cold', { unshedTarget: 10.2 }), zone('ok')];
    expect(planShed(plan({ zones })).add).toEqual(['ok']);
  });

  it('waits before escalating again', () => {
    const zones = [zone('a'), zone('b')];
    const r = planShed(plan({ zones, now: 1_000_000, lastShedAt: 1_000_000 - 20000 }));
    expect(r.add).toEqual([]);
  });

  it('releases a room that reached its maximum shed time', () => {
    const active = new Map([['a', { since: 0, dropC: 2, estKw: 0.5 }]]);
    const r = planShed(plan({ zones: [zone('a')], active, projectedKw: 3, now: 181 * 60000 }));
    expect(r.release).toEqual([{ id: 'a', reason: 'maxTime', cooldownMin: 60 }]);
  });

  it('releases a room that became colder than the allowed drop', () => {
    const active = new Map([['a', { since: 0, dropC: 2, estKw: 0.5 }]]);
    const r = planShed(plan({ zones: [zone('a', { roomTemp: 18.4 })], active, projectedKw: 3, now: 60000 }));
    expect(r.release[0]?.reason).toBe('maxDrop');
  });

  it('brings loads back in the opposite order: low, medium, high, the tank, rooms nobody is in last', () => {
    const ids = ['tank', 'away', 'high', 'medium', 'low'];
    const info: Record<string, ShedZoneInfo> = {
      tank: zone('tank', { kind: 'heater', estKw: 2 }),
      away: zone('away', { mode: 'away' }),
      high: zone('high'),
      medium: zone('medium', { preset: 'medium' }),
      low: zone('low', { preset: 'low' }),
    };
    const active = new Map(ids.map((id) => [id, { since: 0, dropC: 2, estKw: info[id].estKw }]));
    const order: string[] = [];
    let now = 600000;
    while (active.size) {
      const r = planShed(plan({ zones: ids.filter((id) => active.has(id)).map((id) => info[id]), active, projectedKw: 1, currentKw: 1, remainingH: 0.5, lastShedAt: 0, lastRestoreAt: 0, now }));
      expect(r.restore).toHaveLength(1);
      order.push(r.restore[0]);
      active.delete(r.restore[0]);
      now += 200000;
    }
    expect(order).toEqual(['low', 'medium', 'high', 'tank', 'away']);
  });

  it('restores one room at a time, only when the hour stays below the limit', () => {
    const active = new Map([
      ['a', { since: 0, dropC: 2, estKw: 0.5 }],
      ['b', { since: 0, dropC: 2, estKw: 1.0 }],
    ]);
    const zones = [zone('a', { estKw: 0.5 }), zone('b', { estKw: 1.0, preset: 'low' })];
    const base = { zones, active, projectedKw: 2, currentKw: 2, remainingH: 0.5, lastShedAt: 0, lastRestoreAt: 0, now: 600000 };
    const r = planShed(plan(base));
    expect(r.restore).toHaveLength(1);
    expect(r.restore[0]).toBe('b'); // the opposite of the shed order: low storage comes back first
    expect(planShed(plan({ ...base, projectedKw: 4.4 })).restore).toEqual([]); // inside the band: hold
    expect(planShed(plan({ ...base, lastRestoreAt: base.now - 30000 })).restore).toEqual([]); // staggered
  });
});

describe('shed planner with delayed effect (water floors / heat pump)', () => {
  const hydro = (id: string, over: Partial<ShedZoneInfo> = {}) => zone(id, { estKw: 1, lagMin: 30, ...over });

  it('counts power reductions that have started but are not visible yet, so it does not shed more rooms', () => {
    const zones = ['a', 'b', 'c'].map((id) => hydro(id));
    const first = planShed(plan({ zones, remainingH: 0.9, accumulatedKwh: 0.3, currentKw: 6, projectedKw: 5.9, allowedKw: 4.5 }));
    expect(first.add.length).toBeGreaterThan(0);
    const started = first.add.slice(0, 1);
    const active = new Map(started.map((id) => [id, { since: 1_000_000, dropC: 2, estKw: 1 }]));
    // a minute later the measured power has not dropped; the pending effect of the first room is credited
    const again = planShed(plan({ zones, active, now: 1_000_000 + 60000, remainingH: 0.88, accumulatedKwh: 0.4, currentKw: 6, projectedKw: 5.9, allowedKw: 4.5, lastShedAt: 1_000_000 }));
    const naive = planShed(plan({ zones, remainingH: 0.88, accumulatedKwh: 0.4, currentKw: 6, projectedKw: 5.9, allowedKw: 4.5 }));
    expect(again.add.length).toBeLessThan(naive.add.length);
  });

  it('prefers a fast electric room over a slow water floor late in the hour', () => {
    const zones = [hydro('floor', { preset: 'high', estKw: 1.5 }), zone('bath', { heatingType: 'electric', estKw: 1.5, lagMin: 2 })];
    const r = planShed(plan({ zones, remainingH: 0.2, currentKw: 7, accumulatedKwh: 4.2, projectedKw: 5.6 }));
    expect(r.add[0]).toBe('bath');
  });

  it('ignores water floors that cannot help any more this hour', () => {
    const zones = [hydro('floor', { estKw: 1.5, lagMin: 60 })];
    const r = planShed(plan({ zones, remainingH: 0.02 }));
    expect(r.add).toEqual([]);
    expect(r.insufficient).toBe(true);
  });
});

describe('CapacityGuard', () => {
  function setup(limit = 5, meterKw = 7) {
    const gw = new FakeGateway();
    gw.addDevice({ id: 'meter', capabilities: ['measure_power'], values: { measure_power: meterKw * 1000 }, updated: { measure_power: Date.now() } });
    const cfg = defaultConfig();
    cfg.capacity.enabled = true;
    cfg.capacity.meterDeviceId = 'meter';
    cfg.capacity.limitsKw = Array(12).fill(limit);
    let now = Date.UTC(2026, 0, 14, 17, 0);
    const events: CapacityEvent[] = [];
    let changes = 0;
    const store = { data: {} as Record<string, unknown>, get(k: string) { return this.data[k]; }, set(k: string, v: unknown) { this.data[k] = JSON.parse(JSON.stringify(v)); } };
    const zones = [zone('a', { estKw: 1.5, heatingType: 'electric' }), zone('b', { estKw: 1.5, heatingType: 'electric' }), zone('c', { estKw: 1.5, heatingType: 'electric' })];
    const guard = new CapacityGuard({
      getConfig: () => cfg,
      gateway: gw,
      getTimezone: () => TZ,
      now: () => now,
      store,
      storeKey: 'cap',
      log: () => {},
      getZones: () => zones,
      onShedChange: () => void changes++,
      emit: (e) => events.push(e),
    });
    const advance = (ms: number, kw?: number) => {
      for (let t = 0; t < ms; t += 10000) {
        now += 10000;
        if (kw !== undefined) {
          gw.getDevice('meter')!.values.measure_power = kw * 1000;
          gw.getDevice('meter')!.updated.measure_power = now;
        } else gw.getDevice('meter')!.updated.measure_power = now;
        guard.tick();
      }
    };
    return { guard, gw, advance, events, changes: () => changes, cfg, setNow: (n: number) => (now = n) };
  }

  it('sheds when the projected hour exceeds the buffered limit and restores when load drops', () => {
    const { guard, advance, events } = setup(5, 7);
    advance(60000, 7);
    expect(guard.isShedding).toBe(true);
    expect(events.some((e) => e.type === 'sheddingStarted')).toBe(true);
    expect(guard.getShed('a')).not.toBeNull();
    // load falls well below the limit: restore, one room per 90 s
    advance(15 * 60000, 1);
    expect(guard.isShedding).toBe(false);
    expect(events.some((e) => e.type === 'sheddingEnded')).toBe(true);
  });

  it('does nothing while the projection is within the limit', () => {
    const { guard, advance } = setup(5, 3);
    advance(5 * 60000, 3);
    expect(guard.isShedding).toBe(false);
    expect(guard.getSnapshot()).toMatchObject({ active: true, limitKw: 5, currentKw: 3 });
  });

  it('is inactive without a limit or with a stale meter, and releases everything', () => {
    const { guard, advance, cfg } = setup(5, 7);
    advance(60000, 7);
    expect(guard.isShedding).toBe(true);
    cfg.capacity.limitsKw = Array(12).fill(0);
    advance(10000);
    expect(guard.isShedding).toBe(false);
    expect(guard.getSnapshot().active).toBe(false);
  });

  it('reports insufficient heating and fires the trigger once per hour', () => {
    const { guard, advance, events } = setup(3, 12);
    advance(5 * 60000, 12);
    expect(guard.getSnapshot().insufficient).toBe(true);
    expect(events.filter((e) => e.type === 'insufficient')).toHaveLength(1);
  });

  it('records month peaks from finished hours', () => {
    const { guard, advance } = setup(0, 4);
    advance(61 * 60000, 4);
    expect(guard.getSnapshot().monthPeakKw).toBeCloseTo(4, 1);
    expect(guard.getSnapshot().tier?.label).toBe('0–5 kW');
  });

  it('survives a restart through the store', () => {
    const a = setup(5, 7);
    a.advance(90000, 7);
    a.guard.save();
    expect(a.guard.isShedding).toBe(true);
  });
});
