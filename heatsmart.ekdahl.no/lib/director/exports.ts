import { EventLog } from '../EventLog';
import { t, usesDecimalComma } from '../i18n';
import { LearningService } from '../learning/LearningService';
import { SolarService } from '../solar/SolarService';
import { localParts } from '../time';
import { Lang, ZoneConfig } from '../types';

export interface CsvFile {
  filename: string;
  content: string;
}

export interface ExportDeps {
  getLang: () => Lang;
  getTimezone: () => string;
  getZones: () => ZoneConfig[];
  learning: LearningService;
  solar?: SolarService;
  eventLog: EventLog;
}

/** A text cell: quoted, and never read as a formula by a spreadsheet (a name that starts with = + - or @). */
export function csvText(s: string): string {
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The room history, the sun forecast and the log as tables for a spreadsheet. */
export class ExportService {
  constructor(private readonly d: ExportDeps) {}

  /** Text as a table the owner's spreadsheet understands: Norwegian and Dutch ones use semicolons and decimal commas, others commas and points. */
  private tableFormat(): { sep: string; num: (n: number | null, decimals: number) => string; stamp: (ms: number) => string } {
    const no = usesDecimalComma(this.d.getLang());
    const tz = this.d.getTimezone();
    return {
      sep: no ? ';' : ',',
      num: (n, decimals) => (n === null ? '' : no ? n.toFixed(decimals).replace('.', ',') : n.toFixed(decimals)),
      stamp: (ms) => {
        const p = localParts(ms, tz);
        const two = (v: number) => String(v).padStart(2, '0');
        return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
      },
    };
  }

  private header(key: string, sep: string): string {
    return t(this.d.getLang(), key, { tz: this.d.getTimezone() }).split(',').join(sep);
  }

  /** The hourly history of every room for as far back as it is kept (four months), as a table. */
  historyCsv(): CsvFile {
    const f = this.tableFormat();
    const lines = [this.header('csv.history.header', f.sep)];
    for (const z of this.d.getZones()) {
      for (const h of this.d.learning.history(z.id)) {
        lines.push([f.stamp(h.t), csvText(z.name), f.num(h.temp, 1), f.num(h.target, 1), f.num(h.outdoor, 1), h.heatShare === null ? '' : String(h.heatShare), h.sun === null ? '' : String(h.sun)].join(f.sep));
      }
    }
    return { filename: 'heatsmart-history.csv', content: lines.join('\n') };
  }

  /** The hourly sun forecast kept (four months), as a table. */
  sunCsv(): CsvFile {
    const f = this.tableFormat();
    const lines = [this.header('csv.sun.header', f.sep)];
    for (const [sec, dni, dhi] of this.d.solar?.hourly() ?? []) lines.push([f.stamp(sec * 1000), String(dni), String(dhi)].join(f.sep));
    return { filename: 'heatsmart-sun.csv', content: lines.join('\n') };
  }

  /** The log, oldest first, with the same separator as the other tables so a spreadsheet opens all of them alike. */
  logCsv(): CsvFile {
    const f = this.tableFormat();
    const tz = this.d.getTimezone();
    const stamp = (ms: number) => `${f.stamp(ms)}:${String(localParts(ms, tz).second).padStart(2, '0')}`;
    const rows = this.d.eventLog
      .list(300)
      .reverse()
      .map((e) => `${stamp(e.t)}${f.sep}${csvText(e.text)}`);
    return { filename: 'heatsmart-log.csv', content: [this.header('csv.header', f.sep), ...rows].join('\n') };
  }
}
