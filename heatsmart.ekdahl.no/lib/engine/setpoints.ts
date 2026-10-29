import { localParts } from '../time';
import { TempCalendar, ZoneConfig } from '../types';

/** The calendar a day of the week (0 = Sunday) uses; a day that no calendar claims uses the first one. */
export function calendarForDay(zone: ZoneConfig, weekday: number): TempCalendar {
  const calendars = zone.setpoints.calendars;
  return calendars.find((c) => c.days.includes(weekday)) ?? calendars[0];
}

/** The wanted Home temperature of a room at an instant (the calendar of that weekday, by local hour). */
export function homeSetpointAt(zone: ZoneConfig, ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return calendarForDay(zone, p.weekday).temps[p.hour];
}
