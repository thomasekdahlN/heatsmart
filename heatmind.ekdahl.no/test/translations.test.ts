import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP } from '../lib/help';
import { RUNTIME_MESSAGES as messages } from '../lib/messages';
import { UI_MESSAGES as uiMessages } from '../lib/uiMessages';

const root = path.resolve(__dirname, '..');

function jsonFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsonFiles(p) : p.endsWith('.json') ? [p] : [];
  });
}

/** Every object that looks like a translation ({en, no}) must have both languages filled in. */
function incomplete(o: unknown, where: string, out: string[]): void {
  if (Array.isArray(o)) o.forEach((v, i) => incomplete(v, `${where}[${i}]`, out));
  else if (o && typeof o === 'object') {
    const rec = o as Record<string, unknown>;
    if (('en' in rec || 'no' in rec) && Object.values(rec).every((v) => typeof v === 'string')) {
      if (!rec.en || !rec.no) out.push(where);
    } else for (const [k, v] of Object.entries(rec)) incomplete(v, `${where}/${k}`, out);
  }
}

describe('translations: English and Norwegian', () => {
  it('every settings and runtime text has both languages', () => {
    for (const [name, table] of [['uiMessages', uiMessages], ['messages', messages]] as const) {
      const missing = Object.entries(table as Record<string, { en: string; no: string }>).filter(([, v]) => !v.en?.trim() || !v.no?.trim()).map(([k]) => k);
      expect(missing, name).toEqual([]);
    }
  });

  it('every text the settings page asks for exists', () => {
    const html = fs.readFileSync(path.join(root, 'settings/index.html'), 'utf8');
    const keys = [...html.matchAll(/T\('([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]).filter((k) => !k.endsWith('.'));
    const known = new Set(Object.keys(uiMessages));
    expect(keys.filter((k) => !known.has(k))).toEqual([]);
  });

  it('the user guide has the same sections and paragraphs in both languages', () => {
    for (const s of HELP) {
      expect(s.title.en && s.title.no, s.id).toBeTruthy();
      expect(s.body.no.length, s.id).toBe(s.body.en.length);
      s.body.en.forEach((p, i) => expect(p.startsWith('- '), `${s.id} #${i}`).toBe(s.body.no[i].startsWith('- ')));
    }
  });

  it('flow cards, drivers and app texts are translated', () => {
    const bad: string[] = [];
    for (const dir of ['.homeycompose', 'drivers']) for (const f of jsonFiles(path.join(root, dir))) incomplete(JSON.parse(fs.readFileSync(f, 'utf8')), path.relative(root, f), bad);
    expect(bad).toEqual([]);
  });
});
