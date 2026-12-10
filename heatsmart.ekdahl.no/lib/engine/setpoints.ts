import { dateKey, localParts } from '../time';
import { TempCalendar, ZoneConfig } from '../types';

/**
 * Days the house uses another day's calendar: local date ("YYYY-MM-DD") → the weekday (0 = Sunday) whose calendar applies.
 * A holiday at home on a Wednesday can use the Saturday calendar for that one day; the week is back to normal at midnight.
 */
export type DayCalendars = Record<string, number>;

/** The calendar a day of the week (0 = Sunday) uses; a day that no calendar claims uses the first one. */
export function calendarForDay(zone: ZoneConfig, weekday: number): TempCalendar {
  const calendars = zone.setpoints.calendars;
  return calendars.find((c) => c.days.includes(weekday)) ?? calendars[0];
}

/** The weekday whose calendar applies at an instant: the day itself, or the one the house was told to use that date. */
export function calendarWeekdayAt(ms: number, tz: string, dayCalendars?: DayCalendars | null): number {
  const p = localParts(ms, tz);
  return dayCalendars?.[dateKey(p)] ?? p.weekday;
}

/** The wanted Home temperature of a room at an instant (the calendar of that weekday, or of the day chosen for that date, by local hour). */
export function homeSetpointAt(zone: ZoneConfig, ms: number, tz: string, dayCalendars?: DayCalendars | null): number {
  const p = localParts(ms, tz);
  return calendarForDay(zone, dayCalendars?.[dateKey(p)] ?? p.weekday).temps[p.hour];
}
