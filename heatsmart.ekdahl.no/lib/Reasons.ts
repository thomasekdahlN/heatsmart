import { CalcStep, Decision, Lang, Reason, ZoneState } from './types';
import { formatNumber, t, weekdayName } from './i18n';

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
    vars[k] = k === 'mode' && typeof v === 'string' ? t(lang, `state.${v}`) : k === 'day' && typeof v === 'number' ? weekdayName(lang, v) : typeof v === 'number' ? num(lang, v) : v;
  }
  return t(lang, `reason.${reason.code}`, vars);
}

export function stateLabel(lang: Lang, state: ZoneState | 'disabled'): string {
  return t(lang, `state.${state}`);
}

export interface RenderedDecision {
  /** the temperature as a sum on one line, "Plan 21° − 0,9° (vær) = 20,1°C"; null when nothing was added to the plan */
  formula: string | null;
  /** the same sum, one line per step, ending with the result */
  calc: string[];
  /** one line for tiles */
  short: string;
  /** the decisive reason, for the log */
  headline: string;
  /** the reasons, in order, for the detail view (the sum is in `calc`) */
  full: string[];
  warnings: string[];
}

/** Reasons that change the temperature on top of who is home; they get a small extra text. */
const EXTRA = new Set(['override.mode', 'override.boost', 'preheat', 'preheat.plan', 'sun.coast', 'price.cheap', 'price.expensive', 'window.open', 'window.drop', 'shed.capacity', 'manual.target']);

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
  // a room that waits for its preheat says when it starts
  const waiting = d.reasons.find((r) => r.code === 'preheat.waiting');
  if (waiting) parts.push(renderReason(lang, waiting));
  // what the sum already says is not repeated in the list of reasons: the plan (named after who decided it), the
  // weather, price, window, preheating, power limit, manual value and the limits
  const inSum = new Set(['base', 'weather.offset', 'clamp.min', 'clamp.houseMin', 'clamp.max', 'preheat', 'preheat.plan', 'sun.coast', 'price.cheap', 'price.expensive', 'window.open', 'window.drop', 'shed.capacity', 'manual.target', 'override.boost']);
  // "Someone is home" and the motion reasons are what the name of the plan ("Home plan", "Motion plan") already says
  const implied = (r: Reason) => (r.code === 'rule.house' && r.params?.source !== 'forced') || /^rule\.micro\.(active|recent|idle|never|holiday)$/.test(r.code);
  const full = d.reasons.filter((r, i) => !inSum.has(r.code) && !(i === 0 && implied(r))).map((r) => renderReason(lang, r));
  return { short: parts.join(' · '), headline: d.reasons[d.headline] ? renderReason(lang, d.reasons[d.headline]) : '', full, warnings, ...renderCalc(lang, d.steps, d.target) };
}

/** Steps whose change is explained by their own reason in the log. */
const STEP_REASON: Record<string, string> = { sun: 'sun.coast', 'price.cheap': 'price.cheap', 'price.expensive': 'price.expensive', shed: 'shed.capacity' };

/**
 * Why the set temperature changed, for the log: what is different from the decision that was logged last. The decisive
 * reason is only the cause when it is new; when it is the same as last time (someone is still home, the room is still
 * set to Home), what moved the temperature is something else: the comfort temperature of the new hour, the weather, the
 * sun, the price or the power limit, and that is what the log says.
 */
export function renderLogReason(lang: Lang, prev: Decision | undefined, cur: Decision): string {
  const head = cur.reasons[cur.headline];
  if (!head) return '';
  // a value changed outside HeatSmart (dial, Homey app or flow: the event does not say which) and how long it holds
  if (head.code === 'manual.target') return t(lang, 'log.manual', { until: String(head.params?.until ?? '–') });
  const headText = renderReason(lang, head);
  const prevHead = prev?.reasons[prev.headline];
  if (!prev || !prevHead || renderReason(lang, prevHead) !== headText) return headText;
  // the same decisive reason as last time: find the part of the sum that moved the most
  const base = (d: Decision) => d.reasons.find((r) => r.code === 'base');
  const added = (d: Decision, code: string) => d.steps.filter((s) => s.kind === 'add' && s.code === code).reduce((a, s) => a + s.value, 0);
  const weather = (d: Decision) => added(d, 'weather.cold') + added(d, 'weather.mild');
  const candidates: { delta: number; text: () => string }[] = [];
  const b = base(cur);
  const pb = base(prev);
  if (b && pb) {
    const mode = String(b.params?.mode);
    const target = Number(b.params?.target);
    // the plan's temperature is only shown when it is what the room is set to; with the weather or the sun on top the
    // log line already shows the set temperature, and a second, different number beside it only confuses
    const same = Math.abs(target - cur.target) < 0.05;
    const vars = { mode: t(lang, `state.${mode}`), target: num(lang, target) };
    const key = mode === 'home' ? 'log.comfort' : 'log.plan';
    candidates.push({ delta: target - Number(pb.params?.target), text: () => t(lang, same ? key : `${key}.only`, vars) });
  }
  candidates.push({
    delta: weather(cur) - weather(prev),
    text: () => {
      const step = cur.steps.find((s) => s.code === 'weather.cold' || s.code === 'weather.mild') ?? prev.steps.find((s) => s.code === 'weather.cold' || s.code === 'weather.mild');
      const temp = step?.params?.temp;
      // the weather offset grows with the cold: more heat is "cold outside", less heat is "mild outside"
      return temp === undefined ? headText : t(lang, weather(cur) > weather(prev) ? 'log.weather.cold' : 'log.weather.mild', { temp: num(lang, Number(temp)) });
    },
  });
  for (const [code, reasonCode] of Object.entries(STEP_REASON)) {
    candidates.push({
      delta: added(cur, code) - added(prev, code),
      text: () => {
        const r = cur.reasons.find((x) => x.code === reasonCode);
        return r ? renderReason(lang, r) : t(lang, `log.ended.${code === 'shed' ? 'shed' : code === 'sun' ? 'sun' : 'price'}`);
      },
    });
  }
  const best = candidates.filter((c) => Math.abs(c.delta) >= 0.05).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
  return best ? best.text() : headText;
}

const MINUS = '\u2212';
const num = (lang: Lang, n: number): string => formatNumber(lang, n);

function stepVars(lang: Lang, s: CalcStep): Record<string, string | number> {
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(s.params ?? {})) vars[k] = k === 'mode' && typeof v === 'string' ? t(lang, `state.${v}`) : typeof v === 'number' ? num(lang, v) : v;
  return vars;
}

/** The temperature as a sum: the plan, then what the weather, price, power limit ... added, then the result. */
export function renderCalc(lang: Lang, steps: CalcStep[], result: number): { formula: string | null; calc: string[] } {
  if (steps.length === 0) return { formula: null, calc: [] };
  const signed = (n: number) => `${n < 0 ? MINUS : '+'}${num(lang, Math.abs(n))}°`;
  const calc = steps.map((s) => `${t(lang, `calc.${s.code}`, stepVars(lang, s))}: ${s.kind === 'add' ? signed(s.value) : `${num(lang, s.value)}°C`}`);
  calc.push(`${t(lang, 'calc.result')}: ${num(lang, result)}°C`);
  if (steps.length === 1) return { formula: null, calc };
  let formula = '';
  steps.forEach((s, i) => {
    const tag = t(lang, `calc.tag.${s.code}`);
    if (s.kind === 'set') formula += i === 0 ? `${tag} ${num(lang, s.value)}°` : ` → ${num(lang, s.value)}° (${tag})`;
    else formula += ` ${s.value < 0 ? MINUS : '+'} ${num(lang, Math.abs(s.value))}° (${tag})`;
  });
  if (steps[steps.length - 1].kind === 'add') formula += ` = ${num(lang, result)}°C`;
  return { formula, calc };
}
