/**
 * The room model that preheating and learning share:
 *
 *   dT/dt = H · u − k · (T − Tout)
 *
 * T = actual room temperature, Tout = outdoor temperature, u = 1 while the room is being heated (0 otherwise),
 * H = how fast the room warms (°C/h) at full heating when it is as warm as outside, k = how fast it loses heat (1/h).
 * The wanted temperature decides u (the thermostat heats when the room is below it).
 */
export interface RoomModel {
  k: number;
  H: number;
}

const LN = Math.log(20 / 18);

/** Hours to lose 2 °C (20 → 18 °C) with 0 °C outside and no heating, from k. */
export function coastHoursFromK(k: number): number {
  return LN / k;
}

export function kFromCoastHours(hours: number): number {
  return LN / Math.max(0.5, hours);
}

/** Hours to gain 2 °C (18 → 20 °C) with 0 °C outside, from the model; null if the room cannot get there. */
export function heatUpHoursFrom(model: RoomModel): number | null {
  const { H, k } = model;
  if (H <= 20 * k * 1.001) return null;
  return Math.log((H - 18 * k) / (H - 20 * k)) / k;
}

/** The model's H that gives a wanted heat-up time (hours for 18 → 20 °C at 0 °C outside) for a given k. */
export function heatGainFromHeatUpHours(heatUpHours: number, k: number): number {
  const e = Math.exp(k * Math.max(0.1, heatUpHours));
  return (k * (20 * e - 18)) / (e - 1);
}

/** Hours to warm from t0 to target with outdoor temperature tout; 0 if already there, null if it can never get there. */
export function hoursToReach(model: RoomModel, t0: number, target: number, tout: number): number | null {
  if (target <= t0) return 0;
  const a = model.H - model.k * (t0 - tout);
  const b = model.H - model.k * (target - tout);
  if (b <= 0.02 || a <= b) return null;
  return Math.log(a / b) / model.k;
}
