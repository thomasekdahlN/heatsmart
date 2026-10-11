import { t } from './i18n';
import { formatWhen } from './time';
import { Lang, WaterHeaterConfig } from './types';

/** What HeatSmart remembers about a water heater between runs. */
export interface HeaterRuntime {
  /** HeatSmart has switched it off and has to switch it on again */
  offByUs: boolean;
  offSince: number | null;
  /** the house's power when it was switched off: now, expected hour average and the limit (kW) */
  offNowKw: number | null;
  offAvgKw: number | null;
  offLimitKw: number | null;
  /** how long the last off period lasted: it has to stay on as long before it may be switched off again */
  lastOffMs: number;
  onSince: number | null;
  /** why it was switched on again */
  onReason: 'restore' | 'maxTime' | 'inactive' | 'stopped' | null;
  onAvgKw: number | null;
  onLimitKw: number | null;
}

export function freshHeaterRuntime(): HeaterRuntime {
  return { offByUs: false, offSince: null, offNowKw: null, offAvgKw: null, offLimitKw: null, lastOffMs: 0, onSince: null, onReason: null, onAvgKw: null, onLimitKw: null };
}

/** The id the power guard knows the heater by (rooms use their zone id). */
export const heaterShedId = (id: string) => `heater:${id}`;

/**
 * When the heater may be switched off again: it has to stay on as long as it was off the last time, so there is
 * always hot water. null = at any time (it has never been switched off by HeatSmart).
 */
export function mayShedAt(rt: HeaterRuntime): number | null {
  return rt.onSince === null || rt.lastOffMs <= 0 ? null : rt.onSince + rt.lastOffMs;
}

export function canShed(rt: HeaterRuntime, now: number): boolean {
  const at = mayShedAt(rt);
  return at === null || now >= at;
}

const fmt = (lang: Lang, n: number | null): string => (n === null ? '–' : lang === 'no' ? String(Math.round(n * 10) / 10).replace('.', ',') : String(Math.round(n * 10) / 10));

export interface ExplainContext {
  now: number;
  tz: string;
  lang: Lang;
  /** the switch is on (null = unknown) */
  on: boolean | null;
  available: boolean;
  /** the tank's name in the app's language */
  name: string;
}

/** Why the heater is on or off, with the house's power and the times. The first line is the short status. */
export function explainHeater(cfg: WaterHeaterConfig, rt: HeaterRuntime, c: ExplainContext): string[] {
  const { lang, now, tz } = c;
  const when = (ms: number) => formatWhen(ms, now, tz);
  if (!cfg.deviceId) return [t(lang, 'heater.noDevice')];
  if (!c.available) return [t(lang, 'heater.unavailable', { name: c.name })];
  if (rt.offByUs && rt.offSince !== null) {
    return [
      t(lang, 'heater.off', { time: when(rt.offSince), now: fmt(lang, rt.offNowKw), avg: fmt(lang, rt.offAvgKw), limit: fmt(lang, rt.offLimitKw) }),
      t(lang, 'heater.offUntil', { time: when(rt.offSince + cfg.maxOffMinutes * 60000), max: cfg.maxOffMinutes }),
    ];
  }
  if (c.on === false) return [t(lang, 'heater.offByUser')];
  if (rt.onSince === null) return [t(lang, 'heater.onNever')];
  const first = t(lang, `heater.on.${rt.onReason ?? 'restore'}`, { time: when(rt.onSince), avg: fmt(lang, rt.onAvgKw), limit: fmt(lang, rt.onLimitKw), max: cfg.maxOffMinutes });
  const at = mayShedAt(rt);
  if (at !== null && now < at) return [first, t(lang, 'heater.onWait', { min: Math.round(rt.lastOffMs / 60000), time: when(at) })];
  return [first, t(lang, 'heater.onReady')];
}
