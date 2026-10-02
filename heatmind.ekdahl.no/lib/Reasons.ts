import { Decision, Lang, Reason, ZoneState } from './types';
import { t } from './i18n';

/**
 * Translates a single reason; params named "mode" are localized state names.
 * `rule.house` says who is home (never "the house is home") and only mentions since when `withSince` is set.
 */
export function renderReason(lang: Lang, reason: Reason, short = true): string {
  if (reason.code === 'rule.house') {
    const p = reason.params ?? {};
    const mode = String(p.mode);
    if (!short) {
      // the house card: who is home, and since when
      const since = p.since && p.since !== '–' ? ` (${t(lang, 'house.since', { since: String(p.since) })})` : '';
      if (p.source === 'none') return t(lang, 'house.none');
      if (p.source === 'forced') return `${t(lang, 'house.forced', { mode: t(lang, `state.${mode}`) })}${since}`;
      return `${t(lang, `house.state.${mode}`)}${since}`;
    }
    if (p.source === 'none') return t(lang, 'reason.rule.house.none');
    if (p.source === 'forced') return t(lang, 'reason.rule.house.forced', { mode: t(lang, `state.${mode}`) });
    return t(lang, `reason.rule.house.${mode}`);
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

/** Reasons that change the temperature on top of who is home; they get a small extra text. */
const EXTRA = new Set(['override.mode', 'override.boost', 'preheat', 'price.cheap', 'price.expensive', 'window.open', 'window.drop', 'shed.capacity', 'manual.target']);

/**
 * Short status: why the room is at this temperature, in as few words as possible: the presence reason
 * ("Lilje er hjemme", "Ingen bevegelse i rommet"), plus one small extra when something else changed the temperature
 * (window, power limit, boost, manual, preheat, price). No times, no repeated mode names.
 */
export function renderDecision(lang: Lang, d: Decision): RenderedDecision {
  const warnings = d.warnings.map((w) => renderReason(lang, w));
  const parts: string[] = [];
  if (d.reasons[0]) parts.push(renderReason(lang, d.reasons[0]));
  const head = d.reasons[d.headline];
  if (head && d.headline > 0 && EXTRA.has(head.code)) parts.push(renderReason(lang, head));
  return { short: parts.join(' · '), full: d.reasons.map((r) => renderReason(lang, r)), warnings };
}
