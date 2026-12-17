import { CopPoint, HeatingType, PlantType } from './types';

/**
 * What HeatSmart assumes about each kind of heating until it has learned the room (about a month of data), and for the
 * things learning does not cover: how lowering the room frees electricity, and how fast that shows on the meter.
 *
 * The numbers are starting points, not measurements. Sources (installers and manufacturers, so rough): panel heaters,
 * fan-driven air-to-air heat pumps and radiators warm a room in tens of minutes; electric floor heating in 30-90 minutes,
 * more in a screed; water floor heating in a screed or slab in 2-4 hours or more, in a wooden floor on heat spreader plates
 * much less. Only a floor stores heat worth speaking of, so the floor kinds come in two: in concrete (or tile on a screed)
 * and in a light floor. For the others, how long the room keeps its heat is the house's, and that is learned.
 */

/** hours to gain 2 °C (18 → 20 °C) and to lose 2 °C (no heating), both with 0 °C outside */
export interface Seed {
  heatUpHours: number;
  coastHours: number;
}

/**
 * How the room's heat becomes electricity at the meter:
 * - direct: 1 kWh of electricity is 1 kWh of heat (panel heaters, electric floors)
 * - plant: the water is heated by the heating plant (heat pump or boiler), divided by its COP
 * - airPump: the room's own air-to-air heat pump, divided by its COP
 * - fuel: wood, pellets or gas; lowering it frees no electricity unless the room's power is given (an electric fireplace)
 */
export type PowerKind = 'direct' | 'plant' | 'airPump' | 'fuel';

export interface HeatingProfile {
  seed: Seed;
  power: PowerKind;
  /** minutes from lowering the setpoint until the power really drops */
  lagMinutes: number;
  /** electricity (kW) while heating when nothing is measured and no heat output is given */
  defaultKw: number;
  /** heats the air directly (a heater, a heat pump, thin cables, a stove): its warm-up time has a ceiling, see maxHeatUpHours */
  quick?: boolean;
}

export const PLANT_TYPES: readonly PlantType[] = ['airToWater', 'ground', 'electricBoiler'];

/**
 * Efficiency (COP: kWh of heat per kWh of electricity) by outdoor temperature, for the plant that heats the water. Rough
 * values for floor heating at 30-35 °C flow: an air-to-water heat pump gives about 4.6 at +10 °C, 3.4 at +1, 2.6 at -8 and
 * 1.75 at -20 (manufacturer data, Daikin Altherma, and a test of a Mitsubishi Ecodan, as quoted on byggebolig.no); a
 * ground-source heat pump stays near 4 and drops a little as the borehole cools over the winter; an electric boiler is 1.
 * Higher flow temperatures (radiators) give less: the user can edit the curve.
 */
export const DEFAULT_COP_CURVES: Record<PlantType, CopPoint[]> = {
  airToWater: [
    { t: -25, cop: 1.5 },
    { t: -20, cop: 1.75 },
    { t: -15, cop: 2 },
    { t: -7, cop: 2.6 },
    { t: 2, cop: 3.6 },
    { t: 7, cop: 4.3 },
    { t: 10, cop: 4.6 },
  ],
  ground: [
    { t: -20, cop: 3.6 },
    { t: 0, cop: 3.9 },
    { t: 10, cop: 4.1 },
  ],
  electricBoiler: [{ t: 0, cop: 1 }],
};

/** An air-to-air heat pump in a room (the default of the editable curve): the same shape as air-to-water, a little lower in the cold (it heats air, not a floor). */
export const AIR_TO_AIR_COP_CURVE: CopPoint[] = [
  { t: -25, cop: 1.4 },
  { t: -20, cop: 1.7 },
  { t: -15, cop: 2 },
  { t: -7, cop: 2.6 },
  { t: 0, cop: 3.3 },
  { t: 7, cop: 4.2 },
  { t: 10, cop: 4.5 },
];

/** Outdoor temperature assumed when it is not known (as the room model does). */
const UNKNOWN_OUTDOOR = 5;

/** The COP of a curve at an outdoor temperature (linear between points, flat beyond the ends; never below 1). */
export function copAt(curve: CopPoint[], outdoor: number | null): number {
  const pts = [...curve].sort((a, b) => a.t - b.t);
  if (!pts.length) return 1;
  const t = outdoor ?? UNKNOWN_OUTDOOR;
  let v = pts[pts.length - 1].cop;
  if (t <= pts[0].t) v = pts[0].cop;
  else {
    for (let i = 1; i < pts.length; i++) {
      if (t <= pts[i].t) {
        const a = pts[i - 1];
        const b = pts[i];
        v = a.cop + ((t - a.t) / (b.t - a.t || 1)) * (b.cop - a.cop);
        break;
      }
    }
  }
  return Math.max(1, v);
}

/**
 * A room that takes at least this long to lose 2 °C (learned, or the starting value of its kind) keeps its heat: it can
 * store heat when power is cheap and coast when it is expensive, and the power guard lowers it before quicker rooms.
 */
export const STORES_HEAT_COAST_HOURS = 8;

/** The kinds in the order the settings page lists them. Electric panel heaters first: the default. */
export const HEATING_TYPES: readonly HeatingType[] = ['panel', 'electric', 'electricLight', 'airToAir', 'hydronic', 'hydronicLight', 'radiator', 'fireplace', 'other'];

export const DEFAULT_HEATING_TYPE: HeatingType = 'panel';

const PROFILES: Record<HeatingType, HeatingProfile> = {
  // electric panel heater / wall heater (panelovn): heats the air directly, quick to warm
  panel: { seed: { heatUpHours: 0.6, coastHours: 4 }, power: 'direct', lagMinutes: 1, defaultKw: 1, quick: true },
  // electric floor heating in concrete or under tile on a screed (a bathroom): the floor has to warm first, and keeps it
  electric: { seed: { heatUpHours: 1.5, coastHours: 6 }, power: 'direct', lagMinutes: 2, defaultKw: 1 },
  // electric floor heating as thin mats or cables under parquet, laminate or vinyl: quick, stores little
  electricLight: { seed: { heatUpHours: 0.75, coastHours: 2.5 }, power: 'direct', lagMinutes: 2, defaultKw: 1, quick: true },
  // air-to-air heat pump: a fan blows warm air, quick; the compressor winds down within minutes
  airToAir: { seed: { heatUpHours: 0.5, coastHours: 4 }, power: 'airPump', lagMinutes: 5, defaultKw: 0.8, quick: true },
  // water floor heating in a concrete slab or screed: slow both ways, stores the most
  hydronic: { seed: { heatUpHours: 5, coastHours: 12 }, power: 'plant', lagMinutes: 30, defaultKw: 0.4 },
  // water floor heating in a wooden floor on heat spreader plates (common in timber houses): much quicker than concrete
  hydronicLight: { seed: { heatUpHours: 2.5, coastHours: 6 }, power: 'plant', lagMinutes: 15, defaultKw: 0.4 },
  // water radiators: quicker than a floor, slower than electric (low water temperatures from a heat pump)
  radiator: { seed: { heatUpHours: 1.25, coastHours: 6 }, power: 'plant', lagMinutes: 15, defaultKw: 0.4 },
  // a fireplace or stove that Homey can control (pellets, gas or electric)
  fireplace: { seed: { heatUpHours: 0.75, coastHours: 4 }, power: 'fuel', lagMinutes: 10, defaultKw: 0, quick: true },
  // anything else: in between
  other: { seed: { heatUpHours: 1.5, coastHours: 5 }, power: 'direct', lagMinutes: 5, defaultKw: 0.5 },
};

export function isHeatingType(v: unknown): v is HeatingType {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PROFILES, v);
}

export function heatingProfile(type: HeatingType): HeatingProfile {
  return PROFILES[type] ?? PROFILES[DEFAULT_HEATING_TYPE];
}

/**
 * A quick heating type (a panel heater, an air-to-air heat pump, thin floor cables, a stove) warms the air directly, so a room
 * never really needs many times its starting warm-up time. When learning says it does, the data is misleading more often
 * than not: a heat pump that measures warm air under the ceiling and turns itself down long before the room sensor is warm
 * (and gives no sign of it, so HeatSmart takes the heat for fully on), or an open door to a cold room next to it. So for these
 * types the 2 °C warm-up (at 0 °C outside) is never planned longer than this many times the starting value.
 */
export const QUICK_HEAT_UP_CAP = 3;

/** The longest 2 °C warm-up (hours, at 0 °C outside) planned for this heating type; null = no ceiling (water, heavy floors). */
export function maxHeatUpHours(type: HeatingType): number | null {
  const p = heatingProfile(type);
  return p.quick ? p.seed.heatUpHours * QUICK_HEAT_UP_CAP : null;
}

/**
 * Rooms saved before 1.10 had a thermal storage choice (high, medium, low) next to the heating type. Only for a floor did it
 * say something the heating type does not: a floor with low storage (wood, laminate, vinyl) becomes the light-floor kind.
 */
export function migrateHeatingType(type: HeatingType, oldPreset: unknown): HeatingType {
  if (oldPreset !== 'low') return type;
  if (type === 'hydronic') return 'hydronicLight';
  if (type === 'electric') return 'electricLight';
  return type;
}

/** Order for the power guard: a room that keeps its heat long is lowered before a quick one (lower = earlier). */
export function storageComfortCost(coastHours: number): number {
  if (coastHours >= STORES_HEAT_COAST_HOURS) return 1;
  if (coastHours >= 4) return 2;
  return 3;
}

/**
 * kWh of heat per kWh of electricity for a room right now: the plant's curve for water, the built-in curve for an air-to-air
 * heat pump, both at the outdoor temperature; 1 for electric heating; null when the room's heat is not electricity at all (a
 * wood, pellet or gas fire without a given heat output).
 */
export function electricityCop(type: HeatingType, outdoor: number | null, plantCurve: CopPoint[], nominalKwGiven: boolean, airCurve: CopPoint[] = AIR_TO_AIR_COP_CURVE): number | null {
  const p = heatingProfile(type).power;
  if (p === 'plant') return copAt(plantCurve, outdoor);
  if (p === 'airPump') return copAt(airCurve, outdoor);
  if (p === 'fuel') return nominalKwGiven ? 1 : null;
  return 1;
}
