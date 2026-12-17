import { FIT_DAYS, fitModel, MIN_SPAN_DAYS, Row } from './analyze';
import { Samples } from './samples';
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
  /** there was a month of data, but the model did not beat the preset on the last week, or ran into the limits */
  checkFailed?: boolean;
  /** the room's full heating power from its meter (W); the learning counts the share of it as how much the room heated */
  fullPowerW?: number | null;
  updatedAt: number;
}

/**
 * One hour of older history: [hour since epoch, room temp ×10, wanted ×2, outdoor ×10 or null, share of the hour with heat on
 * (0-100) or null, sunlight W/m² or null, number of samples]. Small enough to keep for 4 months.
 */
export type HourRow = [number, number, number, number | null, number | null, number | null, number];

/** Which model a room's preheats were measured against: the starting values of its kind, or its own learned model. */
export type PreheatBasis = 'preset' | 'learned';

/** How long a room's preheats really took against what the model said. */
export interface PreheatRecord {
  /** real hours / model hours, a running (geometric) average; 1 = the model is right */
  factor: number;
  /** preheats it is based on */
  runs: number;
  basis: PreheatBasis;
  updatedAt: number;
  /** 2 = measured since a preheat that got there early is counted too (see PREHEAT_RECORD_VERSION) */
  v?: number;
}

/**
 * Before version 2 only the preheats that were late or got there in their last hour were counted (one that was warm earlier was
 * let go before it was measured), so a correction above 1 could only grow. Such a correction is forgotten once and learned again.
 */
const PREHEAT_RECORD_VERSION = 2;

interface ZoneData {
  /** 10-minute samples (5-minute ones from before 2.4.0) of the days kept; the model is fitted on the last 30 (a sliding month) */
  rows: Samples;
  /** hourly summaries of everything older, up to 4 months back */
  hourly?: HourRow[];
  learned?: LearnedInfo;
  preheat?: PreheatRecord;
  /** when the room's valve was last exercised (ms; see engine/valveExercise.ts) */
  exercisedAt?: number;
}

/** Sunlight on a room's windows at a time (kW/m²), from the kept sun history; null when it is not known. */
export type SunHistory = (tMs: number) => number | null;

/** The correction never goes beyond these: a room is not three times slower or faster than its own model. */
export const PREHEAT_FACTOR_MIN = 0.5;
export const PREHEAT_FACTOR_MAX = 2.5;
/** How much one preheat moves the factor (the first one counts half). */
const PREHEAT_WEIGHT = 0.35;

/**
 * Samples are kept this many days (the owner chooses, see config.learningDays); older ones are squeezed into hourly summaries.
 * The model uses the last 30 days (FIT_DAYS), so fewer are never kept; the rest is there to look back at what a room did, for
 * example when a valve has stuck.
 */
export const RETENTION_DAYS_DEFAULT = 60;
export const RETENTION_DAYS_MIN = 30;
export const RETENTION_DAYS_MAX = 90;
/** 90 days of 10-minute samples are 12960 rows: never more than that per room, also with older 5-minute samples among them */
const MAX_ROWS = 13500;
/** Days of data the learning needs before its model replaces the thermal storage choice (see analyze.ts). */
export const LEARN_DAYS_NEEDED = MIN_SPAN_DAYS;
/** The hourly summaries are kept this long (a rolling window of four months). */
export const ARCHIVE_DAYS = 120;
/**
 * A sample every 10 minutes. Tested on the owner's house against 5 minutes: the share of each half-hour with the heat on and the
 * 3-hour warming the valve check uses came out the same, and 10 minutes holds twice the days in the same memory.
 */
export const SAMPLE_EVERY_MS = 10 * 60000;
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
  /** the room's heating power in W, averaged since the last sample; null when the room has no meter */
  powerW?: number | null;
}

/** Logs 10-minute samples per room and fits heat-up and cooling behaviour. */
export class LearningService {
  private zones: Record<string, ZoneData> = {};
  private lastSample = new Map<string, number>();
  private lastAnalyzed = 0;
  private lastSaved = 0;
  private dirty = false;
  private retentionDays = RETENTION_DAYS_DEFAULT;

  constructor(private readonly storage: BlobStorage, private readonly now: () => number = Date.now, private readonly log: (m: string) => void = () => {}) {
    try {
      const raw = storage.read();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.zones && typeof parsed.zones === 'object') {
          for (const [id, z] of Object.entries<any>(parsed.zones)) {
            if (!z || typeof z !== 'object') continue;
            const { samples, ...rest } = z;
            this.zones[id] = { ...rest, rows: (samples && Samples.fromSaved(samples)) ?? Samples.from(z.rows) };
          }
        }
        for (const z of Object.values(this.zones)) {
          const p = z?.preheat;
          if (p && (p.v ?? 1) < PREHEAT_RECORD_VERSION && p.factor > 1) {
            log(`[learning] a preheat correction of ${p.factor} from ${p.runs} preheats measured the old way is forgotten`);
            delete z.preheat;
            this.dirty = true;
          }
        }
      }
    } catch (err) {
      log(`[learning] could not read saved data: ${(err as Error).message}`);
    }
  }

  /** How many days of samples are kept (30–90); fewer days move the older samples to the hourly summaries at the next sample. */
  setRetentionDays(days: number): void {
    if (Number.isFinite(days)) this.retentionDays = Math.min(RETENTION_DAYS_MAX, Math.max(RETENTION_DAYS_MIN, Math.round(days)));
  }

  /** Adds a sample if 10 minutes have passed since the last one for this room; true when the time for a sample had come. */
  sample(zoneId: string, input: SampleInput): boolean {
    const now = this.now();
    if (now - (this.lastSample.get(zoneId) ?? 0) < SAMPLE_EVERY_MS - 5000) return false;
    this.lastSample.set(zoneId, now);
    if (input.roomTemp === null) return true;
    const z = (this.zones[zoneId] ??= { rows: new Samples() });
    z.rows.push([Math.floor(now / 60000), Math.round(input.roomTemp * 10), Math.round(input.target * 2), input.outdoor === null ? null : Math.round(input.outdoor * 10), input.excluded ? 2 : input.heating === null ? 3 : input.heating ? 1 : 0, input.sun == null ? null : Math.round(input.sun), input.powerW == null ? null : Math.round(input.powerW)]);
    // the cut falls on a whole hour, so samples move to the hourly summaries a full hour at a time
    const cutoff = Math.floor((now - this.retentionDays * 86400000) / 3600000) * 60;
    const drop = Math.max(z.rows.countBefore(cutoff), z.rows.length - MAX_ROWS);
    if (drop > 0) this.archive(z, z.rows.dropFirst(drop), now);
    this.dirty = true;
    return true;
  }

  /** Squeezes samples that are leaving the kept days into hourly summaries and drops summaries older than 4 months. */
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

  /** Hourly history of a room for as far back as it is kept (four months): the summaries plus the newest samples by the hour. */
  history(zoneId: string, days = ARCHIVE_DAYS): Array<{ t: number; temp: number; target: number; outdoor: number | null; heatShare: number | null; sun: number | null }> {
    const z = this.zones[zoneId];
    if (!z) return [];
    const from = Math.floor((this.now() - days * 86400000) / 3600000);
    const out = (z.hourly ?? []).filter((h) => h[0] >= from).map((h) => ({ t: h[0] * 3600000, temp: h[1] / 10, target: h[2] / 2, outdoor: h[3] === null ? null : h[3] / 10, heatShare: h[4], sun: h[5] }));
    const lastOld = out.length ? out[out.length - 1].t : -1;
    const byHour = new Map<number, Row[]>();
    for (let i = z.rows.countBefore(Math.floor(Math.max(0, lastOld) / 60000)); i < z.rows.length; i++) {
      const h = Math.floor(z.rows.minute(i) / 60);
      if (h * 3600000 > lastOld) (byHour.get(h) ?? byHour.set(h, []).get(h)!).push(z.rows.row(i));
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

  /**
   * Re-fits all rooms (called regularly; cheap enough to run on the main loop). `sunFor` gives a room's sunlight from the kept
   * sun history: the fit then uses those values instead of the ones forecast when each sample was taken, because the history
   * has been corrected by later forecasts (the past day of each new forecast is closer to what really happened).
   */
  analyzeIfDue(zoneConfigs: ZoneConfig[], force = false, sunFor?: (zone: ZoneConfig) => SunHistory | null): void {
    const now = this.now();
    if (!force && now - this.lastAnalyzed < ANALYZE_EVERY_MS) return;
    this.lastAnalyzed = now;
    this.pruneGone(zoneConfigs, now);
    for (const cfg of zoneConfigs) {
      const z = this.zones[cfg.id];
      if (!z || z.rows.length < 20) continue; // a few hours of samples first
      const sun = sunFor?.(cfg) ?? null;
      // the kept sun history is read as the fit goes, not copied into a second month of samples
      const fit = fitModel(z.rows, seedModel(cfg.heatingType), Math.floor(now / 60000), sun ? (minute) => sun(minute * 60000) : undefined);
      // The window slides: in a season without heating the last month may no longer hold enough of both kinds. A model that was
      // good keeps being used until a new month that qualifies replaces it (the room does not forget its winter in summer).
      if (!fit.usable && z.learned?.usable) continue;
      z.learned = { k: fit.usable ? fit.k : null, H: fit.usable ? fit.H : null, S: fit.usable ? fit.S : null, sunSamples: fit.sunSamples, heatUpHours: fit.usable ? fit.heatUpHours : null, coastHours: fit.usable ? fit.coastHours : null, idleSamples: fit.idleSamples, heatSamples: fit.heatSamples, usable: fit.usable, checkFailed: fit.enough && !fit.usable, fullPowerW: fit.fullPowerW, updatedAt: now };
      this.dirty = true;
    }
  }

  /** How many days of samples a room has (first to last, within the month the model is fitted on), for showing how far it is from a model of its own. */
  spanDays(zoneId: string): number {
    const rows = this.zones[zoneId]?.rows;
    if (!rows || rows.length < 2) return 0;
    const from = rows.countBefore(Math.floor(this.now() / 60000) - FIT_DAYS * 1440);
    return rows.length - from > 1 ? (rows.minute(rows.length - 1) - rows.minute(from)) / 1440 : 0;
  }

  /**
   * Data of a room that is no longer in the settings goes after a month without new samples: not at once (a room that
   * is removed by mistake, or a thermostat that is missing for a moment, keeps its four months of learning), but never forever.
   */
  private pruneGone(zoneConfigs: ZoneConfig[], now: number): void {
    const keep = new Set(zoneConfigs.map((z) => z.id));
    for (const [id, z] of Object.entries(this.zones)) {
      if (keep.has(id)) continue;
      const lastRow = z.rows.length ? z.rows.minute(z.rows.length - 1) * 60000 : null;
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
    const rows = this.zones[zoneId]?.rows;
    if (!rows) return [];
    const recent: Row[] = [];
    for (let i = rows.countBefore(cutoff); i < rows.length; i++) recent.push(rows.row(i));
    return recent
      .map((r) => ({ t: r[0] * 60000, temp: r[1] / 10, target: r[2] / 2, outdoor: r[3] === null ? null : r[3] / 10, heating: r[4] === 1 ? true : r[4] === 0 ? false : null, sun: typeof r[5] === 'number' ? r[5] : null }));
  }

  /**
   * When the room's heat was last on, from what is kept: the samples (the heating signal, or without one the room clearly below
   * what it should be), then the hourly summaries. With no heat at all in what is kept, the start of what is kept: the room has
   * been watched that long without its valve opening. null when nothing is kept yet.
   */
  lastHeatAt(zoneId: string): number | null {
    const z = this.zones[zoneId];
    if (!z) return null;
    const rows = z.rows;
    for (let i = rows.length - 1; i >= 0; i--) {
      const code = rows.code(i);
      if (code === 1 || (code === 3 && rows.wanted2(i) / 2 - rows.temp10(i) / 10 >= 0.3)) return rows.minute(i) * 60000;
    }
    const hourly = z.hourly ?? [];
    for (let i = hourly.length - 1; i >= 0; i--) if ((hourly[i][4] ?? 0) > 0) return (hourly[i][0] + 1) * 3600000;
    if (hourly.length) return hourly[0][0] * 3600000;
    return rows.length ? rows.minute(0) * 60000 : null;
  }

  /** When the room's valve was last exercised; null when never. */
  exercisedAt(zoneId: string): number | null {
    return this.zones[zoneId]?.exercisedAt ?? null;
  }

  markExercised(zoneId: string, at: number): void {
    const z = (this.zones[zoneId] ??= { rows: new Samples() });
    z.exercisedAt = at;
    this.dirty = true;
  }

  getLearned(zoneId: string): LearnedInfo | null {
    return this.zones[zoneId]?.learned ?? null;
  }

  /** What the room's preheats have taken against the model it uses now (1 until it has preheated with that model). */
  preheatFactor(zoneId: string, basis: PreheatBasis): number {
    const p = this.zones[zoneId]?.preheat;
    return p && p.basis === basis && Number.isFinite(p.factor) ? p.factor : 1;
  }

  preheatRecord(zoneId: string): PreheatRecord | null {
    return this.zones[zoneId]?.preheat ?? null;
  }

  /**
   * A preheat has ended: it took `ratio` times what the model said. The factor follows on a log scale (a room twice as slow
   * and one half as slow are the same step), the first preheat counts half, and a change of model starts it again.
   */
  recordPreheat(zoneId: string, basis: PreheatBasis, ratio: number): void {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    const z = (this.zones[zoneId] ??= { rows: new Samples() });
    const r = Math.min(3, Math.max(1 / 3, ratio));
    const before = z.preheat && z.preheat.basis === basis ? z.preheat : { factor: 1, runs: 0 };
    const w = before.runs === 0 ? 0.5 : PREHEAT_WEIGHT;
    const factor = Math.exp((1 - w) * Math.log(before.factor) + w * Math.log(r));
    z.preheat = { factor: Math.round(Math.min(PREHEAT_FACTOR_MAX, Math.max(PREHEAT_FACTOR_MIN, factor)) * 1000) / 1000, runs: before.runs + 1, basis, updatedAt: this.now(), v: PREHEAT_RECORD_VERSION };
    this.dirty = true;
  }

  forget(zoneId: string): void {
    delete this.zones[zoneId];
    this.lastSample.delete(zoneId);
    this.dirty = true;
  }

  /** The saved form, `{"zones":{id:{..., "samples": base64 columns}}}`, built a room at a time. */
  private serialize(): string {
    const parts: string[] = [];
    for (const [id, z] of Object.entries(this.zones)) {
      const { rows, ...rest } = z;
      const saved = rows.toSaved();
      // `rows: []` next to the columns: an older HeatSmart that does not know them starts its learning again instead of failing
      const body = saved ? JSON.stringify({ ...rest, rows: [], samples: saved }) : `${JSON.stringify(rest).slice(0, -1)}${Object.keys(rest).length ? ',' : ''}"rows":${rows.json()}}`;
      parts.push(`${JSON.stringify(id)}:${body}`);
    }
    return `{"zones":{${parts.join(',')}}}`;
  }

  saveIfDue(force = false): void {
    const now = this.now();
    if (!this.dirty || (!force && now - this.lastSaved < SAVE_EVERY_MS)) return;
    this.lastSaved = now;
    this.dirty = false;
    try {
      this.storage.write(this.serialize());
    } catch (err) {
      this.log(`[learning] save failed: ${(err as Error).message}`);
    }
  }
}
