import { DeviceGateway } from '../gateway/DeviceGateway';
import { Config } from '../types';
import { localParts } from '../time';
import { AccumulatorState, HourAccumulator } from './HourAccumulator';
import { dayKey, DailyPeaks, monthKeyOf, monthPeakKw, nextTier, pruneOld, recordHour, tierFor, tierLabel, topDays } from './peaks';
import { ActiveShed, planShed, ShedZoneInfo } from './shedPlanner';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export type CapacityEvent =
  | { type: 'sheddingStarted'; projectedKw: number; limitKw: number; rooms: number }
  | { type: 'sheddingEnded' }
  | { type: 'insufficient'; projectedKw: number; limitKw: number; shortfallKw: number }
  | { type: 'newMonthPeak'; peakKw: number };

export interface CapacitySnapshot {
  enabled: boolean;
  hasMeter: boolean;
  meterStale: boolean;
  /** limit set and meter fresh: the guard is actually controlling */
  active: boolean;
  limitKw: number;
  allowedKw: number;
  month: string;
  currentKw: number | null;
  projectedKw: number | null;
  hourSoFarKwh: number;
  remainingMin: number;
  monthPeakKw: number;
  /** month peak if the current hour ends as projected */
  monthPeakWithCurrentKw: number;
  topDays: Array<{ day: string; kw: number }>;
  tier: { label: string; priceNok: number } | null;
  nextTier: { label: string; priceNok: number; marginKw: number; extraNok: number } | null;
  sheddableKw: number;
  requiredCutKw: number;
  shedRooms: Array<{ id: string; name: string; since: number; estKw: number }>;
  insufficient: boolean;
}

export interface GuardDeps {
  getConfig: () => Config;
  gateway: DeviceGateway;
  getTimezone: () => string;
  now: () => number;
  store: Store;
  storeKey: string;
  log: (msg: string) => void;
  getZones: () => ShedZoneInfo[];
  onShedChange: () => void;
  emit: (e: CapacityEvent) => void;
}

const METER_STALE_MS = 5 * 60000;
const SAVE_EVERY_MS = 60000;

/** Capacity-tariff guard: hourly accumulator, monthly peaks and shedding of room setpoints. */
export class CapacityGuard {
  private acc: HourAccumulator;
  private peaks: DailyPeaks = {};
  private active = new Map<string, ActiveShed>();
  /** rooms brought back lately: their power can take up to half an hour to show (a heat pump follows late) */
  private restoring = new Map<string, ActiveShed>();
  private cooldown = new Map<string, number>();
  private lastShedAt = 0;
  private lastRestoreAt = 0;
  private lastSavedAt = 0;
  private lastSavedJson = '';
  private insufficient = false;
  private insufficientHour = -1;
  private lastZones: ShedZoneInfo[] = [];
  private snapshot: CapacitySnapshot | null = null;
  private lastProjected: number | null = null;
  private history: Array<{ h: number; kw: number }> = [];

  constructor(private readonly d: GuardDeps) {
    const raw = d.store.get(d.storeKey) as any;
    this.acc = new HourAccumulator(raw?.acc as AccumulatorState | undefined);
    if (raw?.peaks && typeof raw.peaks === 'object') this.peaks = { ...raw.peaks };
    if (Array.isArray(raw?.active)) for (const [id, a] of raw.active) if (typeof id === 'string' && a) this.active.set(id, a);
    if (Array.isArray(raw?.history)) this.history = raw.history.filter((x: any) => Number.isFinite(x?.h) && Number.isFinite(x?.kw));
    if (Array.isArray(raw?.cooldown)) for (const [id, t] of raw.cooldown) this.cooldown.set(id, t);
    if (Array.isArray(raw?.restoring)) for (const [id, a] of raw.restoring) if (typeof id === 'string' && a) this.restoring.set(id, a);
  }

  getShed(zoneId: string): { dropC: number; projectedKw: number; limitKw: number } | null {
    const a = this.active.get(zoneId);
    if (!a) return null;
    return { dropC: a.dropC, projectedKw: this.lastProjected ?? 0, limitKw: this.snapshot?.limitKw ?? 0 };
  }

  /** Hourly means of the last 48 hours plus the running hour. */
  getHistory(): Array<{ hourStart: number; kw: number; partial: boolean }> {
    const now = this.d.now();
    const out = this.history.filter((x) => x.h * 3600000 > now - 48 * 3600000).map((x) => ({ hourStart: x.h * 3600000, kw: x.kw, partial: false }));
    const p = this.acc.projectedMeanKw(now);
    if (p !== null && this.acc.hourStartMs() > 0) out.push({ hourStart: this.acc.hourStartMs(), kw: Math.round(p * 100) / 100, partial: true });
    return out;
  }

  getSnapshot(): CapacitySnapshot {
    return this.snapshot ?? this.buildSnapshot(this.d.now(), false, false, 0, 0, 0, 0);
  }

  get isShedding(): boolean {
    return this.active.size > 0;
  }

  /** One control step (called every 15 s). */
  tick(): void {
    const now = this.d.now();
    const cfg = this.d.getConfig().capacity;
    const tz = this.d.getTimezone();
    const month = localParts(now, tz);
    const monthKey = `${month.year}-${String(month.month).padStart(2, '0')}`;
    const limit = cfg.limitsKw[month.month - 1] ?? 0;
    const zones = this.d.getZones();
    this.lastZones = zones;

    const dev = cfg.meterDeviceId ? this.d.gateway.getDevice(cfg.meterDeviceId) : undefined;
    const power = dev && typeof dev.values.measure_power === 'number' ? (dev.values.measure_power as number) : null;
    const updated = dev?.updated.measure_power;
    const meterFresh = !!dev && dev.available && power !== null && !(updated !== undefined && now - updated > METER_STALE_MS);
    const stale = !meterFresh;

    // keep the accumulator running even when control is off, so month data stays complete
    if (cfg.meterDeviceId && dev) {
      const beforePeak = monthPeakKw(this.peaks, monthKey, cfg.topDays);
      for (const h of this.acc.push(now, meterFresh ? power : null)) {
        if (h.coveredMs >= 15 * 60000) {
          recordHour(this.peaks, h.hour * 3600000, h.meanKw, tz);
          this.history.push({ h: h.hour, kw: Math.round(h.meanKw * 100) / 100 });
          this.history = this.history.filter((x) => x.h > h.hour - 72);
        }
      }
      pruneOld(this.peaks, monthKey);
      const afterPeak = monthPeakKw(this.peaks, monthKey, cfg.topDays);
      if (afterPeak > beforePeak + 0.05 && beforePeak > 0) this.d.emit({ type: 'newMonthPeak', peakKw: Math.round(afterPeak * 100) / 100 });
    }

    const controlling = cfg.enabled && !!dev && !stale && limit > 0;
    const projected = this.acc.projectedMeanKw(now);
    this.lastProjected = projected;
    const allowed = limit * (1 - cfg.bufferPct / 100);
    let requiredCut = 0;
    let sheddable = 0;
    let changed = false;
    const wasShedding = this.active.size > 0;

    if (!controlling || projected === null) {
      if (this.active.size) {
        this.active.clear();
        changed = true;
      }
      this.restoring.clear();
      this.insufficient = false;
    } else {
      const plan = planShed({
        now,
        currentKw: this.acc.currentKw() ?? 0,
        accumulatedKwh: this.acc.energySoFarKwh(),
        remainingH: this.acc.remainingHours(now),
        projectedKw: projected,
        allowedKw: allowed,
        restoreKw: limit * 0.75,
        zones,
        active: this.active,
        restoring: this.restoring,
        cooldownUntil: this.cooldown,
        lastShedAt: this.lastShedAt,
        lastRestoreAt: this.lastRestoreAt,
      });
      requiredCut = plan.requiredCutKw;
      sheddable = plan.sheddableKw;
      for (const r of plan.release) {
        this.active.delete(r.id);
        this.cooldown.set(r.id, now + r.cooldownMin * 60000);
        changed = true;
      }
      for (const id of plan.add) {
        const z = zones.find((x) => x.id === id);
        if (!z) continue;
        this.active.set(id, { since: now, dropC: z.shed.maxDropC, estKw: z.estKw, startTemp: z.roomTemp });
        this.lastShedAt = now;
        changed = true;
      }
      for (const id of plan.restore) {
        const a = this.active.get(id);
        if (a) this.restoring.set(id, { since: now, dropC: a.dropC, estKw: a.estKw });
        this.active.delete(id);
        this.cooldown.set(id, now + 15 * 60000);
        this.lastRestoreAt = now;
        changed = true;
      }
      this.insufficient = plan.insufficient && projected > allowed;
      const hour = Math.floor(now / 3600000);
      if (this.insufficient && this.insufficientHour !== hour) {
        this.insufficientHour = hour;
        this.d.emit({ type: 'insufficient', projectedKw: round(projected), limitKw: limit, shortfallKw: round(Math.max(0, plan.requiredCutKw - plan.sheddableKw)) });
      }
    }

    if (!wasShedding && this.active.size > 0) this.d.emit({ type: 'sheddingStarted', projectedKw: round(projected ?? 0), limitKw: limit, rooms: this.active.size });
    if (wasShedding && this.active.size === 0) this.d.emit({ type: 'sheddingEnded' });
    for (const [id, t] of this.cooldown) if (t <= now) this.cooldown.delete(id);
    // the delay setting goes up to 3 hours: by then the power of a restored room shows on the meter (the planner itself stops
    // counting a room once its own delay has passed)
    for (const [id, a] of this.restoring) if (now - a.since > 3 * 3600000 || this.active.has(id)) this.restoring.delete(id);

    this.snapshot = this.buildSnapshot(now, !!dev && !!cfg.meterDeviceId, stale, limit, allowed, requiredCut, sheddable, controlling);
    if (changed) this.d.onShedChange();
    if (now - this.lastSavedAt >= SAVE_EVERY_MS) this.save(now);
  }

  save(now = this.d.now()): void {
    this.lastSavedAt = now;
    const state = {
      acc: this.acc.state(),
      peaks: this.peaks,
      history: this.history,
      active: [...this.active.entries()],
      cooldown: [...this.cooldown.entries()],
      restoring: [...this.restoring.entries()],
    };
    // without a meter nothing changes: do not wear the flash with the same data every minute
    const json = JSON.stringify(state);
    if (json === this.lastSavedJson) return;
    this.lastSavedJson = json;
    this.d.store.set(this.d.storeKey, state);
  }

  private buildSnapshot(now: number, hasMeter: boolean, stale: boolean, limit: number, allowed: number, requiredCut: number, sheddable: number, controlling = false): CapacitySnapshot {
    const cfg = this.d.getConfig().capacity;
    const tz = this.d.getTimezone();
    const p = localParts(now, tz);
    const month = `${p.year}-${String(p.month).padStart(2, '0')}`;
    const projected = this.acc.projectedMeanKw(now);
    const peak = monthPeakKw(this.peaks, month, cfg.topDays);
    let withCurrent = peak;
    if (projected !== null && this.acc.hourStartMs() > 0) {
      const copy = { ...this.peaks };
      const key = dayKey(this.acc.hourStartMs(), tz);
      if (monthKeyOf(key) === month) copy[key] = Math.max(copy[key] ?? 0, projected);
      withCurrent = monthPeakKw(copy, month, cfg.topDays);
    }
    const tier = tierFor(withCurrent, cfg.tiers);
    const next = nextTier(withCurrent, cfg.tiers);
    return {
      enabled: cfg.enabled,
      hasMeter,
      meterStale: hasMeter && stale && cfg.enabled,
      active: controlling,
      limitKw: limit,
      allowedKw: round(allowed),
      month,
      currentKw: this.acc.currentKw() === null ? null : round(this.acc.currentKw() as number),
      projectedKw: projected === null ? null : round(projected),
      hourSoFarKwh: round(this.acc.energySoFarKwh()),
      remainingMin: Math.round(this.acc.remainingHours(now) * 60),
      monthPeakKw: round(peak),
      monthPeakWithCurrentKw: round(withCurrent),
      topDays: topDays(this.peaks, month, cfg.topDays).map((x) => ({ day: x.day, kw: round(x.kw) })),
      tier: tier ? { label: tierLabel(tier), priceNok: tier.priceNok } : null,
      nextTier: next && tier ? { label: tierLabel(next), priceNok: next.priceNok, marginKw: round(next.fromKw - withCurrent), extraNok: Math.round((next.priceNok - tier.priceNok) * 100) / 100 } : null,
      sheddableKw: round(sheddable),
      requiredCutKw: round(requiredCut),
      shedRooms: [...this.active.entries()].map(([id, a]) => ({ id, name: this.lastZones.find((z) => z.id === id)?.name ?? id, since: a.since, estKw: round(a.estKw) })),
      insufficient: this.insufficient,
    };
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
