import { localParts } from '../time';
import { ZoneConfig } from '../types';

/** Saturday and Sunday use the weekend table. */
export function isWeekend(weekday: number): boolean {
  return weekday === 0 || weekday === 6;
}

/** The wanted Home temperature of a room at an instant (weekday or weekend table, by local hour). */
export function homeSetpointAt(zone: ZoneConfig, ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return (isWeekend(p.weekday) ? zone.setpoints.homeWeekend : zone.setpoints.home)[p.hour];
}
