import { describeArrival } from './arrival';
import { localParts } from './time';
import type { Director } from './Director';
import { localeOf, uiStrings, weekdayName } from './i18n';
import { Lang, Mode, ZoneModeChoice, ZoneState } from './types';

/** The few texts a widget page needs: the ones whose key starts with one of the prefixes. */
export function widgetStrings(lang: Lang, prefixes: string[]): Record<string, string> {
  const all = uiStrings(lang);
  const out: Record<string, string> = {};
  for (const k of Object.keys(all)) if (prefixes.some((p) => k.startsWith(p))) out[k] = all[k];
  return out;
}

export const HOUSE_CHOICES = ['auto', 'home', 'away', 'trip', 'holiday'] as const;
export const ROOM_CHOICES = ['auto', 'home', 'away', 'trip', 'holiday', 'boost'] as const;

export interface HouseWidget {
  mode: Mode;
  /** the mode was chosen by hand (the filled button); otherwise the people decide (Auto) */
  forced: boolean;
  reason: string;
  /** `home`, and when they were last seen (now for somebody who is home) */
  persons: Array<{ id: string; name: string; home: boolean; lastSeen: number }>;
  strings: Record<string, string>;
}

/** What the "House" widget shows: the house mode, who is home and when they were last seen. */
export function houseWidget(director: Director, lang: Lang, now: number): HouseWidget {
  const h = director.getStatus().house;
  return {
    mode: h.mode,
    forced: h.forced,
    reason: h.reason,
    // last seen: now while the person is home, otherwise when they left (or, if that is not known, when the state began)
    persons: h.persons.filter((p) => !p.unresolved).map((p) => ({ id: p.id, name: p.name, home: p.present === true || p.state === 'home', lastSeen: p.present === true || p.state === 'home' ? now : (p.leftAt ?? p.since) })),
    strings: widgetStrings(lang, ['ui.mode.', 'ui.ago', 'ui.seenNow', 'ui.lastSeen']),
  };
}

export interface ArrivalWidget {
  arrival: { at: number | null; text: string; personId: string | null };
  /** who can be named as the one coming home */
  persons: Array<{ id: string; name: string }>;
  /** today in the Homey time zone (YYYY-MM-DD) and the language of the dates: the page lists the days from here */
  today: string;
  locale: string;
  strings: Record<string, string>;
}

/** Today (YYYY-MM-DD) in the Homey time zone. */
function todayKey(now: number, tz: string): string {
  const d = localParts(now, tz);
  return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

/** What the "Coming home" widget shows: the arrival that has been given, and what it needs to give a new one. */
export function arrivalWidget(director: Director, lang: Lang, tz: string, now: number): ArrivalWidget {
  const h = director.getStatus().house;
  const at = h.expectedArrival !== null && h.expectedArrival > now ? h.expectedArrival : null;
  return {
    arrival: { at, text: at === null ? '' : describeArrival(at, lang, tz), personId: at === null ? null : h.expectedArrivalPerson },
    persons: h.persons.filter((p) => !p.unresolved).map((p) => ({ id: p.id, name: p.name })),
    today: todayKey(now, tz),
    locale: localeOf(lang),
    strings: widgetStrings(lang, ['ui.arrival.']),
  };
}

export interface DayCalendarWidget {
  /** today in the Homey time zone (YYYY-MM-DD), and its own day of the week (0 = Sunday) */
  today: string;
  weekday: number;
  /** the calendar today uses instead of its own, or null for the normal week */
  todayDay: number | null;
  /** later dates set to another day's calendar (from a flow or the settings), so they can be seen and dropped here */
  later: Array<{ date: string; day: number }>;
  locale: string;
  /** the names of the days of the week, 0 = Sunday */
  weekdays: string[];
  strings: Record<string, string>;
}

/** What the "Today's calendar" widget shows: which day's calendar the house uses today. */
export function dayCalendarWidget(director: Director, lang: Lang, tz: string, now: number): DayCalendarWidget {
  const list = director.getStatus().house.dayCalendars;
  const today = todayKey(now, tz);
  return {
    today,
    weekday: localParts(now, tz).weekday,
    todayDay: list.find((e) => e.date === today)?.day ?? null,
    later: list.filter((e) => e.date > today).map((e) => ({ date: e.date, day: e.day })),
    locale: localeOf(lang),
    weekdays: [0, 1, 2, 3, 4, 5, 6].map((n) => weekdayName(lang, n)),
    strings: widgetStrings(lang, ['ui.dayCal.']),
  };
}

export interface RoomsWidget {
  rooms: Array<{ id: string; name: string; temp: number | null; target: number | null; state: ZoneState; stateLabel: string; reason: string; choice: ZoneModeChoice; mode: Mode | null }>;
  strings: Record<string, string>;
}

/** What the "Rooms" widget shows: every room HeatSmart controls, its temperature, what it is set to and why. */
export function roomsWidget(director: Director, lang: Lang): RoomsWidget {
  const rooms = director
    .getStatus()
    .zones.filter((z) => z.enabled && z.state !== 'disabled')
    .map((z) => ({ id: z.id, name: z.name, temp: z.roomTemp, target: z.target, state: z.state as ZoneState, stateLabel: z.stateLabel, reason: z.reasonShort, choice: z.modeChoice, mode: z.zoneMode }))
    .sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true, sensitivity: 'base' }));
  return { rooms, strings: widgetStrings(lang, ['ui.mode.', 'ui.widget.']) };
}
