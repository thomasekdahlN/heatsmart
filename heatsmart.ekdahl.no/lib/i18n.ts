import { Lang } from './types';
import { Messages, RUNTIME_MESSAGES } from './messages';
import { UI_MESSAGES } from './uiMessages';

export const SUPPORTED_LANGS: Lang[] = ['en', 'no', 'nl'];
export const MESSAGES: Messages = { ...RUNTIME_MESSAGES, ...UI_MESSAGES };

/** Maps Homey's language code to a supported one (nb/nn → no, nl-NL/nl-BE → nl); everything else falls back to en. */
export function normalizeLang(code: string | undefined | null): Lang {
  const c = (code ?? '').toLowerCase();
  if (c === 'no' || c === 'nb' || c === 'nn') return 'no';
  if (c === 'nl' || c.startsWith('nl-')) return 'nl';
  return 'en';
}

/** Norwegian and Dutch write a decimal comma. */
export const usesDecimalComma = (lang: Lang): boolean => lang === 'no' || lang === 'nl';

/** A number as text in the language: 21.5 becomes "21,5" where the comma is the decimal mark. */
export const formatNumber = (lang: Lang, n: number | string): string => (usesDecimalComma(lang) ? String(n).replace('.', ',') : String(n));

/** The locale for dates, sorting and numbers. */
export const localeOf = (lang: Lang): string => (lang === 'no' ? 'nb-NO' : lang === 'nl' ? 'nl-NL' : 'en-GB');

/** The letter for hours in short times: 5 h, 5 t (Norwegian: timer), 5 u (Dutch: uur). */
export const hourLetter = (lang: Lang): string => (lang === 'no' ? 't' : lang === 'nl' ? 'u' : 'h');

const WEEKDAY_NAMES: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  no: ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'],
  nl: ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'],
};

/** The name of a day of the week (0 = Sunday), as written inside a sentence. */
export const weekdayName = (lang: Lang, day: number): string => WEEKDAY_NAMES[lang][((day % 7) + 7) % 7];

export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const entry = MESSAGES[key];
  let text = entry ? entry[lang] || entry.en : key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return text;
}

export function uiStrings(lang: Lang): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(UI_MESSAGES)) out[key] = t(lang, key);
  return out;
}
