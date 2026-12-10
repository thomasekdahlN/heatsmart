import { localeOf } from './i18n';
import { addDays, dateKey, localParts, zonedToUtc } from './time';
import { Lang, PersonState, PresenceRule } from './types';

/** Longest time ahead an arrival can be given (ms). Beyond that it is most likely a typo. */
export const MAX_ARRIVAL_AHEAD_MS = 120 * 86400000;
/** A date without a time means the middle of that day. */
const DEFAULT_HOUR = 12;

/** Weekday words in English, Norwegian and Dutch, 0 = Sunday. */
const WEEKDAY_WORDS: Record<string, number> = {
  sun: 0, sunday: 0, søn: 0, søndag: 0, son: 0, sondag: 0, zo: 0, zon: 0, zondag: 0,
  mon: 1, monday: 1, man: 1, mandag: 1, ma: 1, maandag: 1,
  tue: 2, tues: 2, tuesday: 2, tir: 2, tirsdag: 2, di: 2, dinsdag: 2,
  wed: 3, wednesday: 3, ons: 3, onsdag: 3, wo: 3, woensdag: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, tor: 4, tors: 4, torsdag: 4, do: 4, donderdag: 4,
  fri: 5, friday: 5, fre: 5, fredag: 5, vr: 5, vrijdag: 5,
  sat: 6, saturday: 6, lør: 6, lørdag: 6, lor: 6, lordag: 6, za: 6, zaterdag: 6,
};
const TODAY = new Set(['today', 'idag', 'vandaag']);
const TOMORROW = new Set(['tomorrow', 'imorgen', 'morgen']);
const DAY_AFTER = new Set(['overmorgen', 'iovermorgen']);
const DAY_UNITS = new Set(['d', 'day', 'days', 'dag', 'dager', 'dagen']);
const MINUTE_UNITS = new Set(['m', 'min', 'mins', 'minute', 'minutes', 'minutt', 'minutter', 'minuut', 'minuten']);
const HOUR_UNITS = new Set(['h', 'hr', 'hrs', 'hour', 'hours', 'time', 'timer', 'uur', 'uren']);

/**
 * Reads when somebody is getting home from what a person (or a flow) wrote, in the Homey time zone. It accepts a clock time
 * ("18:00", "kl 18", "18.30"), a date ("20.12", "20.12.2026", "20-12-2026", "2026-12-20"), a weekday ("fri", "fredag",
 * "vrijdag"), "today", "tomorrow" (i morgen, morgen), "in 3 days" / "om 5 timer" / "in 40 min", and combinations such as "fri 18:00" or
 * "2026-12-20T18:00". A time alone is today, or tomorrow if it has passed; a weekday is its next occurrence; a date without a
 * time means 12:00. Returns the instant in ms, or null when it cannot be read, is already past or lies too far ahead.
 */
export function parseArrival(input: unknown, now: number, tz: string): number | null {
  if (typeof input !== 'string') return null;
  let text = input.trim().toLowerCase();
  if (!text) return null;
  const today = localParts(now, tz);
  const make = (y: number, m: number, d: number, h: number, mi: number): number | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    // a date that does not exist (31 November) would roll over silently
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return zonedToUtc(y, m, d, h, mi, tz);
  };
  const done = (ms: number | null): number | null => (ms !== null && ms > now && ms - now <= MAX_ARRIVAL_AHEAD_MS ? ms : null);

  // "in 3 days", "om 5 timer", "+2d": relative to now (with a clock time it is that day at that time)
  // (Dutch "om 18 uur" means at 18:00, so "om" with "uur" is not a duration)
  const rel = /(?:\b(in|over|om)\b|(\+))\s*(\d{1,3})\s*([a-zæøå]+)/.exec(text);
  let relDays: number | null = null;
  if (rel && (DAY_UNITS.has(rel[4]) || HOUR_UNITS.has(rel[4]) || MINUTE_UNITS.has(rel[4])) && !(rel[1] === 'om' && (rel[4] === 'uur' || rel[4] === 'uren'))) {
    const n = Number(rel[3]);
    text = (text.slice(0, rel.index) + ' ' + text.slice(rel.index + rel[0].length)).trim();
    if (MINUTE_UNITS.has(rel[4])) return done(now + n * 60000);
    if (HOUR_UNITS.has(rel[4])) return done(now + n * 3600000);
    relDays = n;
  }

  // the clock time
  let hour: number | null = null;
  let minute = 0;
  const clean = text.replace(/(\d)t(\d)/g, '$1 $2'); // 2026-12-20T18:00
  let rest = clean;
  const colon = /(^|[^\d.\-/])(\d{1,2}):(\d{2})(?!\d)/.exec(clean);
  if (colon) {
    hour = Number(colon[2]);
    minute = Number(colon[3]);
    rest = clean.slice(0, colon.index) + colon[1] + ' ' + clean.slice(colon.index + colon[0].length);
  } else {
    // "18.30" with a dot is a time because 30 is not a month; "20.12" is a date
    const dotted = /(^|\s)(\d{1,2})\.(\d{2})(?=\s|$)/.exec(clean);
    if (dotted && Number(dotted[3]) > 12 && Number(dotted[3]) <= 59 && Number(dotted[2]) <= 23) {
      hour = Number(dotted[2]);
      minute = Number(dotted[3]);
      rest = clean.slice(0, dotted.index) + dotted[1] + ' ' + clean.slice(dotted.index + dotted[0].length);
    }
  }
  if (hour === null) {
    const kl = /\b(?:kl\.?|at|om|u|um)\s*(\d{1,2})(?!\d)/.exec(clean);
    if (kl) {
      hour = Number(kl[1]);
      rest = clean.replace(kl[0], ' ');
    }
  }
  if (hour !== null && (hour > 23 || minute > 59)) return null;

  // the date
  let y: number | null = null;
  let m: number | null = null;
  let d: number | null = null;
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(rest);
  const dmy = /(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/.exec(rest);
  const dm = /(?:^|[^\d])(\d{1,2})[.\-/](\d{1,2})\.?(?![\d])/.exec(rest);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
    rest = rest.replace(iso[0], ' ');
  } else if (dmy) {
    d = Number(dmy[1]);
    m = Number(dmy[2]);
    y = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    rest = rest.replace(dmy[0], ' ');
  } else if (dm) {
    d = Number(dm[1]);
    m = Number(dm[2]);
    rest = rest.replace(dm[0].replace(/^[^\d]/, ''), ' ');
  }

  // words: weekday, today, tomorrow
  const words = (rest.match(/[a-zæøå]+/g) ?? []).map((w) => w.replace(/\.$/, ''));
  let weekday: number | null = null;
  let offsetDays: number | null = null;
  for (const w of words) {
    if (w in WEEKDAY_WORDS) weekday = WEEKDAY_WORDS[w];
    else if (TODAY.has(w)) offsetDays = 0;
    else if (TOMORROW.has(w)) offsetDays = 1;
    else if (DAY_AFTER.has(w)) offsetDays = 2;
  }
  // a lone number left over ("fri 18", "tomorrow 7") is the hour
  if (hour === null) {
    const lone = /(?:^|\s)(\d{1,2})(?:\s|$)/.exec(rest);
    if (lone && (weekday !== null || offsetDays !== null || m !== null || relDays !== null)) hour = Number(lone[1]);
    if (hour !== null && hour > 23) return null;
  }

  const at = (day: { year: number; month: number; day: number }, h: number, mi: number) => make(day.year, day.month, day.day, h, mi);
  const hasDate = m !== null || weekday !== null || offsetDays !== null || relDays !== null;
  if (!hasDate) {
    if (hour === null) return null;
    // a clock time alone: today, or tomorrow when it has passed
    const t = at(today, hour, minute);
    if (t !== null && t > now) return done(t);
    return done(at(addDays(today.year, today.month, today.day, 1), hour, minute));
  }
  const h = hour ?? DEFAULT_HOUR;
  if (m !== null && d !== null) {
    if (y !== null) return done(make(y, m, d, h, minute));
    // no year: this year, or next year when the date has passed
    const thisYear = make(today.year, m, d, h, minute);
    if (thisYear !== null && thisYear > now) return done(thisYear);
    return done(make(today.year + 1, m, d, h, minute));
  }
  if (relDays !== null) return done(at(addDays(today.year, today.month, today.day, relDays), h, minute));
  if (offsetDays !== null) return done(at(addDays(today.year, today.month, today.day, offsetDays), h, minute));
  if (weekday !== null) {
    let ahead = (weekday - today.weekday + 7) % 7;
    const first = at(addDays(today.year, today.month, today.day, ahead), h, minute);
    if (first !== null && first <= now) ahead += 7;
    return done(at(addDays(today.year, today.month, today.day, ahead), h, minute));
  }
  return null;
}

/**
 * Reads a day (for "use another day's calendar"): a date as Homey's date field gives it ("03-12-2026"), "2026-12-03",
 * "3.12", a weekday, today, tomorrow or "in 3 days", the same words `parseArrival` reads. Today itself counts. Returns the
 * local date as "YYYY-MM-DD", or null when it cannot be read, has passed or lies too far ahead.
 */
export function parseDay(input: unknown, now: number, tz: string): string | null {
  if (typeof input !== 'string' || !namesADay(input)) return null;
  // the last minute of the day, so that today is still ahead
  const at = parseArrival(`${input.trim()} 23:59`, now, tz);
  return at === null ? null : dateKey(localParts(at, tz));
}

/** The text says which day (a date, a weekday, today, tomorrow, "in 3 days"), not only a time: a time alone is not a day. */
function namesADay(input: string): boolean {
  const text = input.trim().toLowerCase();
  if (/\d{1,4}[.\-/]\d{1,2}/.test(text)) return true;
  const rel = /(?:\b(?:in|over|om)\b|\+)\s*\d{1,3}\s*([a-zæøå]+)/.exec(text);
  if (rel && DAY_UNITS.has(rel[1])) return true;
  return (text.match(/[a-zæøå]+/g) ?? []).some((w) => w in WEEKDAY_WORDS || TODAY.has(w) || TOMORROW.has(w) || DAY_AFTER.has(w));
}

/**
 * The settings page and the widget set another day's calendar with `{ date: "2026-12-03", day: 6 }` (`day` is the weekday
 * whose calendar applies, 0 = Sunday) or `{ date, day: null }` to use the normal calendar again. Returns the date and day, or
 * `invalid` with the text when it cannot be read.
 */
export function dayCalendarFromBody(body: unknown, now: number, tz: string): { date: string; day: number | null } | { invalid: string } {
  const b = body as { date?: unknown; day?: unknown } | null;
  const date = parseDay(b?.date, now, tz);
  if (date === null) return { invalid: String(b?.date ?? '') };
  if (b?.day === null || b?.day === undefined || b.day === '') return { date, day: null };
  const day = Number(b.day);
  return Number.isInteger(day) && day >= 0 && day <= 6 ? { date, day } : { invalid: String(b.day) };
}

/**
 * Which rooms preheat for an expected arrival. Rooms that follow the house do. A room for specific people does only when the
 * arrival is for one of them (the arrival names a person); without a name it is not known who is coming, so the room keeps
 * to its own schedule. A room for at least N people (one arrival does not say how many come) and a motion room (it is
 * warmed by someone walking in) are left out, and so is "Always on", which has no preheat at all.
 */
export function arrivalAppliesTo(rule: PresenceRule, personId: string | null): boolean {
  if (rule.type === 'house') return true;
  if (rule.type === 'people') return personId !== null && rule.personIds.includes(personId);
  return false;
}

/**
 * Whether a room is held at Holiday by an arrival date: somebody it follows has been lifted to Holiday by it. (A room for
 * specific people follows those people; the other rooms follow the house, which is the most present of everybody.)
 */
export function heldByArrival(rule: PresenceRule, persons: PersonState[]): boolean {
  if (rule.type === 'always') return false;
  const lifted = persons.filter((p) => p.byArrival);
  if (rule.type === 'people') return lifted.some((p) => rule.personIds.includes(p.id));
  return lifted.length > 0;
}

/**
 * The settings page and the dashboard widget set the arrival with the same body: `{ when: "2026-12-20T18:00", person: "p1" }`
 * (`when` is what a date-and-time field gives, or any text `parseArrival` reads; `person` is optional and names who is coming)
 * or `{ when: null }` to forget it. Returns the instant (null when it was cleared) and the person, or `invalid` with the text
 * when it cannot be read.
 */
export function arrivalFromBody(body: unknown, now: number, tz: string): { at: number | null; personId: string | null } | { invalid: string } {
  const b = body as { when?: unknown; person?: unknown } | null;
  const personId = typeof b?.person === 'string' && b.person.trim() !== '' ? b.person.trim() : null;
  const when = b?.when;
  if (when === null || when === undefined || (typeof when === 'string' && when.trim() === '')) return { at: null, personId: null };
  const at = parseArrival(when, now, tz);
  return at === null ? { invalid: String(when) } : { at, personId };
}

/** "Fri 20 Dec, 18:00" in the language and time zone of the Homey. */
export function describeArrival(at: number, lang: Lang, tz: string): string {
  return new Intl.DateTimeFormat(localeOf(lang), { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}
