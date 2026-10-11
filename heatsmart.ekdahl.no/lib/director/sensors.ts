import { DeviceInfo } from '../gateway/DeviceGateway';

/** Motion that has stayed "on" longer than this is a stuck sensor. */
const MOTION_STUCK_MS = 30 * 60000;

/** When a motion sensor started saying "motion" without ever letting go, or null if it is behaving. */
export function motionStuckSince(d: DeviceInfo | undefined, now: number): number | null {
  if (!d || d.values.alarm_motion !== true) return null;
  const since = d.updated?.alarm_motion;
  return since !== undefined && now - since > MOTION_STUCK_MS ? since : null;
}
