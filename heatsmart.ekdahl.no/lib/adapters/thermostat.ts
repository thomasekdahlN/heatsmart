import { ContactKind, HeatingType } from '../types';

export type ThermostatFamily = 'virtual' | 'floor' | 'generic';

/** Detects the thermostat family from its capability ids (quirks differ between families). */
export function detectFamily(capabilities: string[]): ThermostatFamily {
  if (capabilities.includes('vt_onoff')) return 'virtual';
  if (
    capabilities.includes('thermofloor_mode') ||
    capabilities.includes('thermostat_mode_single') ||
    capabilities.includes('measure_temperature.floor')
  ) {
    return 'floor';
  }
  return 'generic';
}

/**
 * Suggestion only: hardware floor thermostats that meter their own power are electric,
 * everything else (virtual/relay thermostats) is assumed hydronic. The user confirms in setup.
 */
export function suggestHeatingType(capabilities: string[]): HeatingType {
  const metersPower = capabilities.includes('measure_power') || capabilities.includes('measure_voltage');
  return detectFamily(capabilities) === 'floor' && metersPower ? 'electric' : 'hydronic';
}

/**
 * HeatSmart's own house device, and the room devices of earlier versions (they may still exist in Homey after an update). They look like thermostats (class thermostat, target temperature), but they
 * are the output of HeatSmart and must never be offered or used as an input.
 */
export function isHeatSmartDevice(driverId: string | undefined, capabilities: string[]): boolean {
  // also the devices of the app under its old name (no.ekdahl.heatmind, capabilities heatmind_*), in case it is still installed
  const id = driverId ?? '';
  return id.includes('no.ekdahl.heatsmart') || id.includes('no.ekdahl.heatmind') || capabilities.includes('heatsmart_mode') || capabilities.includes('heatsmart_house_mode') || capabilities.includes('heatmind_mode') || capabilities.includes('heatmind_house_mode');
}

export function isThermostatCandidate(deviceClass: string, capabilities: string[]): boolean {
  return deviceClass === 'thermostat' && capabilities.includes('target_temperature');
}

export function roundToStep(value: number, min: number, max: number, step: number): number {
  const s = step > 0 ? step : 0.5;
  const rounded = Math.round(value / s) * s;
  return Math.min(max, Math.max(min, Math.round(rounded * 100) / 100));
}

/** Indoor readings of exactly ~0 are usually an unconnected sensor, not a real temperature. */
export function plausibleIndoor(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 2 && v < 45;
}

const WINDOW_WORDS = ['vindu', 'window', 'luke', 'fönster', 'fenster'];
const EXTERIOR_DOOR_WORDS = ['utgang', 'terrasse', 'balkong', 'veranda', 'skyvedør', 'skyvedor', 'sliding', 'patio', 'inngang', 'ytterdør', 'ytterdor', 'garasje', 'verandadør'];
const INTERIOR_DOOR_WORDS = ['innerdør', 'innerdor', 'inner door', 'interior door', 'indoor door'];

/** Name-based suggestion for a contact sensor; the user always confirms it. */
export function suggestContactKind(name: string): ContactKind | null {
  const n = name.toLowerCase();
  if (INTERIOR_DOOR_WORDS.some((w) => n.includes(w))) return 'interiorDoor';
  if (EXTERIOR_DOOR_WORDS.some((w) => n.includes(w))) return 'exteriorDoor';
  if (WINDOW_WORDS.some((w) => n.includes(w))) return 'window';
  if (/\b(dør|door)\b/.test(n)) return 'interiorDoor';
  return null;
}

/**
 * Best-effort "is this thermostat calling for heat right now" from the capabilities it exposes.
 * null = unknown. Used for thermal learning only.
 */
export function heatingSignal(capabilities: string[], values: Record<string, unknown>): boolean | null {
  for (const cap of ['vt_onoff', 'thermostat_state', 'thermofloor_onoff']) {
    if (capabilities.includes(cap) && typeof values[cap] === 'boolean') return values[cap] as boolean;
  }
  if (capabilities.includes('measure_power') && typeof values.measure_power === 'number' && detectFamily(capabilities) === 'floor') {
    return (values.measure_power as number) > 30;
  }
  return null;
}
