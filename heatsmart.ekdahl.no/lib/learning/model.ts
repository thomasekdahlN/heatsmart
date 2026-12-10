/**
 * The room model that preheating and learning share:
 *
 *   dT/dt = H · u − k · (T − Tout) + S · sun
 *
 * T = actual room temperature, Tout = outdoor temperature, u = 1 while the room is being heated (0 otherwise),
 * H = how fast the room warms (°C/h) at full heating when it is as warm as outside, k = how fast it loses heat (1/h).
 * sun = sunlight on the room's windows in kW/m² (0 without sun or when the room has no direction), S = how much a
 * kW/m² of sunlight warms this room (°C/h). The wanted temperature decides u (the thermostat heats when the room is below it).
 */
export interface RoomModel {
  k: number;
  H: number;
  /** °C per hour per kW/m² of sunlight on the windows; 0 or missing = the sun is not part of the model */
  S?: number;
}

/** Sunlight on the room's windows at a time (kW/m²); null = no forecast for that time. */
export type SolarFn = (tMs: number) => number | null;

const STEP_H = 5 / 60;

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

/**
 * Hours to warm from t0 to target with the heat on, when the sun helps (5-minute steps, at most `maxHours`);
 * null if it does not get there.
 */
export function hoursToReachWithSun(model: RoomModel, t0: number, target: number, tout: number, startMs: number, solar: SolarFn, maxHours = 48): number | null {
  if (target <= t0) return 0;
  const S = model.S ?? 0;
  let T = t0;
  for (let i = 0; i < Math.round(maxHours / STEP_H); i++) {
    const g = solar(startMs + i * STEP_H * 3600000) ?? 0;
    T += (model.H - model.k * (T - tout) + S * g) * STEP_H;
    if (T >= target) return (i + 1) * STEP_H;
  }
  return null;
}

/** The highest temperature the room reaches in the next `hours` hours with the heat off: only the sun and the cold act on it. */
export function freeRunPeak(model: RoomModel, t0: number, tout: number, startMs: number, hours: number, solar: SolarFn): number {
  const S = model.S ?? 0;
  let T = t0;
  let peak = t0;
  for (let i = 0; i < Math.round(hours / STEP_H); i++) {
    const g = solar(startMs + i * STEP_H * 3600000) ?? 0;
    T += (-model.k * (T - tout) + S * g) * STEP_H;
    if (T > peak) peak = T;
  }
  return peak;
}
