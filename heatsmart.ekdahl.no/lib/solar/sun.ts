/**
 * Where the sun is, and how much of the sunlight reaches a window.
 * Directions are compass degrees: 0 north, 90 east, 180 south, 270 west.
 */
export type Facing = 'none' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export const FACINGS: Facing[] = ['none', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

const DEGREES: Record<Exclude<Facing, 'none'>, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };

/** Compass degrees a room's windows face, or null when no direction is chosen. */
export function facingDegrees(f: Facing | undefined): number | null {
  return f && f !== 'none' ? DEGREES[f] : null;
}

const RAD = Math.PI / 180;

/** Sun elevation above the horizon and azimuth (clockwise from north), in degrees (NOAA's simple solar position). */
export function sunPosition(tMs: number, lat: number, lon: number): { elevation: number; azimuth: number } {
  const jd = tMs / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  const ha = (((gmst + lon) * RAD - ra) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  const phi = lat * RAD;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(ha) * Math.cos(decl), Math.cos(phi) * Math.sin(decl) - Math.sin(phi) * Math.cos(decl) * Math.cos(ha));
  return { elevation: el / RAD, azimuth: ((az / RAD) % 360 + 360) % 360 };
}

/**
 * Sunlight (W/m²) on a vertical window facing `facingDeg`: the direct beam that hits the glass at an angle
 * (direct normal irradiance × cos of the angle) plus half of the sky's diffuse light.
 */
export function verticalIrradiance(dni: number, diffuse: number, elevationDeg: number, azimuthDeg: number, facingDeg: number): number {
  const direct = elevationDeg > 0 ? dni * Math.max(0, Math.cos(elevationDeg * RAD) * Math.cos((azimuthDeg - facingDeg) * RAD)) : 0;
  return Math.max(0, direct + 0.5 * Math.max(0, diffuse));
}
