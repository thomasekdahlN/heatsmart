import { coastHoursFromK, heatGainFromHeatUpHours, heatUpHoursFrom, hoursToReach, hoursToReachWithSun, kFromCoastHours, RoomModel, SolarFn } from '../learning/model';
import { HeatingType, ZoneConfig } from '../types';
import { heatingProfile, maxHeatUpHours, Seed } from '../heatingTypes';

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
  /**
   * how long this room's preheats have really taken against what the model said (1 = as the model, 1.5 = half as long
   * again). Learned from every preheat (see LearningService.recordPreheat); missing = 1.
   */
  factor?: number;
  /**
   * set when a quick heating type's warm-up was held at its ceiling (see maxHeatUpHours): what the room's own model and
   * preheats said (hours per 2 °C, null = it would never get there) and the ceiling used instead
   */
  capped?: { saidHours: number | null; capHours: number };
}

/**
 * The longest preheat. A water floor in concrete that has been at the holiday level for days needs a day or more to get
 * back in the cold (simulated: about 21 hours from 17 to 21 °C at -15 °C), so 12 hours was too short.
 */
export const MAX_PREHEAT_HOURS = 48;

/**
 * An air-to-air heat pump gives less heat in the cold: about 1 % per °C below 0 °C (Nordic models, for example 5.8 kW at
 * -7 °C and 5.0 kW at -20 °C), never below 70 %. The learned H is a winter average, near 0 °C, so 0 °C is 1.
 */
export function airPumpCapacity(outdoor: number): number {
  return Math.max(0.7, 1 + 0.01 * Math.min(0, outdoor));
}

/** The model as it is at this outdoor temperature: an air-to-air heat pump's heat output follows the cold. */
function atOutdoor(zone: ZoneConfig, m: ThermalParams, outdoor: number): ThermalParams {
  return heatingProfile(zone.heatingType).power === 'airPump' ? { ...m, H: m.H * airPumpCapacity(outdoor) } : m;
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

/** The learned model, or the thermal storage choice until there is enough data; `factor` is the room's preheat correction. */
export function zoneThermal(zone: ZoneConfig, learned?: LearnedThermal | null, factor = 1): ThermalParams {
  const seed = seedModel(zone.heatingType);
  const k = learned?.k ?? seed.k;
  let H = learned?.H ?? seed.H;
  let capped: ThermalParams['capped'];
  // a quick heating type is never planned slower than its ceiling: the model's warm-up, and that times what the room's
  // preheats have taken, are both held at it (the graphs and every preheat then use the same, held model)
  const cap = maxHeatUpHours(zone.heatingType);
  if (cap !== null) {
    const own = heatUpHoursFrom({ k, H });
    const said = own === null ? null : own * factor;
    if (own === null || own > cap) H = heatGainFromHeatUpHours(cap, k);
    const held = heatUpHoursFrom({ k, H }) ?? cap;
    if (held * factor > cap + 1e-6) factor = cap / held;
    if (said === null || said > cap + 1e-6) capped = { saidHours: said === null ? null : Math.round(said * 10) / 10, capHours: Math.round(cap * 100) / 100 };
  }
  return { k, H, S: learned?.S ?? 0, coastHours: coastHoursFromK(k), heatUpHours: heatUpHoursFrom({ k, H }) ?? 24, factor, ...(capped ? { capped } : {}) };
}

/**
 * The hours the room model says a preheat takes, from the actual temperature to the wanted one with today's outdoor
 * temperature: the model alone, before the room's correction factor and the margin (this is what a preheat is measured
 * against afterwards). 0 when the room is warm enough.
 */
export function preheatModelHours(zone: ZoneConfig, roomTemp: number, wantedTemp: number, outdoor: number | null, thermal?: ThermalParams, sun?: { solar: SolarFn; nowMs: number }): number {
  if (wantedTemp - roomTemp <= 0.2) return 0;
  const tout = outdoor ?? 5;
  const m = atOutdoor(zone, thermal ?? zoneThermal(zone), tout);
  // with a forecast and a learned sun term the room is simulated hour by hour, so sunshine on the way shortens the lead
  // (when the simulation does not get there, the plain model tells "longer than that" from "never")
  const hours = (sun && m.S > 0 ? hoursToReachWithSun(m, roomTemp, wantedTemp, tout, sun.nowMs, sun.solar, MAX_PREHEAT_HOURS) : null) ?? hoursToReach(m, roomTemp, wantedTemp, tout);
  // When the model says the room never gets there (a cold day, or a learned model that is too pessimistic), the lead is the
  // room's preset heat-up rate (hours per 2 °C; the model's own is the 24 h placeholder when it cannot reach) times the size
  // of the step, not the longest preheat: a 0.5 °C step must not start the night before
  const fallback = Math.max(0.25, (wantedTemp - roomTemp) / 2) * thermalSeed(zone.heatingType).heatUpHours;
  return Math.min(MAX_PREHEAT_HOURS, hours === null ? fallback : hours);
}

/**
 * How long before an arrival the room must start heating, in ms: the model's hours (above), times what this room's
 * preheats have really taken against the model, plus 10 % and 15 minutes of margin; never more than 48 hours.
 */
export function preheatLeadMs(zone: ZoneConfig, roomTemp: number, wantedTemp: number, outdoor: number | null, thermal?: ThermalParams, sun?: { solar: SolarFn; nowMs: number }): number {
  return leadFromModelHours(preheatModelHours(zone, roomTemp, wantedTemp, outdoor, thermal, sun), thermal?.factor ?? 1);
}

/** The lead time in ms from the model's hours and the room's correction factor (see preheatLeadMs); 0 when no preheat is needed. */
export function leadFromModelHours(hours: number, factor = 1): number {
  if (hours <= 0) return 0;
  const capped = Math.min(MAX_PREHEAT_HOURS, hours * factor);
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
  const tout = outdoor ?? 5;
  const m = atOutdoor(zone, thermal ?? zoneThermal(zone), tout);
  const factor = thermal?.factor ?? 1;
  let best = 0;
  for (let d = 0.5; d <= 15; d += 0.5) {
    const h = hoursToReach(m, wanted - d, wanted, tout);
    if (h === null || h * factor > hours) break;
    best = d;
  }
  return best;
}
