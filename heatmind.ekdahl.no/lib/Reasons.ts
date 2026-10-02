import { Decision, Lang, Reason, ZoneState } from './types';
import { t } from './i18n';

/** Translates a single reason; params named "mode" are localized state names. */
export function renderReason(lang: Lang, reason: Reason): string {
  if (reason.code === 'rule.house') {
    // says who is home, never that "the house is home"
    const p = reason.params ?? {};
    const mode = String(p.mode);
    const since = p.since && p.since !== '–' ? ` (${t(lang, 'house.since', { since: String(p.since) })})` : '';
    if (p.source === 'none') return t(lang, 'house.none');
    if (p.source === 'forced') return `${t(lang, 'house.forced', { mode: t(lang, `state.${mode}`) })}${since}`;
    return `${t(lang, `house.state.${mode}`)}${since}`;
  }
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(reason.params ?? {})) {
    vars[k] = k === 'mode' && typeof v === 'string' ? t(lang, `state.${v}`) : v;
  }
  return t(lang, `reason.${reason.code}`, vars);
}

export function stateLabel(lang: Lang, state: ZoneState | 'disabled'): string {
  return t(lang, `state.${state}`);
}

export interface RenderedDecision {
  /** one line for tiles */
  short: string;
  /** every reason, in order, for the detail view */
  full: string[];
  warnings: string[];
}

export function renderDecision(lang: Lang, d: Decision): RenderedDecision {
  const head = d.reasons[d.headline] ?? d.reasons[0];
  const warnings = d.warnings.map((w) => renderReason(lang, w));
  let short = `${stateLabel(lang, d.state)} ${d.target}°C. ${head ? renderReason(lang, head) : ''}`.trim();
  if (short.length > 140) short = `${short.slice(0, 137)}...`;
  return { short, full: d.reasons.map((r) => renderReason(lang, r)), warnings };
}
