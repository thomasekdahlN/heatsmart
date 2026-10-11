import { JsonFetcher, USER_AGENT } from '../climate/met';
import { localParts } from '../time';
import { PriceConfig, PriceLevel } from '../types';

export interface PriceSlot {
  start: number;
  end: number;
  /** NOK per kWh excluding VAT */
  nok: number;
}

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

const RETRY_MS = 30 * 60000;

/** Parses hvakosterstrommen.no JSON (field names are matched case-insensitively). */
export function parsePriceSlots(json: unknown): PriceSlot[] {
  if (!Array.isArray(json)) return [];
  const out: PriceSlot[] = [];
  for (const e of json) {
    if (!e || typeof e !== 'object') continue;
    const keys = Object.keys(e);
    const nokKey = keys.find((k) => /^nok.*kwh$/i.test(k));
    const startKey = keys.find((k) => /^time_start$/i.test(k));
    const endKey = keys.find((k) => /^time_end$/i.test(k));
    if (!nokKey || !startKey || !endKey) continue;
    const nok = Number((e as any)[nokKey]);
    const start = Date.parse((e as any)[startKey]);
    const end = Date.parse((e as any)[endKey]);
    if (Number.isFinite(nok) && Number.isFinite(start) && Number.isFinite(end) && end > start) out.push({ start, end, nok });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function priceUrl(year: number, month: number, day: number, zone: string): string {
  return `https://www.hvakosterstrommen.no/api/v1/prices/${year}/${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}_${zone}.json`;
}

/** Percentile (0-1) of a sorted array. */
function percentile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * Spot (day-ahead) or fixed price. Resolution may be 15 or 60 minutes; slots are time ranges.
 */
export class PriceService {
  private slots: PriceSlot[] = [];
  /** the price zone the stored slots are for (null = saved before this was kept: taken to be the current one) */
  private slotsZone: string | null = null;
  private tried = new Map<string, number>();

  constructor(
    private readonly deps: {
      getConfig: () => PriceConfig;
      getTimezone: () => string;
      fetchJson: JsonFetcher;
      store: Store;
      storeKey: string;
      log: (msg: string) => void;
      now?: () => number;
    },
  ) {
    const raw = deps.store.get(deps.storeKey) as any;
    if (raw && Array.isArray(raw.slots)) {
      this.slots = raw.slots.filter((s: any) => Number.isFinite(s?.start) && Number.isFinite(s?.end) && Number.isFinite(s?.nok));
      this.slotsZone = typeof raw.zone === 'string' ? raw.zone : null;
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Fetches today's (and, after 13:00, tomorrow's) prices when the type is spot. */
  async update(): Promise<void> {
    const cfg = this.deps.getConfig();
    if (cfg.type !== 'spot') return;
    const now = this.now();
    // another price zone has other prices: what was fetched for the old one must not stand in for today's
    if (this.slotsZone !== null && this.slotsZone !== cfg.zone) {
      this.slots = [];
      this.slotsZone = null;
      this.tried.clear();
      this.deps.store.set(this.deps.storeKey, { slots: [], zone: cfg.zone });
    }
    const tz = this.deps.getTimezone();
    const p = localParts(now, tz);
    const days = [{ y: p.year, m: p.month, d: p.day, offset: 0 }];
    if (p.hour >= 13) {
      const t = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
      days.push({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), offset: 1 });
    }
    let changed = false;
    for (const day of days) {
      const key = `${cfg.zone}:${day.y}-${day.m}-${day.d}`;
      const dayStart = Date.UTC(day.y, day.m - 1, day.d) - 14 * 3600000;
      const have = this.slots.some((s) => s.start >= dayStart && s.start < dayStart + 38 * 3600000 && this.sameLocalDay(s.start, day, tz));
      if (have) continue;
      if (now - (this.tried.get(key) ?? 0) < RETRY_MS) continue;
      this.tried.set(key, now);
      try {
        const json = await this.deps.fetchJson(priceUrl(day.y, day.m, day.d, cfg.zone), { 'User-Agent': USER_AGENT, Accept: 'application/json' });
        const parsed = parsePriceSlots(json);
        if (parsed.length) {
          this.slots = this.slots.filter((s) => !parsed.some((n) => n.start === s.start)).concat(parsed).sort((a, b) => a.start - b.start);
          this.slotsZone = cfg.zone;
          changed = true;
        }
      } catch (err) {
        if (day.offset === 0) this.deps.log(`[price] fetch failed for ${key}: ${(err as Error).message}`);
      }
    }
    if (changed) {
      const cutoff = now - 3 * 86400000;
      this.slots = this.slots.filter((s) => s.end > cutoff);
      this.deps.store.set(this.deps.storeKey, { slots: this.slots, zone: this.slotsZone });
    }
  }

  private sameLocalDay(ms: number, day: { y: number; m: number; d: number }, tz: string): boolean {
    const p = localParts(ms, tz);
    return p.year === day.y && p.month === day.m && p.day === day.d;
  }

  slotAt(ms: number): PriceSlot | undefined {
    return this.slots.find((s) => ms >= s.start && ms < s.end);
  }

  /** Total price per kWh including VAT and other charges; null if unknown (spot without data). */
  nokPerKwh(ms = this.now()): number | null {
    const cfg = this.deps.getConfig();
    if (cfg.type === 'fixed') return round(cfg.fixedNokPerKwh + cfg.otherChargesNok);
    const slot = this.slotAt(ms);
    if (!slot) return null;
    return round(slot.nok * (1 + cfg.vatPct / 100) + cfg.otherChargesNok);
  }

  /** cheap = lowest quarter of the next 24 h, expensive = highest quarter; null if the spread is not worth acting on. */
  level(ms = this.now()): PriceLevel | null {
    const cfg = this.deps.getConfig();
    if (cfg.type !== 'spot') return null;
    const current = this.slotAt(ms);
    if (!current) return null;
    const upcoming = this.slots.filter((s) => s.end > ms && s.start < ms + 24 * 3600000);
    if (upcoming.length < 8) return null;
    const sorted = upcoming.map((s) => s.nok).sort((a, b) => a - b);
    const p25 = percentile(sorted, 0.25);
    const p75 = percentile(sorted, 0.75);
    const spread = (p75 - p25) * (1 + cfg.vatPct / 100);
    if (spread < 0.1) return 'normal';
    if (current.nok <= p25) return 'cheap';
    if (current.nok >= p75) return 'expensive';
    return 'normal';
  }

  /** Price curve for charts: slots from `from` to `from + hours` with total price and level. */
  curve(from = this.now(), hours = 36): Array<{ start: number; end: number; nokPerKwh: number; level: PriceLevel | null }> {
    const cfg = this.deps.getConfig();
    if (cfg.type !== 'spot') return [];
    const upcoming = this.slots.filter((s) => s.end > from && s.start < from + 24 * 3600000);
    const sorted = upcoming.map((s) => s.nok).sort((a, b) => a - b);
    const p25 = percentile(sorted, 0.25);
    const p75 = percentile(sorted, 0.75);
    const worthIt = upcoming.length >= 8 && (p75 - p25) * (1 + cfg.vatPct / 100) >= 0.1;
    return this.slots
      .filter((s) => s.end > from - 3600000 && s.start < from + hours * 3600000)
      .map((s) => ({
        start: s.start,
        end: s.end,
        nokPerKwh: round(s.nok * (1 + cfg.vatPct / 100) + cfg.otherChargesNok),
        level: !worthIt ? ('normal' as const) : s.nok <= p25 ? ('cheap' as const) : s.nok >= p75 ? ('expensive' as const) : ('normal' as const),
      }));
  }

  hasData(): boolean {
    return this.slots.length > 0;
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
