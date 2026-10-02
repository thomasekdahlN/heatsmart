import { PersonConfig, ScheduleEntry } from '../types';
import { addDays, isoWeek, localParts, parseDate, parseHHMM, zonedToUtc } from '../time';

export interface Stay {
  start: number;
  end: number;
}

function entryStays(entry: ScheduleEntry, nowMs: number, tz: string, backDays: number, forwardDays: number): Stay[] {
  const arrivalMin = parseHHMM(entry.arrivalTime);
  const departureMin = parseHHMM(entry.departureTime);
  if (!entry.enabled || arrivalMin === null || departureMin === null) return [];
  const base = localParts(nowMs, tz);
  const stays: Stay[] = [];
  for (let i = -backDays; i <= forwardDays; i++) {
    const d = addDays(base.year, base.month, base.day, i);
    if (d.weekday !== entry.arrivalDay) continue;
    const week = isoWeek(d.year, d.month, d.day);
    if (entry.weeks === 'odd' && week % 2 === 0) continue;
    if (entry.weeks === 'even' && week % 2 === 1) continue;
    const start = zonedToUtc(d.year, d.month, d.day, Math.floor(arrivalMin / 60), arrivalMin % 60, tz);
    // departure: first matching weekday/time strictly after the arrival
    let offset = (entry.departureDay - d.weekday + 7) % 7;
    if (offset === 0 && departureMin <= arrivalMin) offset = 7;
    const dd = addDays(d.year, d.month, d.day, offset);
    const end = zonedToUtc(dd.year, dd.month, dd.day, Math.floor(departureMin / 60), departureMin % 60, tz);
    stays.push({ start, end });
  }
  return stays;
}

function subtract(stays: Stay[], cut: Stay): Stay[] {
  const out: Stay[] = [];
  for (const s of stays) {
    if (cut.end <= s.start || cut.start >= s.end) {
      out.push(s);
      continue;
    }
    if (cut.start > s.start) out.push({ start: s.start, end: cut.start });
    if (cut.end < s.end) out.push({ start: cut.end, end: s.end });
  }
  return out;
}

/** All expected stays around "now" for one person, after applying date exceptions. */
export function computeStays(person: PersonConfig, nowMs: number, tz: string, backDays = 14, forwardDays = 28): Stay[] {
  let stays: Stay[] = [];
  for (const entry of person.schedule) stays.push(...entryStays(entry, nowMs, tz, backDays, forwardDays));
  for (const ex of person.exceptions) {
    const from = parseDate(ex.from);
    const to = parseDate(ex.to);
    if (!from || !to) continue;
    const start = zonedToUtc(from.year, from.month, from.day, 0, 0, tz);
    const endDay = addDays(to.year, to.month, to.day, 1);
    const end = zonedToUtc(endDay.year, endDay.month, endDay.day, 0, 0, tz);
    if (end <= start) continue;
    if (ex.present) stays.push({ start, end });
    else stays = subtract(stays, { start, end });
  }
  return stays.sort((a, b) => a.start - b.start);
}

export function hasSchedule(person: PersonConfig): boolean {
  return person.schedule.some((e) => e.enabled) || person.exceptions.length > 0;
}

/** true/false if the person has a schedule, null if none is configured. */
export function isScheduledHome(person: PersonConfig, nowMs: number, tz: string): boolean | null {
  if (!hasSchedule(person)) return null;
  return computeStays(person, nowMs, tz).some((s) => s.start <= nowMs && nowMs < s.end);
}

/** The next time the person is expected to arrive (start of a stay in the future), or null. */
export function nextArrival(person: PersonConfig, nowMs: number, tz: string): number | null {
  const next = computeStays(person, nowMs, tz).find((s) => s.start > nowMs);
  return next ? next.start : null;
}
