import { TariffStep } from '../types';
import { localParts } from '../time';

/** day key (YYYY-MM-DD, local) → highest hourly mean kW that day */
export type DailyPeaks = Record<string, number>;

export function dayKey(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function monthKeyOf(day: string): string {
  return day.slice(0, 7);
}

/** Records an hour for the day it started in; returns true if it raised that day's peak. */
export function recordHour(peaks: DailyPeaks, hourStartMs: number, meanKw: number, tz: string): boolean {
  const key = dayKey(hourStartMs, tz);
  const rounded = Math.round(meanKw * 1000) / 1000;
  if (peaks[key] === undefined || rounded > peaks[key]) {
    peaks[key] = rounded;
    return true;
  }
  return false;
}

/** The N highest daily peaks of a month, highest first. */
export function topDays(peaks: DailyPeaks, month: string, n: number): Array<{ day: string; kw: number }> {
  return Object.entries(peaks)
    .filter(([d]) => monthKeyOf(d) === month)
    .map(([day, kw]) => ({ day, kw }))
    .sort((a, b) => b.kw - a.kw)
    .slice(0, n);
}

/** Mean of the top N daily peaks (the quantity the tariff step is based on). */
export function monthPeakKw(peaks: DailyPeaks, month: string, n: number): number {
  const top = topDays(peaks, month, n);
  if (!top.length) return 0;
  return top.reduce((s, x) => s + x.kw, 0) / top.length;
}

export function pruneOld(peaks: DailyPeaks, currentMonth: string): void {
  const [y, m] = currentMonth.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  for (const k of Object.keys(peaks)) if (monthKeyOf(k) !== currentMonth && monthKeyOf(k) !== prev) delete peaks[k];
}

/** The step a peak falls into: lower bound inclusive, upper bound exclusive (5.00 kW is already in the 5-10 step). */
export function tierFor(kw: number, tiers: TariffStep[]): TariffStep | null {
  const sorted = [...tiers].sort((a, b) => a.fromKw - b.fromKw);
  for (const t of sorted) if (kw >= t.fromKw && (t.toKw === null || kw < t.toKw)) return t;
  return sorted.length && kw >= (sorted[sorted.length - 1].toKw ?? Infinity) ? sorted[sorted.length - 1] : null;
}

export function nextTier(kw: number, tiers: TariffStep[]): TariffStep | null {
  const cur = tierFor(kw, tiers);
  if (!cur || cur.toKw === null) return null;
  return [...tiers].sort((a, b) => a.fromKw - b.fromKw).find((t) => t.fromKw >= cur.toKw!) ?? null;
}

export function tierLabel(t: TariffStep): string {
  return t.toKw === null ? `${t.fromKw}+ kW` : `${t.fromKw}–${t.toKw} kW`;
}
