import { Lang } from './types';
import { Messages, RUNTIME_MESSAGES } from './messages';
import { UI_MESSAGES } from './uiMessages';

export const SUPPORTED_LANGS: Lang[] = ['en', 'no'];
export const MESSAGES: Messages = { ...RUNTIME_MESSAGES, ...UI_MESSAGES };

/** Maps Homey's language code to a supported one (nb/nn → no); everything else falls back to en. */
export function normalizeLang(code: string | undefined | null): Lang {
  const c = (code ?? '').toLowerCase();
  return c === 'no' || c === 'nb' || c === 'nn' ? 'no' : 'en';
}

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
