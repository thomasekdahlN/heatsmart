import { ValveExerciseSettings } from '../types';

/**
 * Valve exercise for water-heated rooms (floor heating and radiators). A valve and its actuator that stand still for weeks (all
 * summer) can seize: the pin sticks and the room no longer gets heat in the autumn, or the valve stays open. Moving it now and
 * then keeps it free.
 *
 * It only runs when it is needed: when the room's heat has not been on for `days` days (7 by default). In the heating season
 * the thermostat opens the valve many times a day, so it never runs; in summer, or in a room that is kept cool, it does. Then
 * HeatSmart asks the room for a high temperature for 15 minutes, so the thermostat calls for heat and the actuator opens the
 * valve all the way, and then goes back to what the room should have. It runs on Holiday too (a summer holiday is when a valve
 * stands still longest). Not while a window is open, a temperature set by hand is in force, or the power guard holds the room
 * back: then it waits and tries again later that day.
 */

/** How long the valve is held open: a thermal actuator needs 3 to 5 minutes to open fully, and as long to close again. */
export const EXERCISE_MINUTES = 15;
/** Not started after this hour (local), so a postponed exercise does not run in the night. */
export const EXERCISE_LAST_HOUR = 22;
/** Asked for during the exercise: well above the room and the floor, so any thermostat calls for heat; the device's own maximum limits it. */
export const EXERCISE_MIN_TARGET = 28;
export const EXERCISE_ABOVE_ROOM = 3;

export const VALVE_EXERCISE_DEFAULTS: ValveExerciseSettings = { enabled: true, days: 7, hour: 11 };
export const VALVE_EXERCISE_DAYS_MIN = 3;
export const VALVE_EXERCISE_DAYS_MAX = 30;
/** The hour it may start from: at the latest 21, so a day has an hour left to run it in. */
export const VALVE_EXERCISE_HOUR_MAX = EXERCISE_LAST_HOUR - 1;

/** The temperature the room is asked for while its valve is exercised. */
export function exerciseTarget(roomTemp: number | null): number {
  return Math.max(EXERCISE_MIN_TARGET, Math.ceil((roomTemp ?? 0) + EXERCISE_ABOVE_ROOM));
}

/** What keeps an exercise from starting (or stops one that runs); null when nothing does. */
export type ExerciseBlock = 'window' | 'manual' | 'shed';

export function exerciseBlock(o: { window: boolean; manual: boolean; shed: boolean }): ExerciseBlock | null {
  if (o.window) return 'window';
  if (o.manual) return 'manual';
  if (o.shed) return 'shed';
  return null;
}

/**
 * Is it time to exercise this room's valve? `lastMoved` is when the valve was last known to open (the heat on, or the last
 * exercise); null when nothing is known yet (a new room: it is not exercised before it has been watched for `days` days).
 */
export function exerciseDue(s: ValveExerciseSettings, localHour: number, now: number, lastMoved: number | null): boolean {
  if (lastMoved === null || !exerciseHours(s, localHour)) return false;
  return now - lastMoved >= s.days * 86400000;
}

/** Is this an hour an exercise may start in (from the hour set until 22)? */
export function exerciseHours(s: ValveExerciseSettings, localHour: number): boolean {
  return s.enabled && localHour >= s.hour && localHour < EXERCISE_LAST_HOUR;
}
