import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { forecastMaxFrom, forecastTempAt, parseMetForecast } from '../lib/climate/met';
import { defaultPrice, defaultZone } from '../lib/config';
import { fileBlobStorage, FileApi } from '../lib/learning/fileStorage';
import { LearningService } from '../lib/learning/LearningService';
import { PriceService } from '../lib/price/PriceService';
import { TZ } from './helpers/ctx';

function memStore() {
  const data: Record<string, unknown> = {};
  return { data, get: (k: string) => data[k], set: (k: string, v: unknown) => void (data[k] = JSON.parse(JSON.stringify(v))) };
}

describe('file storage for the learned data', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'heatsmart-'));

  it('writes through a temporary file and keeps the previous version as a backup', () => {
    const file = path.join(dir(), 'learning.json');
    const s = fileBlobStorage(file);
    expect(s.read()).toBeNull();
    s.write('{"zones":{"a":1}}');
    s.write('{"zones":{"a":2}}');
    expect(s.read()).toBe('{"zones":{"a":2}}');
    expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe('{"zones":{"a":1}}');
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('uses the backup when the file was cut short, and nothing when both are broken', () => {
    const file = path.join(dir(), 'learning.json');
    const logs: string[] = [];
    const s = fileBlobStorage(file, (m) => logs.push(m));
    s.write('{"zones":{"a":1}}');
    s.write('{"zones":{"a":2}}');
    fs.writeFileSync(file, '{"zones":{"a":'); // a crash in the middle of an old-style write
    expect(s.read()).toBe('{"zones":{"a":1}}');
    expect(logs.some((m) => /using the backup/.test(m))).toBe(true);
    fs.writeFileSync(`${file}.bak`, 'nope');
    expect(s.read()).toBeNull();
  });

  it('leaves the old file alone when the new one cannot be put in place', () => {
    const file = path.join(dir(), 'learning.json');
    fileBlobStorage(file).write('{"zones":{"a":1}}');
    const failing: FileApi = { ...fs, renameSync: () => { throw new Error('disk full'); } };
    expect(() => fileBlobStorage(file, () => {}, failing).write('{"zones":{"a":2}}')).toThrow('disk full');
    expect(fileBlobStorage(file).read()).toBe('{"zones":{"a":1}}');
  });
});

describe('price zone', () => {
  const day = (zone: string, nok: number) =>
    Array.from({ length: 24 }, (_, h) => ({
      NOK_per_kWh: nok,
      time_start: `2026-01-14T${String(h).padStart(2, '0')}:00:00+01:00`,
      time_end: h === 23 ? '2026-01-15T00:00:00+01:00' : `2026-01-14T${String(h + 1).padStart(2, '0')}:00:00+01:00`,
    })).map((s) => ({ ...s, zone }));

  it('does not let prices fetched for one price zone stand in for another', async () => {
    const cfg = { ...defaultPrice(), otherChargesNok: 0, vatPct: 0, type: 'spot' as const, zone: 'NO1' as 'NO1' | 'NO2' };
    const urls: string[] = [];
    const store = memStore();
    const now = Date.parse('2026-01-14T10:00:00+01:00');
    const make = () =>
      new PriceService({
        getConfig: () => cfg,
        getTimezone: () => TZ,
        fetchJson: async (url) => {
          urls.push(url);
          return day(cfg.zone, cfg.zone === 'NO1' ? 0.5 : 2);
        },
        store,
        storeKey: 'p',
        log: () => {},
        now: () => now,
      });
    const p = make();
    await p.update();
    expect(p.nokPerKwh(now)).toBe(0.5);
    cfg.zone = 'NO2';
    await p.update();
    expect(urls.at(-1)).toContain('_NO2.json');
    expect(p.nokPerKwh(now)).toBe(2);
    // and after a restart the stored prices are still known to be for NO2
    cfg.zone = 'NO1';
    const again = make();
    await again.update();
    expect(urls.at(-1)).toContain('_NO1.json');
    expect(again.nokPerKwh(now)).toBe(0.5);
  });
});

describe('MET forecast', () => {
  const at = (iso: string) => Date.parse(iso);
  const json = {
    properties: {
      timeseries: [10, 12, 14, 13, 11].map((v, i) => ({ time: new Date(at('2026-01-14T10:00:00Z') + i * 3600000).toISOString(), data: { instant: { details: { air_temperature: v } } } })),
    },
  };

  it('reads the temperature for the hour asked about, not the first entry of the forecast', () => {
    const f = parseMetForecast(json, at('2026-01-14T10:00:00Z'))!;
    expect(forecastTempAt(f, at('2026-01-14T10:00:00Z'))).toBe(10);
    expect(forecastTempAt(f, at('2026-01-14T11:30:00Z'))).toBe(13); // between 12 and 14
    expect(forecastTempAt(f, at('2026-01-14T13:00:00Z'))).toBe(13);
    expect(forecastTempAt(f, at('2026-01-14T20:00:00Z'))).toBeNull(); // beyond the forecast
    expect(forecastMaxFrom(f, at('2026-01-14T13:00:00Z'))).toBe(14); // looks an hour back, like the fetch did
    expect(forecastMaxFrom(f, at('2026-01-14T14:00:00Z'))).toBe(13);
  });

  it('takes the entry closest to the time of the fetch as the current one', () => {
    expect(parseMetForecast(json, at('2026-01-14T11:50:00Z'))!.currentTemp).toBe(14);
  });
});

describe('learned data of rooms that are gone', () => {
  it('is kept for a month after the last sample, then dropped; rooms in the settings are never touched', () => {
    let now = Date.parse('2026-01-14T10:00:00Z');
    let saved = '';
    const l = new LearningService({ read: () => null, write: (d) => (saved = d) }, () => now, () => {});
    for (const id of ['stays', 'goes']) l.sample(id, { roomTemp: 20, target: 21, outdoor: 0, heating: false });
    expect(Object.keys(JSON.parse((l.saveIfDue(true), saved)).zones).sort()).toEqual(['goes', 'stays']);
    const zones = [defaultZone('stays', 'Stays')];
    now += 10 * 86400000;
    l.analyzeIfDue(zones, true);
    l.saveIfDue(true);
    expect(Object.keys(JSON.parse(saved).zones).sort()).toEqual(['goes', 'stays']); // only ten days
    now += 25 * 86400000;
    l.analyzeIfDue(zones, true);
    l.saveIfDue(true);
    expect(Object.keys(JSON.parse(saved).zones)).toEqual(['stays']);
  });
});
