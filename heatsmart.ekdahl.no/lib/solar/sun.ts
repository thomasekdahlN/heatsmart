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

/** How much of the ground's light is reflected: 0.2 for grass, earth and asphalt (what Open-Meteo assumes too). */
export const GROUND_ALBEDO = 0.2;
/** Snow reflects far more: fresh snow about 0.8, old and wet snow 0.5-0.7. */
export const SNOW_ALBEDO = 0.6;
/** Snow on the ground from this depth (cm) counts as snow cover. */
export const SNOW_COVER_CM = 3;

/** The ground's reflectance for a snow depth in cm (unknown = no snow). */
export function albedoFor(snowCm: number | null | undefined): number {
  return typeof snowCm === 'number' && snowCm >= SNOW_COVER_CM ? SNOW_ALBEDO : GROUND_ALBEDO;
}

/**
 * Below these elevations the direct beam is mostly hidden by terrain, trees and houses, and the forecast's direct light at a
 * grazing sun is uncertain: from 1° to 5° it fades in.
 */
const LOW_SUN_FROM = 1;
const LOW_SUN_FULL = 5;

/**
 * Sunlight (W/m²) on a vertical window facing `facingDeg`, the isotropic model: the direct beam that hits the glass at an angle
 * (direct normal irradiance × cos of the angle, faded in for a sun just above the horizon), half of the sky's diffuse light,
 * and half of the light the ground reflects (the albedo times the light on the ground; with snow this is a large part of what
 * a window gets in winter, also one facing north).
 */
export function verticalIrradiance(dni: number, diffuse: number, elevationDeg: number, azimuthDeg: number, facingDeg: number, albedo = GROUND_ALBEDO): number {
  const lowSun = Math.min(1, Math.max(0, (elevationDeg - LOW_SUN_FROM) / (LOW_SUN_FULL - LOW_SUN_FROM)));
  const beam = Math.max(0, dni);
  const sky = Math.max(0, diffuse);
  const direct = elevationDeg > 0 ? beam * lowSun * Math.max(0, Math.cos(elevationDeg * RAD) * Math.cos((azimuthDeg - facingDeg) * RAD)) : 0;
  const onGround = (elevationDeg > 0 ? beam * Math.sin(elevationDeg * RAD) : 0) + sky;
  return Math.max(0, direct + 0.5 * sky + 0.5 * albedo * onGround);
}
