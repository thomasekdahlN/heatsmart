import { coastHoursFromK, heatGainFromHeatUpHours, heatUpHoursFrom, hoursToReach, kFromCoastHours, RoomModel } from '../learning/model';
import { HeatingType, ThermalPreset, ZoneConfig } from '../types';

interface Seed {
  /** hours to gain 2 °C */
  heatUpHours: number;
  /** hours to lose 2 °C (outdoor ~0 °C, no heating) */
  coastHours: number;
}

const SEEDS: Record<'hydronic' | 'electric', Record<ThermalPreset, Seed>> = {
  hydronic: {
    high: { heatUpHours: 5, coastHours: 12 },
    medium: { heatUpHours: 3.5, coastHours: 8 },
    low: { heatUpHours: 2, coastHours: 4 },
  },
  electric: {
    high: { heatUpHours: 2, coastHours: 8 },
    medium: { heatUpHours: 1.5, coastHours: 5 },
    low: { heatUpHours: 0.75, coastHours: 2 },
  },
};

export function thermalSeed(preset: ThermalPreset, heatingType: HeatingType): Seed {
  return SEEDS[heatingType === 'electric' ? 'electric' : 'hydronic'][preset];
}

/** The room model (see learning/model.ts) plus the two numbers people recognise: hours to gain / lose 2 °C. */
export interface ThermalParams extends Seed {
  k: number;
  H: number;
}

export interface LearnedThermal {
  k: number | null;
  H: number | null;
}

/** The preset as a model. */
export function seedModel(preset: ThermalPreset, heatingType: HeatingType): RoomModel {
  const seed = thermalSeed(preset, heatingType);
  const k = kFromCoastHours(seed.coastHours);
  return { k, H: heatGainFromHeatUpHours(seed.heatUpHours, k) };
}

/** Pinned (user) values beat the learned model, which beats the preset. */
export function zoneThermal(zone: ZoneConfig, learned?: LearnedThermal | null): ThermalParams {
  const seed = seedModel(zone.preset, zone.heatingType);
  const k = zone.coastHours !== null ? kFromCoastHours(zone.coastHours) : learned?.k ?? seed.k;
  const H = zone.heatUpHours !== null ? heatGainFromHeatUpHours(zone.heatUpHours, k) : learned?.H ?? seed.H;
  return { k, H, coastHours: coastHoursFromK(k), heatUpHours: heatUpHoursFrom({ k, H }) ?? 24 };
}

/**
 * How long before an arrival the room must start heating, in ms: the time the room model needs to take the room from its
 * actual temperature to the wanted one with today's outdoor temperature, plus 10 % and 15 minutes of margin.
 */
export function preheatLeadMs(zone: ZoneConfig, roomTemp: number, wantedTemp: number, outdoor: number | null, thermal?: ThermalParams): number {
  if (wantedTemp - roomTemp <= 0.2) return 0;
  const m = thermal ?? zoneThermal(zone);
  const hours = hoursToReach(m, roomTemp, wantedTemp, outdoor ?? 5);
  const capped = Math.min(12, hours === null ? 12 : hours);
  return Math.round(capped * 3600000 * 1.1) + 15 * 60000;
}
