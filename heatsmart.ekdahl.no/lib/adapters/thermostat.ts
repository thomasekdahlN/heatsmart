import { DEFAULT_HEATING_TYPE } from '../heatingTypes';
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
 * Suggestion only, the user confirms it in the room settings. From Homey's device class first (heater, heat pump, air
 * conditioning, radiator, fireplace), then from the thermostat: a floor thermostat that meters its own power is electric
 * floor heating, one without is a water floor; a thermostat with a fan is an air-to-air heat pump, one with a valve a
 * radiator. Anything else is taken for an electric panel heater, the most common heating in Norwegian homes.
 */
export function suggestHeatingType(capabilities: string[], deviceClass = 'thermostat'): HeatingType {
  const hasFan = capabilities.some((c) => /fan/i.test(c));
  if (deviceClass === 'airconditioning') return 'airToAir';
  // a heat pump with a fan is in the room (air-to-air); one without heats water for the floors or radiators
  if (deviceClass === 'heatpump') return hasFan ? 'airToAir' : 'hydronic';
  if (deviceClass === 'fireplace') return 'fireplace';
  if (deviceClass === 'radiator') return 'radiator';
  if (deviceClass === 'heater') return 'panel';
  if (detectFamily(capabilities) === 'floor') {
    const metersPower = capabilities.includes('measure_power') || capabilities.includes('measure_voltage');
    return metersPower ? 'electric' : 'hydronic';
  }
  if (hasFan) return 'airToAir';
  if (capabilities.some((c) => /valve/i.test(c))) return 'radiator';
  return DEFAULT_HEATING_TYPE;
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

/** Homey device classes, besides thermostats, that heat a room by a target temperature and can be offered for a room. */
const HEATING_CLASSES = new Set(['heater', 'airconditioning', 'radiator', 'fireplace']);

/**
 * A device that can control a room's temperature. Thermostats always; with `anyHeating` also heaters, radiators, fireplaces
 * and air-to-air heat pumps (the settings page offers them and the user picks). A heat pump without a fan heats water for the
 * whole house (its target may be the hot water) and is never offered; neither are water heaters (they have their own page).
 * Only thermostats are added to a room on their own when they appear, so an update never takes over a heater nobody chose.
 */
export function isThermostatCandidate(deviceClass: string, capabilities: string[], anyHeating = false): boolean {
  if (!capabilities.includes('target_temperature')) return false;
  if (deviceClass === 'thermostat') return true;
  if (!anyHeating) return false;
  if (deviceClass === 'heatpump') return capabilities.some((c) => /fan/i.test(c));
  return HEATING_CLASSES.has(deviceClass);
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
