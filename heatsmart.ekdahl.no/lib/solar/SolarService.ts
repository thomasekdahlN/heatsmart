import { JsonFetcher, USER_AGENT } from '../climate/met';
import { albedoFor, sunPosition, verticalIrradiance } from './sun';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** 'off' = no room has a direction, so nothing is fetched; 'ok'; 'down' = the service did not answer; 'noLocation'. */
export type SolarStatus = 'off' | 'ok' | 'down' | 'noLocation';

export interface SolarSnapshot {
  status: SolarStatus;
  /** when a forecast was last received, ms */
  lastSuccessAt: number | null;
  /** the earliest time a new call may be made, ms */
  nextAttemptAt: number | null;
  error: string | null;
}

const HOUR = 3600000;
/** The forecast service is called at most once every 6 hours (also across restarts), whether it answered or not. */
export const MIN_CALL_INTERVAL_MS = 6 * HOUR;
/** A forecast older than this no longer covers the present. */
const MAX_AGE_MS = 30 * HOUR;
/** The hourly sunlight is kept for four months, a rolling window (old hours with the values that were forecast then). */
export const HISTORY_DAYS = 120;
/** Two hours further apart than this are not joined by a straight line. */
const MAX_GAP_S = 3 * 3600;

interface Saved {
  lastAttemptAt: number;
  lastSuccessAt: number | null;
  error: string | null;
  /** [seconds since epoch, direct normal irradiance W/m², diffuse W/m², snow depth cm (missing in forecasts from before 2.0)] per hour */
  series: Entry[];
}

type Entry = [number, number, number] | [number, number, number, number];

/**
 * Hourly sunlight forecast (Open-Meteo, no key needed). It is only asked for when a room has a direction, at most every
 * 6 hours, and when it does not answer the app simply runs without it and says so.
 */
export class SolarService {
  private saved: Saved = { lastAttemptAt: 0, lastSuccessAt: null, error: null, series: [] };
  private status: SolarStatus = 'off';

  constructor(
    private readonly deps: {
      getLocation: () => { lat: number; lon: number } | null;
      fetchJson: JsonFetcher;
      store: Store;
      storeKey: string;
      now?: () => number;
      log: (msg: string) => void;
      /** called when the service goes down or comes back, so the app can tell the user */
      onStatusChange?: (status: SolarStatus, error: string | null) => void;
    },
  ) {
    const raw = deps.store.get(deps.storeKey) as Partial<Saved> | undefined;
    if (raw && Array.isArray(raw.series)) {
      this.saved = {
        lastAttemptAt: Number(raw.lastAttemptAt) || 0,
        lastSuccessAt: typeof raw.lastSuccessAt === 'number' ? raw.lastSuccessAt : null,
        error: typeof raw.error === 'string' ? raw.error : null,
        series: raw.series.filter((x) => Array.isArray(x) && (x.length === 3 || x.length === 4) && x.every(Number.isFinite)) as Saved['series'],
      };
      // a restart does not make the service look down: judge by what was saved
      if (this.coversNow()) this.status = 'ok';
      else if (this.saved.lastAttemptAt > 0 && this.saved.error) this.status = 'down';
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private coversNow(): boolean {
    const now = this.now();
    const s = this.saved.series;
    return s.length > 1 && this.saved.lastSuccessAt !== null && now - this.saved.lastSuccessAt < MAX_AGE_MS && s[0][0] * 1000 <= now && s[s.length - 1][0] * 1000 >= now;
  }

  private set(status: SolarStatus, error: string | null): void {
    const changed = status !== this.status;
    this.status = status;
    if (changed) this.deps.onStatusChange?.(status, error);
  }

  /** Call regularly. `needed`: at least one room has a direction. Fetches when it is time, never more often than every 6 hours. */
  async update(needed: boolean): Promise<void> {
    if (!needed) {
      this.set('off', null);
      return;
    }
    const loc = this.deps.getLocation();
    if (!loc) {
      this.set('noLocation', null);
      return;
    }
    const now = this.now();
    if (now - this.saved.lastAttemptAt >= MIN_CALL_INTERVAL_MS) await this.fetch(loc, now);
    else this.set(this.coversNow() ? 'ok' : 'down', this.saved.error);
  }

  private async fetch(loc: { lat: number; lon: number }, now: number): Promise<void> {
    this.saved.lastAttemptAt = now; // counted whether it answers or not
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat.toFixed(2)}&longitude=${loc.lon.toFixed(2)}&hourly=direct_normal_irradiance_instant,diffuse_radiation_instant,snow_depth&past_days=1&forecast_days=2&timeformat=unixtime&timezone=GMT`;
      const json = await this.deps.fetchJson(url, { 'User-Agent': USER_AGENT, Accept: 'application/json' });
      const t = json?.hourly?.time;
      const dni = json?.hourly?.direct_normal_irradiance_instant;
      const dhi = json?.hourly?.diffuse_radiation_instant;
      // snow on the ground (m) makes the ground reflect much more light onto the windows; without it the ground is bare
      const snow = Array.isArray(json?.hourly?.snow_depth) ? (json.hourly.snow_depth as unknown[]) : null;
      if (!Array.isArray(t) || !Array.isArray(dni) || !Array.isArray(dhi) || t.length < 6) throw new Error('unexpected answer');
      const series: Saved['series'] = [];
      for (let i = 0; i < t.length; i++) {
        if (!Number.isFinite(t[i]) || !Number.isFinite(dni[i]) || !Number.isFinite(dhi[i])) continue;
        const cm = snow && typeof snow[i] === 'number' && Number.isFinite(snow[i]) ? Math.round((snow[i] as number) * 100) : null;
        series.push(cm === null ? [t[i], Math.round(dni[i]), Math.round(dhi[i])] : [t[i], Math.round(dni[i]), Math.round(dhi[i]), cm]);
      }
      if (series.length < 6) throw new Error('unexpected answer');
      this.saved = { lastAttemptAt: now, lastSuccessAt: now, error: null, series: this.merge(series, now) };
      this.persist();
      this.set('ok', null);
    } catch (err) {
      const msg = (err as Error).message;
      this.saved.error = msg;
      this.deps.log(`[solar] forecast not available: ${msg}`);
      this.persist();
      this.set(this.coversNow() ? 'ok' : 'down', msg);
    }
  }

  /** New hours replace old ones with the same time; hours older than four months go. */
  private merge(fresh: Saved['series'], now: number): Saved['series'] {
    const byTime = new Map<number, Entry>();
    for (const e of this.saved.series) byTime.set(e[0], e);
    for (const e of fresh) byTime.set(e[0], e);
    const from = now / 1000 - HISTORY_DAYS * 86400;
    return [...byTime.values()].filter((e) => e[0] >= from).sort((a, b) => a[0] - b[0]);
  }

  /** Index of the last entry at or before `sec` (binary search; the history is a few thousand hours). */
  private indexAt(sec: number): number {
    const s = this.saved.series;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid][0] <= sec) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private persist(): void {
    this.deps.store.set(this.deps.storeKey, this.saved);
  }

  /** Sunlight on a window facing `facingDeg` at time `tMs`, in kW/m²; null when there is no forecast for that time. */
  verticalKw(tMs: number, facingDeg: number): number | null {
    if (this.saved.lastSuccessAt === null || this.now() - this.saved.lastSuccessAt > MAX_AGE_MS) return null;
    return this.historyKw(tMs, facingDeg);
  }

  /**
   * The same from the kept history (four months), however old the last forecast is: for learning, where an hour of the past
   * is best told by the newest forecast that covered it.
   */
  historyKw(tMs: number, facingDeg: number): number | null {
    const loc = this.deps.getLocation();
    const s = this.saved.series;
    if (!loc || s.length < 2) return null;
    const sec = tMs / 1000;
    if (sec < s[0][0] || sec > s[s.length - 1][0]) return null;
    const i = Math.min(this.indexAt(sec), s.length - 2);
    const a = s[i];
    const b = s[i + 1];
    if (b[0] - a[0] > MAX_GAP_S) return null; // a hole in the history
    const f = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (sec - a[0]) / (b[0] - a[0])));
    const dni = a[1] + (b[1] - a[1]) * f;
    const dhi = a[2] + (b[2] - a[2]) * f;
    const pos = sunPosition(tMs, loc.lat, loc.lon);
    const snowCm = (f < 0.5 ? a : b)[3] ?? null;
    return verticalIrradiance(dni, dhi, pos.elevation, pos.azimuth, facingDeg, albedoFor(snowCm)) / 1000;
  }

  /** Every hour kept (up to four months): [seconds since epoch, direct normal W/m², diffuse W/m²]. */
  hourly(): Array<[number, number, number]> {
    return this.saved.series.map((e) => [e[0], e[1], e[2]]);
  }

  snapshot(): SolarSnapshot {
    return {
      status: this.status,
      lastSuccessAt: this.saved.lastSuccessAt,
      nextAttemptAt: this.saved.lastAttemptAt > 0 ? this.saved.lastAttemptAt + MIN_CALL_INTERVAL_MS : null,
      error: this.saved.error,
    };
  }

  /** Is there a usable forecast right now? */
  get available(): boolean {
    return this.status === 'ok' && this.coversNow();
  }
}
