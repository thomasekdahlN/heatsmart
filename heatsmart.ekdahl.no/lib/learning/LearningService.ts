import { fitModel, Row } from './analyze';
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
  /** enough data for the model to replace the preset */
  usable: boolean;
  updatedAt: number;
}

interface ZoneData {
  rows: Row[];
  learned?: LearnedInfo;
}

const RETENTION_MS = 14 * 86400000;
const MAX_ROWS = 4200;
const SAMPLE_EVERY_MS = 5 * 60000;
const ANALYZE_EVERY_MS = 3600000; // refit every hour: the model keeps following the room and the seasons
const SAVE_EVERY_MS = 30 * 60000;

export interface SampleInput {
  roomTemp: number | null;
  target: number;
  outdoor: number | null;
  /** true heating, false not heating, null no signal (then the wanted temperature decides) */
  heating: boolean | null;
  /** do not learn from this sample (window open etc.) */
  excluded?: boolean;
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
    z.rows.push([Math.floor(now / 60000), Math.round(input.roomTemp * 10), Math.round(input.target * 2), input.outdoor === null ? null : Math.round(input.outdoor * 10), input.excluded ? 2 : input.heating === null ? 3 : input.heating ? 1 : 0]);
    const cutoff = Math.floor((now - RETENTION_MS) / 60000);
    if (z.rows.length > MAX_ROWS || z.rows[0][0] < cutoff) z.rows = z.rows.filter((r) => r[0] >= cutoff).slice(-MAX_ROWS);
    this.dirty = true;
  }

  /** Re-fits all rooms (called regularly; cheap enough to run on the main loop). */
  analyzeIfDue(zoneConfigs: ZoneConfig[], force = false): void {
    const now = this.now();
    if (!force && now - this.lastAnalyzed < ANALYZE_EVERY_MS) return;
    this.lastAnalyzed = now;
    for (const cfg of zoneConfigs) {
      const z = this.zones[cfg.id];
      if (!z || z.rows.length < 40) continue;
      const fit = fitModel(z.rows, seedModel(cfg.preset, cfg.heatingType), Math.floor(now / 60000));
      z.learned = { k: fit.usable ? fit.k : null, H: fit.usable ? fit.H : null, heatUpHours: fit.usable ? fit.heatUpHours : null, coastHours: fit.usable ? fit.coastHours : null, idleSamples: fit.idleSamples, heatSamples: fit.heatSamples, usable: fit.usable, updatedAt: now };
      this.dirty = true;
    }
  }

  /** Samples of the last `hours` hours for charts. */
  recent(zoneId: string, hours = 24): Array<{ t: number; temp: number; target: number; outdoor: number | null; heating: boolean | null }> {
    const cutoff = Math.floor((this.now() - hours * 3600000) / 60000);
    return (this.zones[zoneId]?.rows ?? [])
      .filter((r) => r[0] >= cutoff)
      .map((r) => ({ t: r[0] * 60000, temp: r[1] / 10, target: r[2] / 2, outdoor: r[3] === null ? null : r[3] / 10, heating: r[4] === 1 ? true : r[4] === 0 ? false : null }));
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
