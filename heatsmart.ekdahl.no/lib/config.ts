import { AIR_TO_AIR_COP_CURVE, DEFAULT_COP_CURVES, DEFAULT_HEATING_TYPE, isHeatingType, migrateHeatingType, PLANT_TYPES } from './heatingTypes';
import { FACINGS } from './solar/sun';
import { RETENTION_DAYS_DEFAULT, RETENTION_DAYS_MAX, RETENTION_DAYS_MIN } from './learning/LearningService';
import { VALVE_EXERCISE_DAYS_MAX, VALVE_EXERCISE_DAYS_MIN, VALVE_EXERCISE_DEFAULTS, VALVE_EXERCISE_HOUR_MAX } from './engine/valveExercise';
import {
  CapacityConfig,
  ClimateConfig,
  Config,
  ContactKind,
  CopPoint,
  HeatingType,
  PersonConfig,
  PlantType,
  PresenceRule,
  PriceConfig,
  PriceZone,
  Setpoints,
  TariffStep,
  TempCalendar,
  WaterHeaterConfig,
  ZoneShedConfig,
  ScheduleEntry,
  ZoneConfig,
} from './types';

export const SETTINGS_KEYS = {
  config: 'config',
  capacity: 'capacity',
  prices: 'prices',
  savings: 'savings',
  runtime: 'runtime',
  log: 'log',
  climate: 'climate',
  solar: 'solar',
} as const;

const KINDS: ContactKind[] = ['window', 'exteriorDoor', 'interiorDoor'];
const PRICE_ZONES: PriceZone[] = ['NO1', 'NO2', 'NO3', 'NO4', 'NO5'];

/** Lede capacity steps incl. VAT, valid from 2026-05-01, in whole kroner (editable by the user). */
export function ledeTiers(): TariffStep[] {
  return [
    { fromKw: 0, toKw: 5, priceNok: 269 },
    { fromKw: 5, toKw: 10, priceNok: 459 },
    { fromKw: 10, toKw: 15, priceNok: 648 },
    { fromKw: 15, toKw: 20, priceNok: 838 },
    { fromKw: 20, toKw: 25, priceNok: 1028 },
    { fromKw: 25, toKw: 50, priceNok: 1596 },
  ];
}

/** 10 kW in the winter months (Nov-Mar), 5 kW otherwise. Index 0 = January. */
export function defaultLimits(): number[] {
  return Array.from({ length: 12 }, (_, m) => (m >= 10 || m <= 2 ? 10 : 5));
}

/** Earlier default tables, recognised so they can move to the current default once. */
function isOldDefaultLimits(limits: number[]): boolean {
  const winter = (m: number) => m >= 10 || m <= 2;
  return limits.every((v) => v === 5) || limits.every((v, m) => v === (winter(m) ? 7 : 5));
}

export function defaultCapacity(): CapacityConfig {
  return {
    enabled: false,
    meterDeviceId: null,
    plantDeviceId: null,
    limitsKw: defaultLimits(),
    defaultsVersion: 3,
    tiers: ledeTiers(),
    topDays: 3,
    bufferPct: 10,
  };
}

/**
 * Lede, private customers, incl. VAT, valid from 2026-05-01: energiledd 14.26 + forbruksavgift 8.91 + Energifondet 1.25 øre/kWh.
 * Used for "other charges" per kWh in the savings estimate.
 */
export const LEDE_OTHER_CHARGES_NOK = 0.2442;

export function defaultPrice(): PriceConfig {
  return { type: 'fixed', zone: 'NO1', vatPct: 25, fixedNokPerKwh: 0.5, otherChargesNok: LEDE_OTHER_CHARGES_NOK, defaultsVersion: 2, maxOverheatC: 1, coastDropC: 1 };
}

export function defaultShed(): ZoneShedConfig {
  return { enabled: true, priority: null, maxMinutes: 180, defaultsVersion: 2, maxDropC: 2, nominalKw: null, lagMinutes: null };
}

/** Days of the week in the order the settings show them: Monday first, Sunday last (0 = Sunday). */
export const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0];

export function defaultHomeTemps(): number[] {
  return Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 23 ? 21 : 19));
}

/** The calendars every room starts with: Monday to Friday and Saturday-Sunday. */
export function defaultCalendars(weekdays: number[] = defaultHomeTemps(), weekend: number[] = [...weekdays]): TempCalendar[] {
  return [
    { id: 'weekdays', days: [1, 2, 3, 4, 5], temps: weekdays },
    { id: 'weekend', days: [6, 0], temps: weekend },
  ];
}

/**
 * The two short away levels, in degrees below the Home calendar of the hour. They follow the calendar so the room stays close
 * to what is wanted and can come back quickly, since nobody has to say when they are home again. Away (work, school: back the
 * same day) is shallow because a room that has cooled takes hours to come back, a floor most of all; a trip (a day or two)
 * can go deeper because the arrival is usually known and the preheat has time.
 */
export const DEFAULT_AWAY_OFFSETS = { away: -1, trip: -2 } as const;
/**
 * Holiday is one fixed temperature, day and night: over a long stay away there is nothing to gain from following the calendar
 * up and down every day, only heat to lose. It is deep but stays well above frost and damp; with an arrival date the rooms are
 * warmed up in time for it.
 */
export const DEFAULT_HOLIDAY_TEMP = 16;
/** Deepest setback that can be set. */
export const MAX_AWAY_OFFSET = 15;
/** The lowest temperature HeatSmart asks any room for, unless the user lowers it. */
export const DEFAULT_ABSOLUTE_MIN_TEMP = 10;

export function defaultSetpoints(): Setpoints {
  return { calendars: defaultCalendars(), ...DEFAULT_AWAY_OFFSETS, holiday: DEFAULT_HOLIDAY_TEMP };
}

export function defaultClimate(): ClimateConfig {
  return {
    outdoorDeviceId: null,
    useForecast: true,
    curve: [
      { t: -15, offset: 0.5 },
      { t: 0, offset: 0 },
      { t: 10, offset: -0.5 },
      { t: 18, offset: -1.5 },
    ],
    seasonEnabled: true,
  };
}

export function defaultConfig(): Config {
  return {
    version: 1,
    persons: [],
    zones: [],
    waterHeaters: [defaultWaterHeater('w1')],
    presence: { defaultsVersion: 3, awayDelayHours: 0.25, tripAfterHours: 12, holidayAfterHours: 36, forcedHomeHours: 6 },
    climate: defaultClimate(),
    windows: { openDelaySec: 120, closeDelaySec: 120, setpoint: 12, defaultsVersion: 2 },
    notifications: { devices: true, windows: true, shed: true, preheat: true },
    absoluteMinTemp: DEFAULT_ABSOLUTE_MIN_TEMP,
    learningDays: RETENTION_DAYS_DEFAULT,
    valveExercise: { ...VALVE_EXERCISE_DEFAULTS },
    manualOverrideHours: 4,
    modeOverrideHours: 4,
    boostHours: 4,
    overridesVersion: 2,
    capacity: defaultCapacity(),
    price: defaultPrice(),
    savings: { plantType: 'airToWater', copCurves: defaultCurves(), airCopCurve: AIR_TO_AIR_COP_CURVE.map((p) => ({ ...p })) },
    onboarded: false,
  };
}

export function defaultWaterHeater(id: string, name = 'Water heater'): WaterHeaterConfig {
  return { id, name, deviceId: null, powerDeviceId: null, nominalKw: 2, priority: null, maxOffMinutes: 240 };
}

function tanks(raw: unknown): WaterHeaterConfig[] {
  const list = (Array.isArray(raw) ? raw : []).map(sanitizeWaterHeater).filter((w, i, all) => all.findIndex((x) => x.id === w.id) === i);
  return list.length ? list : [defaultWaterHeater('w1')];
}

function sanitizeWaterHeater(w: any, i: number): WaterHeaterConfig {
  const id = str(w?.id, `w${i}`);
  return {
    id,
    name: str(w?.name, 'Water heater'),
    deviceId: typeof w?.deviceId === 'string' && w.deviceId ? w.deviceId : null,
    powerDeviceId: typeof w?.powerDeviceId === 'string' && w.powerDeviceId ? w.powerDeviceId : null,
    nominalKw: num(w?.nominalKw, 2, 0.1, 20),
    priority: w?.priority == null || w.priority === '' ? null : num(w.priority, 1, 0, 100),
    maxOffMinutes: num(w?.maxOffMinutes, 240, 10, 1440),
  };
}

export function defaultZone(id: string, name: string, heatingType: HeatingType = DEFAULT_HEATING_TYPE): ZoneConfig {
  return {
    id,
    name,
    enabled: true,
    heatingType,
    thermostats: [],
    contacts: [],
    motionDeviceIds: [],
    tempSensorId: null,
    powerDeviceId: null,
    rule: { type: 'house' },
    setpointsVersion: 4,
    setpoints: defaultSetpoints(),
    minTemp: 10,
    maxTemp: 26,
    windowSetpoint: null,
    facing: 'none',
    shed: defaultShed(),
  };
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  // an empty or missing value is "not given", never 0 (Number('') and Number(null) are 0)
  if (typeof v !== 'number' && (typeof v !== 'string' || v.trim() === '')) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(v as T) ? (v as T) : fallback;
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function sanitizeSchedule(e: any, i: number): ScheduleEntry {
  return {
    id: str(e?.id, `s${i}`),
    enabled: bool(e?.enabled, true),
    weeks: oneOf(e?.weeks, ['every', 'odd', 'even'] as const, 'every'),
    arrivalDay: Math.round(num(e?.arrivalDay, 5, 0, 6)),
    arrivalTime: /^\d{1,2}:\d{2}$/.test(str(e?.arrivalTime)) ? str(e.arrivalTime) : '16:00',
    departureDay: Math.round(num(e?.departureDay, 0, 0, 6)),
    departureTime: /^\d{1,2}:\d{2}$/.test(str(e?.departureTime)) ? str(e.departureTime) : '18:00',
  };
}

function sanitizePerson(p: any, i: number): PersonConfig {
  const type = oneOf(p?.source?.type, ['user', 'device', 'manual'] as const, 'manual');
  const id = str(p?.id, `p${i}`);
  return {
    id,
    name: str(p?.name, id),
    // a presence device or user that has not been picked yet stays empty; only manual persons are keyed by their own id
    source: { type, id: type === 'manual' ? id : typeof p?.source?.id === 'string' ? p.source.id : '' },
    countsForHouse: true, // everyone who is added counts for the house
    schedule: Array.isArray(p?.schedule) ? p.schedule.map(sanitizeSchedule) : [],
    exceptions: Array.isArray(p?.exceptions)
      ? p.exceptions
          .filter((e: any) => /^\d{4}-\d{2}-\d{2}$/.test(str(e?.from)) && /^\d{4}-\d{2}-\d{2}$/.test(str(e?.to)))
          .map((e: any, k: number) => ({ id: str(e.id, `x${k}`), from: e.from, to: e.to, present: bool(e.present, true) }))
      : [],
  };
}

function sanitizeRule(r: any): PresenceRule {
  switch (r?.type) {
    case 'people':
      return { type: 'people', personIds: strArray(r.personIds) };
    case 'minPeople': {
      // an earlier rule that counted only among chosen people (also "all of them", moved there earlier) now follows those people
      const chosen = r.pool === 'selected' ? strArray(r.personIds) : [];
      if (chosen.length) return { type: 'people', personIds: chosen };
      return { type: 'minPeople', min: Math.round(num(r.min, 2, 1, 20)) };
    }
    case 'micro':
      return { type: 'micro', holdMinutes: Math.round(num(r.holdMinutes, 20, 1, 240)) };
    case 'always':
      return { type: 'always' };
    default:
      return { type: 'house' };
  }
}

/** Old settings stored 24 hourly values for away and holiday: they become one value (their median). */
function singleValue(raw: unknown, fallback: number, oldDefault: number, migrateDefault: boolean): number {
  let v: number;
  if (Array.isArray(raw) && raw.length > 0) {
    const nums = raw.map((x) => Number(x)).filter((x) => Number.isFinite(x)).sort((p, q) => p - q);
    v = nums.length ? nums[Math.floor(nums.length / 2)] : fallback;
    if (migrateDefault && nums.length && nums.every((x) => x === oldDefault)) v = fallback; // untouched earlier default
  } else v = typeof raw === 'number' ? raw : fallback;
  return num(v, fallback, 5, 30);
}

function sanitizeTemps(raw: unknown, fallback: number[]): number[] {
  return Array.isArray(raw) && raw.length === 24 ? raw.map((v: unknown, h: number) => num(v, fallback[h], 5, 30)) : [...fallback];
}

/**
 * The room's Home calendars. A day claimed by two calendars stays with the first; a day that nobody claims is left out (it uses the
 * first calendar when the temperature is looked up). At least one calendar always exists.
 */
function sanitizeCalendars(raw: unknown[], fallback: number[]): TempCalendar[] {
  const used = new Set<string>();
  const taken = new Set<number>();
  const out: TempCalendar[] = [];
  for (const c of raw as any[]) {
    let id = typeof c?.id === 'string' && c.id ? c.id : `cal${out.length + 1}`;
    while (used.has(id)) id += '_';
    used.add(id);
    const days = WEEK_DAYS.filter((d) => Array.isArray(c?.days) && c.days.map(Number).includes(d) && !taken.has(d));
    days.forEach((d) => taken.add(d));
    out.push({ id, days, temps: sanitizeTemps(c?.temps, out[0]?.temps ?? fallback) });
  }
  if (!out.length) return defaultCalendars(fallback);
  return out;
}

/** The average Home temperature over a week (every day counts the same; a day in no calendar uses the first calendar). */
export function averageHomeTemp(calendars: TempCalendar[]): number {
  let sum = 0;
  for (const day of WEEK_DAYS) {
    const c = calendars.find((x) => x.days.includes(day)) ?? calendars[0];
    sum += c.temps.reduce((a, b) => a + b, 0) / c.temps.length;
  }
  return sum / WEEK_DAYS.length;
}

const roundHalf = (n: number) => Math.round(n * 2) / 2;

/** A setback in degrees below the Home calendar: 0 or negative. A positive number is read as the same number below. */
function offsetValue(raw: unknown, fallback: number): number {
  const v = num(raw, fallback, -MAX_AWAY_OFFSET, MAX_AWAY_OFFSET);
  return v > 0 ? -v : v;
}

function sanitizeSetpoints(s: any, version?: number): Setpoints {
  const d = defaultSetpoints();
  let calendars: TempCalendar[];
  if (Array.isArray(s?.calendars) && s.calendars.length) calendars = sanitizeCalendars(s.calendars, d.calendars[0].temps);
  else {
    // the earlier settings: a weekday table (home) and a weekend table (homeWeekend; a copy of home in even older settings)
    const weekdays = sanitizeTemps(s?.home, d.calendars[0].temps);
    calendars = defaultCalendars(weekdays, sanitizeTemps(s?.homeWeekend, weekdays));
  }
  const reference = averageHomeTemp(calendars);
  if (version !== undefined && version >= 4) return { calendars, away: offsetValue(s?.away, d.away), trip: offsetValue(s?.trip, d.trip), holiday: holidayTemp(s?.holiday) };
  const legacy = !(version !== undefined && version >= 3) && (s?.away !== undefined || s?.holiday !== undefined);
  // 3: all three levels were degrees below the Home calendar. Holiday becomes the temperature that gave on average (the
  // calendar's weekly average plus the setback), to the half degree; the user can adjust it from there.
  if (!legacy) {
    const holiday = s?.holiday === undefined ? d.holiday : holidayTemp(roundHalf(reference + offsetValue(s.holiday, -4)));
    return { calendars, away: offsetValue(s?.away, d.away), trip: offsetValue(s?.trip, d.trip), holiday };
  }
  // Before 3, away and holiday were absolute temperatures (earlier still, 24 hourly ones). Away becomes degrees below the Home
  // calendar, measured against its weekly average, so the room is held at about the same temperatures as before; holiday
  // stays the temperature it was. Untouched earlier defaults (away 18, holiday 14, later 17 and 12) are converted like any
  // other value. The trip level is new: it gets the middle of the two.
  const migrate = !(version !== undefined && version >= 2);
  const awayTemp = singleValue(s?.away, 17, 18, migrate);
  const holiday = holidayTemp(roundHalf(singleValue(s?.holiday, 12, 14, migrate)));
  const away = Math.min(0, roundHalf(awayTemp - reference));
  return {
    calendars,
    away: offsetValue(away, d.away),
    trip: offsetValue(Math.min(0, roundHalf((away + Math.min(0, holiday - reference)) / 2)), d.trip),
    holiday,
  };
}

/** The fixed Holiday temperature, °C. */
function holidayTemp(raw: unknown): number {
  return num(raw, DEFAULT_HOLIDAY_TEMP, 5, 25);
}

/**
 * The heat pump and its COP curve. Before 1.11 there was one COP number (default 3): a number that was changed is kept as a
 * flat curve (what the user chose), the untouched default becomes the curve of an air-to-water heat pump.
 */
function sanitizeCurve(raw: any): CopPoint[] {
  return Array.isArray(raw)
    ? raw
        .filter((p: any) => p && typeof p === 'object')
        .map((p: any) => ({ t: num(p.t, 0, -40, 40), cop: num(p.cop, 3, 1, 8) }))
        .sort((a: CopPoint, b: CopPoint) => a.t - b.t)
    : [];
}

function defaultCurves(): Record<PlantType, CopPoint[]> {
  return { airToWater: DEFAULT_COP_CURVES.airToWater.map((p) => ({ ...p })), ground: DEFAULT_COP_CURVES.ground.map((p) => ({ ...p })), electricBoiler: DEFAULT_COP_CURVES.electricBoiler.map((p) => ({ ...p })) };
}

/** Each kind of plant keeps its own curve. 1.11 saved one curve (copCurve) for the chosen plant, and before that one number (copHydronic): both go to the chosen plant. */
function sanitizeSavings(raw: any): Config['savings'] {
  const plantType = PLANT_TYPES.includes(raw?.plantType) ? (raw.plantType as PlantType) : 'airToWater';
  const airCopCurve = sanitizeCurve(raw?.airCopCurve);
  const copCurves = defaultCurves();
  for (const t of PLANT_TYPES) {
    const c = sanitizeCurve(raw?.copCurves?.[t]);
    if (c.length) copCurves[t] = c;
  }
  const single = sanitizeCurve(raw?.copCurve);
  const old = typeof raw?.copHydronic === 'number' && Number.isFinite(raw.copHydronic) ? Math.min(8, Math.max(1, raw.copHydronic)) : null;
  if (single.length) copCurves[plantType] = single;
  else if (old !== null && Math.abs(old - 3) > 0.01) copCurves[plantType] = [{ t: 0, cop: old }];
  return { plantType, copCurves, airCopCurve: airCopCurve.length ? airCopCurve : AIR_TO_AIR_COP_CURVE.map((p) => ({ ...p })) };
}

export function sanitizeZone(z: any): ZoneConfig {
  const id = str(z?.id);
  // the thermal storage choice of earlier versions lives on only in the floor kinds (see migrateHeatingType)
  const heatingType = migrateHeatingType(isHeatingType(z?.heatingType) ? z.heatingType : DEFAULT_HEATING_TYPE, z?.preset);
  const base = defaultZone(id, str(z?.name, id), heatingType);
  const minTemp = num(z?.minTemp, base.minTemp, 5, 25);
  const maxTemp = Math.max(minTemp, num(z?.maxTemp, base.maxTemp, 10, 30));
  return {
    ...base,
    enabled: bool(z?.enabled, true),
    thermostats: Array.isArray(z?.thermostats)
      ? z.thermostats
          .filter((t: any) => typeof t?.deviceId === 'string')
          .map((t: any) => ({
            deviceId: t.deviceId,
            enabled: bool(t.enabled, true),
          }))
      : [],
    contacts: Array.isArray(z?.contacts)
      ? z.contacts
          .filter((c: any) => typeof c?.deviceId === 'string')
          .map((c: any) => ({ deviceId: c.deviceId, kind: oneOf(c.kind, KINDS, 'window') }))
      : [],
    motionDeviceIds: strArray(z?.motionDeviceIds),
    tempSensorId: typeof z?.tempSensorId === 'string' && z.tempSensorId ? z.tempSensorId : null,
    powerDeviceId: typeof z?.powerDeviceId === 'string' && z.powerDeviceId ? z.powerDeviceId : null,
    rule: sanitizeRule(z?.rule),
    setpointsVersion: 4,
    setpoints: sanitizeSetpoints(z?.setpoints, z?.setpointsVersion),
    minTemp,
    maxTemp,
    windowSetpoint: z?.windowSetpoint == null ? null : num(z.windowSetpoint, 12, 5, 25),
    facing: oneOf(z?.facing, FACINGS, 'none'),
    shed: {
      enabled: bool(z?.shed?.enabled, true),
      priority: z?.shed?.priority == null ? null : num(z.shed.priority, 1, 0, 100),
      // the old default of 120 minutes becomes 180 once; a value you chose yourself stays
      maxMinutes: (() => {
        const m = num(z?.shed?.maxMinutes, 180, 10, 480);
        return !(z?.shed?.defaultsVersion >= 2) && m === 120 ? 180 : m;
      })(),
      defaultsVersion: 2,
      maxDropC: num(z?.shed?.maxDropC, 2, 0.5, 6),
      nominalKw: z?.shed?.nominalKw == null ? null : num(z.shed.nominalKw, 1, 0.1, 20),
      lagMinutes: z?.shed?.lagMinutes == null ? null : num(z.shed.lagMinutes, 20, 0, 180),
    },
  };
}

function sanitizeTiers(raw: any): TariffStep[] {
  if (!Array.isArray(raw)) return ledeTiers();
  const tiers = raw
    .map((t: any) => ({
      fromKw: num(t?.fromKw, 0, 0, 1000),
      toKw: t?.toKw === null || t?.toKw === '' || t?.toKw === undefined ? null : num(t.toKw, 5, 0, 1000),
      priceNok: Math.round(num(t?.priceNok, 0, 0, 100000)), // whole kroner
    }))
    .sort((a: TariffStep, b: TariffStep) => a.fromKw - b.fromKw);
  return tiers.length ? tiers : ledeTiers();
}

function sanitizeCapacity(raw: any): CapacityConfig {
  const d = defaultCapacity();
  let limits: number[] = Array.isArray(raw?.limitsKw) && raw.limitsKw.length === 12 ? raw.limitsKw.map((v: unknown, i: number) => num(v, d.limitsKw[i], 0, 100)) : d.limitsKw;
  // one-time migration: limits that are still an earlier untouched default (all 5 kW, or 7 kW in winter) get the current one
  if (!(raw?.defaultsVersion >= 3) && isOldDefaultLimits(limits)) limits = defaultLimits();
  return {
    enabled: bool(raw?.enabled, false),
    meterDeviceId: typeof raw?.meterDeviceId === 'string' && raw.meterDeviceId ? raw.meterDeviceId : null,
    plantDeviceId: typeof raw?.plantDeviceId === 'string' && raw.plantDeviceId ? raw.plantDeviceId : null,
    limitsKw: limits,
    defaultsVersion: 3,
    tiers: sanitizeTiers(raw?.tiers),
    topDays: Math.round(num(raw?.topDays, d.topDays, 1, 10)),
    bufferPct: num(raw?.bufferPct, d.bufferPct, 0, 40),
  };
}

function sanitizePrice(raw: any): PriceConfig {
  const d = defaultPrice();
  return {
    type: oneOf(raw?.type, ['spot', 'fixed'] as const, d.type),
    zone: oneOf(raw?.zone, PRICE_ZONES, d.zone),
    vatPct: num(raw?.vatPct, d.vatPct, 0, 50),
    fixedNokPerKwh: num(raw?.fixedNokPerKwh, d.fixedNokPerKwh, 0, 20),
    // an untouched old default of 0 moves to Lede's current charges once; a value chosen by the user is kept
    otherChargesNok: !(raw?.defaultsVersion >= 2) && !raw?.otherChargesNok ? d.otherChargesNok : num(raw?.otherChargesNok, d.otherChargesNok, 0, 5),
    defaultsVersion: 2,
    maxOverheatC: num(raw?.maxOverheatC, d.maxOverheatC, 0, 3),
    coastDropC: num(raw?.coastDropC, d.coastDropC, 0, 3),
  };
}

function windowDelay(w: any, key: 'openDelaySec' | 'closeDelaySec', oldDefault: number, fallback: number, max: number): number {
  const v = num(w?.[key], fallback, 0, max);
  return !(w?.defaultsVersion >= 2) && v === oldDefault ? fallback : v;
}

/**
 * Manual temperature and boost default to 4 hours. Old settings that still hold the old untouched defaults
 * (2 hours and 2 hours) are moved to the new ones once.
 */
function overrideDurations(raw: any, d: Config) {
  // older settings counted this in minutes
  const hours = raw?.manualOverrideHours !== undefined ? raw.manualOverrideHours : raw?.manualOverrideMinutes !== undefined ? Number(raw.manualOverrideMinutes) / 60 : d.manualOverrideHours;
  let manual = num(hours, d.manualOverrideHours, 0.1, 72);
  let boost = num(raw?.boostHours, d.boostHours, 0.5, 12);
  if (!(raw?.overridesVersion >= 2)) {
    if (manual === 2) manual = d.manualOverrideHours;
    if (boost === 2) boost = d.boostHours;
  }
  return { manualOverrideHours: manual, modeOverrideHours: num(raw?.modeOverrideHours, d.modeOverrideHours, 0.5, 72), boostHours: boost, overridesVersion: 2 };
}

/**
 * How long a person who has left still counts as home. The default was 0.5 hours and is 0.25 now (Smart Presence is slow to
 * say that somebody has left, so half an hour on top was too much): an untouched 0.5 moves to 0.25 once, a value chosen by
 * the user is kept. Older settings counted minutes.
 */
function awayDelay(p: any, fallback: number): number {
  const raw = p?.awayDelayHours !== undefined ? p.awayDelayHours : p?.awayDelayMin !== undefined ? Number(p.awayDelayMin) / 60 : fallback;
  const v = num(raw, fallback, 0.05, 12);
  return !(p?.defaultsVersion >= 2) && v === 0.5 ? fallback : v;
}

/**
 * When the second and third away level begin. Earlier there were two levels and "holiday after" (12 hours) began the second:
 * that moment now begins the trip level, and holiday begins three times later (at least 36 hours), so a stay away over a
 * night is a trip and only a longer one a holiday. Holiday never comes before the trip level.
 */
function awayLevels(p: any, d: Config['presence']): { tripAfterHours: number; holidayAfterHours: number } {
  if (!(p?.defaultsVersion >= 3)) {
    const old = num(p?.holidayAfterHours, 12, 1, 720);
    return { tripAfterHours: old, holidayAfterHours: Math.min(720, Math.max(36, old * 3)) };
  }
  const trip = num(p?.tripAfterHours, d.tripAfterHours, 1, 720);
  return { tripAfterHours: trip, holidayAfterHours: Math.max(trip, num(p?.holidayAfterHours, d.holidayAfterHours, 1, 720)) };
}

/** Validates and clamps any raw object into a complete Config. Never throws. */
export function sanitizeConfig(raw: any): Config {
  const d = defaultConfig();
  const personIds = new Set<string>();
  const persons = (Array.isArray(raw?.persons) ? raw.persons : [])
    .map(sanitizePerson)
    .filter((p: PersonConfig) => (personIds.has(p.id) ? false : (personIds.add(p.id), true)));
  const zoneIds = new Set<string>();
  const zones = (Array.isArray(raw?.zones) ? raw.zones : [])
    .filter((z: any) => typeof z?.id === 'string' && z.id)
    .map(sanitizeZone)
    .filter((z: ZoneConfig) => (zoneIds.has(z.id) ? false : (zoneIds.add(z.id), true)));
  const curve = Array.isArray(raw?.climate?.curve)
    ? raw.climate.curve
        .map((p: any) => ({ t: num(p?.t, 0, -40, 40), offset: num(p?.offset, 0, -5, 3) }))
        .sort((a: any, b: any) => a.t - b.t)
    : d.climate.curve;
  return {
    version: 1,
    persons,
    zones,
    // every house has a hot water tank: there is always one entry, shown straight away (it does nothing until a switch is picked)
    waterHeaters: tanks(raw?.waterHeaters),
    presence: {
      defaultsVersion: 3,
      awayDelayHours: awayDelay(raw?.presence, d.presence.awayDelayHours),
      ...awayLevels(raw?.presence, d.presence),
      forcedHomeHours: num(raw?.presence?.forcedHomeHours, d.presence.forcedHomeHours, 0.5, 72),
    },
    climate: {
      outdoorDeviceId: typeof raw?.climate?.outdoorDeviceId === 'string' && raw.climate.outdoorDeviceId ? raw.climate.outdoorDeviceId : null,
      useForecast: bool(raw?.climate?.useForecast, true),
      curve: curve.length ? curve : d.climate.curve,
      seasonEnabled: bool(raw?.climate?.seasonEnabled, true),
    },
    windows: {
      // untouched old defaults (30 s / 60 s) move to 120 s once; own choices are kept
      openDelaySec: windowDelay(raw?.windows, 'openDelaySec', 30, d.windows.openDelaySec, 600),
      closeDelaySec: windowDelay(raw?.windows, 'closeDelaySec', 60, d.windows.closeDelaySec, 900),
      defaultsVersion: 2,
      setpoint: num(raw?.windows?.setpoint, d.windows.setpoint, 5, 20),
    },
    absoluteMinTemp: num(raw?.absoluteMinTemp, d.absoluteMinTemp, 5, 20),
    learningDays: Math.round(num(raw?.learningDays, d.learningDays, RETENTION_DAYS_MIN, RETENTION_DAYS_MAX)),
    valveExercise: {
      enabled: bool(raw?.valveExercise?.enabled, d.valveExercise.enabled),
      days: Math.round(num(raw?.valveExercise?.days, d.valveExercise.days, VALVE_EXERCISE_DAYS_MIN, VALVE_EXERCISE_DAYS_MAX)),
      hour: Math.round(num(raw?.valveExercise?.hour, d.valveExercise.hour, 0, VALVE_EXERCISE_HOUR_MAX)),
    },
    ...overrideDurations(raw, d),
    capacity: sanitizeCapacity(raw?.capacity),
    price: sanitizePrice(raw?.price),
    savings: sanitizeSavings(raw?.savings),
    notifications: {
      devices: bool(raw?.notifications?.devices, true),
      windows: bool(raw?.notifications?.windows, true),
      shed: bool(raw?.notifications?.shed, true),
      preheat: bool(raw?.notifications?.preheat, true),
    },
    onboarded: bool(raw?.onboarded, false),
  };
}
