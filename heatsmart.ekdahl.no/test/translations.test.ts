import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP } from '../lib/help';
import { formatNumber, hourLetter, localeOf, normalizeLang, t } from '../lib/i18n';
import { RUNTIME_MESSAGES as messages } from '../lib/messages';
import { UI_MESSAGES as uiMessages } from '../lib/uiMessages';

const root = path.resolve(__dirname, '..');

function jsonFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsonFiles(p) : p.endsWith('.json') ? [p] : [];
  });
}

/** Every object that looks like a translation ({en, no, nl}) must have all three languages filled in. */
function incomplete(o: unknown, where: string, out: string[]): void {
  if (Array.isArray(o)) o.forEach((v, i) => incomplete(v, `${where}[${i}]`, out));
  else if (o && typeof o === 'object') {
    const rec = o as Record<string, unknown>;
    if (('en' in rec || 'no' in rec || 'nl' in rec) && Object.values(rec).every((v) => typeof v === 'string')) {
      if (!rec.en || !rec.no || !rec.nl) out.push(where);
    } else for (const [k, v] of Object.entries(rec)) incomplete(v, `${where}/${k}`, out);
  }
}

describe('translations: English, Norwegian and Dutch', () => {
  it('every settings and runtime text has all three languages', () => {
    for (const [name, table] of [['uiMessages', uiMessages], ['messages', messages]] as const) {
      const missing = Object.entries(table as Record<string, { en: string; no: string; nl: string }>).filter(([, v]) => !v.en?.trim() || !v.no?.trim() || !v.nl?.trim()).map(([k]) => k);
      expect(missing, name).toEqual([]);
    }
  });

  it('every text the settings page asks for exists', () => {
    const html = fs.readFileSync(path.join(root, 'settings/index.html'), 'utf8');
    const keys = [...html.matchAll(/T\('([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]).filter((k) => !k.endsWith('.'));
    const known = new Set(Object.keys(uiMessages));
    expect(keys.filter((k) => !known.has(k))).toEqual([]);
  });

  it('the user guide has the same sections and paragraphs in all three languages', () => {
    for (const s of HELP) {
      expect(s.title.en && s.title.no && s.title.nl, s.id).toBeTruthy();
      for (const lang of ['no', 'nl'] as const) {
        expect(s.body[lang].length, `${s.id} ${lang}`).toBe(s.body.en.length);
        s.body.en.forEach((p, i) => expect(p.startsWith('- '), `${s.id} ${lang} #${i}`).toBe(s.body[lang][i].startsWith('- ')));
      }
    }
  });

  it('flow cards, drivers and app texts are translated', () => {
    const bad: string[] = [];
    for (const dir of ['.homeycompose', 'drivers']) for (const f of jsonFiles(path.join(root, dir))) incomplete(JSON.parse(fs.readFileSync(f, 'utf8')), path.relative(root, f), bad);
    expect(bad).toEqual([]);
  });
});

describe('Dutch', () => {
  it('keeps every {placeholder} of the English text in the Dutch text, and nothing more', () => {
    const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const bad: string[] = [];
    for (const [name, table] of [['uiMessages', uiMessages], ['messages', messages]] as const) {
      for (const [k, v] of Object.entries(table as Record<string, { en: string; no: string; nl: string }>)) {
        if (holes(v.en).join() !== holes(v.nl).join()) bad.push(`${name}.${k}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('is chosen for nl, nl-NL and nl-BE, and everything else keeps its language', () => {
    expect(normalizeLang('nl')).toBe('nl');
    expect(normalizeLang('nl-NL')).toBe('nl');
    expect(normalizeLang('NL-be')).toBe('nl');
    expect(normalizeLang('nb')).toBe('no');
    expect(normalizeLang('de')).toBe('en');
    expect(normalizeLang(undefined)).toBe('en');
  });

  it('writes a decimal comma, hours as "u" and Dutch texts', () => {
    expect(formatNumber('nl', 21.5)).toBe('21,5');
    expect(formatNumber('en', 21.5)).toBe('21.5');
    expect(hourLetter('nl')).toBe('u');
    expect(localeOf('nl')).toBe('nl-NL');
    expect(t('nl', 'state.home')).toBe('Thuis');
    expect(t('nl', 'reason.window.drop', { drop: 2.5, min: 4 })).toBe('Open raam (temperatuur daalde 2.5° in 4 min)');
    expect(t('nl', 'word.off')).toBe('uit');
  });

  it('has the README for the store and the guide in the Dutch README', () => {
    expect(fs.readFileSync(path.join(root, 'README.nl.txt'), 'utf8').length).toBeGreaterThan(500);
    const md = fs.readFileSync(path.join(root, 'README.nl.md'), 'utf8');
    expect(md).toContain('Zo werkt HeatSmart');
    expect(md).toContain('Warmwaterboiler');
  });
});
