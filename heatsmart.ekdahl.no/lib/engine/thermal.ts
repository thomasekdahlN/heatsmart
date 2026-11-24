import { coastHoursFromK, heatGainFromHeatUpHours, heatUpHoursFrom, hoursToReach, hoursToReachWithSun, kFromCoastHours, RoomModel, SolarFn } from '../learning/model';
import { HeatingType, ZoneConfig } from '../types';
import { heatingProfile, Seed } from '../heatingTypes';

/** Hours to gain and to lose 2 °C for this kind of heating, until the room has been learned. */
export function thermalSeed(heatingType: HeatingType): Seed {
  return heatingProfile(heatingType).seed;
}

/** The room model (see learning/model.ts) plus the two numbers people recognise: hours to gain / lose 2 °C. */
export interface ThermalParams extends Seed {
  k: number;
  H: number;
  /** warming per kW/m² of sunlight (°C/h), 0 until it has been learned */
  S: number;
}

export interface LearnedThermal {
  k: number | null;
  H: number | null;
  S?: number | null;
}

/** The starting values of the heating type as a model. */
export function seedModel(heatingType: HeatingType): RoomModel {
  const seed = thermalSeed(heatingType);
  const k = kFromCoastHours(seed.coastHours);
  return { k, H: heatGainFromHeatUpHours(seed.heatUpHours, k) };
}

/** The learned model, or the thermal storage choice until there is enough data. */
export function zoneThermal(zone: ZoneConfig, learned?: LearnedThermal | null): ThermalParams {
  const seed = seedModel(zone.heatingType);
  const k = learned?.k ?? seed.k;
  const H = learned?.H ?? seed.H;
  return { k, H, S: learned?.S ?? 0, coastHours: coastHoursFromK(k), heatUpHours: heatUpHoursFrom({ k, H }) ?? 24 };
}

/**
 * How long before an arrival the room must start heating, in ms: the time the room model needs to take the room from its
 * actual temperature to the wanted one with today's outdoor temperature, plus 10 % and 15 minutes of margin.
 */
export function preheatLeadMs(zone: ZoneConfig, roomTemp: number, wantedTemp: number, outdoor: number | null, thermal?: ThermalParams, sun?: { solar: SolarFn; nowMs: number }): number {
  if (wantedTemp - roomTemp <= 0.2) return 0;
  const m = thermal ?? zoneThermal(zone);
  // with a forecast and a learned sun term the room is simulated hour by hour, so sunshine on the way shortens the lead
  // (the simulation stops at 12 hours: when it does not get there, the plain model tells "longer than that" from "never")
  const hours = (sun && m.S > 0 ? hoursToReachWithSun(m, roomTemp, wantedTemp, outdoor ?? 5, sun.nowMs, sun.solar) : null) ?? hoursToReach(m, roomTemp, wantedTemp, outdoor ?? 5);
  // When the model says the room never gets there (a cold day, or a learned model that is too pessimistic), the lead is the
  // room's preset heat-up rate (hours per 2 °C; the model's own is the 24 h placeholder when it cannot reach) times the size
  // of the step, not a flat 12 hours: a 0.5 °C step must not start the night before
  const fallback = Math.max(0.25, (wantedTemp - roomTemp) / 2) * thermalSeed(zone.heatingType).heatUpHours;
  const capped = Math.min(12, hours === null ? fallback : hours);
  return Math.round(capped * 3600000 * 1.1) + 15 * 60000;
}

/**
 * How long a room may take to get back from the short away level when nobody has said when they are coming home (work,
 * school: back the same day, at a time that varies). With a known arrival the preheat starts early instead and no limit is needed.
 */
export const RECOVERY_HOURS = 4;

/**
 * The deepest setback (°C below the wanted temperature, in steps of 0.5) the room can recover from within `hours` at full
 * heating with this outdoor temperature. A slow room (a water floor) gets a shallow one, a quick room (electric) a deep one.
 * With the outdoor temperature unknown 5 °C is assumed.
 */
export function maxSetbackC(zone: ZoneConfig, wanted: number, outdoor: number | null, thermal?: ThermalParams, hours = RECOVERY_HOURS): number {
  const m = thermal ?? zoneThermal(zone);
  let best = 0;
  for (let d = 0.5; d <= 15; d += 0.5) {
    const h = hoursToReach(m, wanted - d, wanted, outdoor ?? 5);
    if (h === null || h > hours) break;
    best = d;
  }
  return best;
}
