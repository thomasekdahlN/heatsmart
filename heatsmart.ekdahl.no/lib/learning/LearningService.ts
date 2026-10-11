import { fitModel, MIN_SPAN_DAYS, Row } from './analyze';
import { seedModel, LearnedThermal } from '../engine/thermal';
import { ZoneConfig } from '../types';

export interface BlobStorage {
  read(): string | null;
  write(data: string): void;
}

export interface LearnedInfo extends LearnedThermal {
  heatUpHours: number | null;
  coastHours: number | null;
  idleSamples: number;
  heatSamples: number;
  /** sunny 30-minute windows behind the sun term */
  sunSamples: number;
  /** enough data for the model to replace the preset */
  usable: boolean;
  updatedAt: number;
}

/**
 * One hour of older history: [hour since epoch, room temp ×10, wanted ×2, outdoor ×10 or null, share of the hour with heat on
 * (0-100) or null, sunlight W/m² or null, number of samples]. Small enough to keep for 4 months.
 */
export type HourRow = [number, number, number, number | null, number | null, number | null, number];

interface ZoneData {
  /** 5-minute samples of the last 30 days (a sliding month): what the model is fitted on */
  rows: Row[];
  /** hourly summaries of everything older, up to 4 months back */
  hourly?: HourRow[];
  learned?: LearnedInfo;
}

/** Samples every 5 minutes are kept this long (a sliding month); older ones are squeezed into hourly summaries. */
const RETENTION_MS = 30 * 86400000;
/** 30 days of 5-minute samples are 8640 rows */
const MAX_ROWS = 9000;
/** Days of data the learning needs before its model replaces the thermal storage choice (see analyze.ts). */
export const LEARN_DAYS_NEEDED = MIN_SPAN_DAYS;
/** The hourly summaries are kept this long (a rolling window of four months). */
export const ARCHIVE_DAYS = 120;
const SAMPLE_EVERY_MS = 5 * 60000;
/** A room that has left the settings loses its learned data after this long without samples. */
const GONE_AFTER_MS = 30 * 86400000;
const ANALYZE_EVERY_MS = 3600000; // refit every hour: the model keeps following the room and the seasons
// a month of samples is a bigger file: written every hour (and when the app stops), not every half hour
const SAVE_EVERY_MS = 60 * 60000;

export interface SampleInput {
  roomTemp: number | null;
  target: number;
  outdoor: number | null;
  /** true heating, false not heating, null no signal (then the wanted temperature decides) */
  heating: boolean | null;
  /** do not learn from this sample (window open etc.) */
  excluded?: boolean;
  /** sunlight on this room's windows, W/m²; null when the room has no direction or there is no forecast */
  sun?: number | null;
}

/** Logs 5-minute samples per room and fits heat-up and cooling behaviour. */
export class LearningService {
  private zones: Record<string, ZoneData> = {};
  private lastSample = new Map<string, number>();
  private lastAnalyzed = 0;
  private lastSaved = 0;
  private dirty = false;

  constructor(private readonly storage: BlobStorage, private readonly now: () => number = Date.now, private readonly log: (m: string) => void = () => {}) {
    try {
      const raw = storage.read();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.zones === 'object') this.zones = parsed.zones;
      }
    } catch (err) {
      log(`[learning] could not read saved data: ${(err as Error).message}`);
    }
  }

  /** Adds a sample if 5 minutes have passed since the last one for this room. */
  sample(zoneId: string, input: SampleInput): void {
    const now = this.now();
    if (now - (this.lastSample.get(zoneId) ?? 0) < SAMPLE_EVERY_MS - 5000) return;
    this.lastSample.set(zoneId, now);
    if (input.roomTemp === null) return;
    const z = (this.zones[zoneId] ??= { rows: [] });
    z.rows.push([Math.floor(now / 60000), Math.round(input.roomTemp * 10), Math.round(input.target * 2), input.outdoor === null ? null : Math.round(input.outdoor * 10), input.excluded ? 2 : input.heating === null ? 3 : input.heating ? 1 : 0, input.sun == null ? null : Math.round(input.sun)]);
    // the cut falls on a whole hour, so samples move to the hourly summaries a full hour at a time
    const cutoff = Math.floor((now - RETENTION_MS) / 3600000) * 60;
    if (z.rows.length > MAX_ROWS || z.rows[0][0] < cutoff) {
      const keep = z.rows.filter((r) => r[0] >= cutoff).slice(-MAX_ROWS);
      this.archive(z, z.rows.slice(0, z.rows.length - keep.length), now);
      z.rows = keep;
    }
    this.dirty = true;
  }

  /** Squeezes samples that are leaving the 30-day window into hourly summaries and drops summaries older than 4 months. */
  private archive(z: ZoneData, old: Row[], now: number): void {
    const hourly = (z.hourly ??= []);
    const lastHour = hourly.length ? hourly[hourly.length - 1][0] : -1;
    let i = 0;
    while (i < old.length) {
      const hour = Math.floor(old[i][0] / 60);
      let j = i;
      while (j < old.length && Math.floor(old[j][0] / 60) === hour) j++;
      if (hour > lastHour) {
        const g = old.slice(i, j);
        const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
        const known = g.filter((r) => r[4] === 0 || r[4] === 1);
        const outdoor = mean(g.map((r) => r[3]).filter((v): v is number => v !== null));
        const sun = mean(g.map((r) => r[5]).filter((v): v is number => typeof v === 'number'));
        hourly.push([
          hour,
          Math.round(mean(g.map((r) => r[1])) as number),
          Math.round((mean(g.map((r) => r[2])) as number) * 10) / 10,
          outdoor === null ? null : Math.round(outdoor),
          known.length ? Math.round((100 * known.filter((r) => r[4] === 1).length) / known.length) : null,
          sun === null ? null : Math.round(sun),
          g.length,
        ]);
      }
      i = j;
    }
    const first = Math.floor((now - ARCHIVE_DAYS * 86400000) / 3600000);
    if (hourly.length && hourly[0][0] < first) z.hourly = hourly.filter((h) => h[0] >= first);
  }

  /** Hourly history of a room for as far back as it is kept (four months): the summaries plus the newest 5-minute samples by the hour. */
  history(zoneId: string, days = ARCHIVE_DAYS): Array<{ t: number; temp: number; target: number; outdoor: number | null; heatShare: number | null; sun: number | null }> {
    const z = this.zones[zoneId];
    if (!z) return [];
    const from = Math.floor((this.now() - days * 86400000) / 3600000);
    const out = (z.hourly ?? []).filter((h) => h[0] >= from).map((h) => ({ t: h[0] * 3600000, temp: h[1] / 10, target: h[2] / 2, outdoor: h[3] === null ? null : h[3] / 10, heatShare: h[4], sun: h[5] }));
    const lastOld = out.length ? out[out.length - 1].t : -1;
    const byHour = new Map<number, Row[]>();
    for (const r of z.rows) {
      const h = Math.floor(r[0] / 60);
      if (h * 3600000 > lastOld) (byHour.get(h) ?? byHour.set(h, []).get(h)!).push(r);
    }
    for (const [h, g] of [...byHour.entries()].sort((a, b) => a[0] - b[0])) {
      const m = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const known = g.filter((r) => r[4] === 0 || r[4] === 1);
      const outs = g.map((r) => r[3]).filter((v): v is number => v !== null);
      const suns = g.map((r) => r[5]).filter((v): v is number => typeof v === 'number');
      out.push({
        t: h * 3600000,
        temp: m(g.map((r) => r[1])) / 10,
        target: m(g.map((r) => r[2])) / 2,
        outdoor: outs.length ? m(outs) / 10 : null,
        heatShare: known.length ? Math.round((100 * known.filter((r) => r[4] === 1).length) / known.length) : null,
        sun: suns.length ? Math.round(m(suns)) : null,
      });
    }
    return out;
  }

  /** Re-fits all rooms (called regularly; cheap enough to run on the main loop). */
  analyzeIfDue(zoneConfigs: ZoneConfig[], force = false): void {
    const now = this.now();
    if (!force && now - this.lastAnalyzed < ANALYZE_EVERY_MS) return;
    this.lastAnalyzed = now;
    this.pruneGone(zoneConfigs, now);
    for (const cfg of zoneConfigs) {
      const z = this.zones[cfg.id];
      if (!z || z.rows.length < 40) continue;
      const fit = fitModel(z.rows, seedModel(cfg.preset, cfg.heatingType), Math.floor(now / 60000));
      // The window slides: in a season without heating the last month may no longer hold enough of both kinds. A model that was
      // good keeps being used until a new month that qualifies replaces it (the room does not forget its winter in summer).
      if (!fit.usable && z.learned?.usable) continue;
      z.learned = { k: fit.usable ? fit.k : null, H: fit.usable ? fit.H : null, S: fit.usable ? fit.S : null, sunSamples: fit.sunSamples, heatUpHours: fit.usable ? fit.heatUpHours : null, coastHours: fit.usable ? fit.coastHours : null, idleSamples: fit.idleSamples, heatSamples: fit.heatSamples, usable: fit.usable, updatedAt: now };
      this.dirty = true;
    }
  }

  /** How many days of samples a room has (first to last), for showing how far it is from a model of its own. */
  spanDays(zoneId: string): number {
    const rows = this.zones[zoneId]?.rows ?? [];
    return rows.length > 1 ? (rows[rows.length - 1][0] - rows[0][0]) / 1440 : 0;
  }

  /**
   * Data of a room that is no longer in the settings goes after a month without new samples: not at once (a room that
   * is removed by mistake, or a thermostat that is missing for a moment, keeps its four months of learning), but never forever.
   */
  private pruneGone(zoneConfigs: ZoneConfig[], now: number): void {
    const keep = new Set(zoneConfigs.map((z) => z.id));
    for (const [id, z] of Object.entries(this.zones)) {
      if (keep.has(id)) continue;
      const lastRow = z.rows.length ? z.rows[z.rows.length - 1][0] * 60000 : null;
      const lastHour = z.hourly?.length ? (z.hourly[z.hourly.length - 1][0] + 1) * 3600000 : null;
      const last = Math.max(lastRow ?? 0, lastHour ?? 0);
      if (now - last > GONE_AFTER_MS) {
        delete this.zones[id];
        this.lastSample.delete(id);
        this.dirty = true;
      }
    }
  }

  /** Samples of the last `hours` hours for charts. */
  recent(zoneId: string, hours = 24): Array<{ t: number; temp: number; target: number; outdoor: number | null; heating: boolean | null; sun: number | null }> {
    const cutoff = Math.floor((this.now() - hours * 3600000) / 60000);
    return (this.zones[zoneId]?.rows ?? [])
      .filter((r) => r[0] >= cutoff)
      .map((r) => ({ t: r[0] * 60000, temp: r[1] / 10, target: r[2] / 2, outdoor: r[3] === null ? null : r[3] / 10, heating: r[4] === 1 ? true : r[4] === 0 ? false : null, sun: typeof r[5] === 'number' ? r[5] : null }));
  }

  getLearned(zoneId: string): LearnedInfo | null {
    return this.zones[zoneId]?.learned ?? null;
  }

  forget(zoneId: string): void {
    delete this.zones[zoneId];
    this.lastSample.delete(zoneId);
    this.dirty = true;
  }

  saveIfDue(force = false): void {
    const now = this.now();
    if (!this.dirty || (!force && now - this.lastSaved < SAVE_EVERY_MS)) return;
    this.lastSaved = now;
    this.dirty = false;
    try {
      this.storage.write(JSON.stringify({ zones: this.zones }));
    } catch (err) {
      this.log(`[learning] save failed: ${(err as Error).message}`);
    }
  }
}
