import { localParts } from './time';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export interface Bucket {
  kwh: number;
  nok: number;
}

export interface DayRecord {
  active: Bucket;
}

/** Design temperature difference used to turn a room's heat output into kW per °C. */
const DESIGN_DELTA_T = 40;

/**
 * Electricity saved (kWh, can be negative) by holding a room `baseline − target` °C lower for `dtHours`.
 * heat loss per °C ≈ nominal kW / 40; divided by the plant's COP to get electricity.
 */
export function savingsStep(args: { baseline: number; target: number; dtHours: number; nominalKw: number; cop: number; nokPerKwh: number | null }): { kwh: number; nok: number } {
  const delta = args.baseline - args.target;
  const kwh = (delta * (args.nominalKw / DESIGN_DELTA_T) * args.dtHours) / Math.max(1, args.cop);
  return { kwh, nok: args.nokPerKwh === null ? 0 : kwh * args.nokPerKwh };
}

export interface SavingsSummary {
  today: Bucket;
  last7: Bucket;
  month: Bucket;
  total: Bucket;
}

const zero = (): Bucket => ({ kwh: 0, nok: 0 });
const MAX_DAYS = 90;

/** Per-day ledger of estimated savings. */
export class SavingsLedger {
  private days: Record<string, DayRecord> = {};

  constructor(private readonly store: Store, private readonly key: string) {
    const raw = store.get(key) as any;
    if (raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object') this.days = raw.days;
  }

  add(now: number, tz: string, kwh: number, nok: number): void {
    const p = localParts(now, tz);
    const k = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    const rec = (this.days[k] ??= { active: zero() });
    const b = rec.active;
    b.kwh += kwh;
    b.nok += nok;
  }

  save(): void {
    const keys = Object.keys(this.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete this.days[k];
    this.store.set(this.key, { days: this.days });
  }

  summary(now: number, tz: string): SavingsSummary {
    const p = localParts(now, tz);
    const todayKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    const monthKey = todayKey.slice(0, 7);
    const sevenAgo = new Date(Date.UTC(p.year, p.month - 1, p.day - 6));
    const sevenKey = `${sevenAgo.getUTCFullYear()}-${String(sevenAgo.getUTCMonth() + 1).padStart(2, '0')}-${String(sevenAgo.getUTCDate()).padStart(2, '0')}`;
    const s: SavingsSummary = { today: zero(), last7: zero(), month: zero(), total: zero() };
    const add = (to: Bucket, from: Bucket) => {
      to.kwh += from.kwh;
      to.nok += from.nok;
    };
    for (const [k, rec] of Object.entries(this.days)) {
      add(s.total, rec.active);
      if (k === todayKey) add(s.today, rec.active);
      if (k.startsWith(monthKey)) add(s.month, rec.active);
      if (k >= sevenKey && k <= todayKey) add(s.last7, rec.active);
    }
    for (const b of [s.today, s.last7, s.month, s.total]) {
      b.kwh = Math.round(b.kwh * 10) / 10;
      b.nok = Math.round(b.nok);
    }
    return s;
  }
}
