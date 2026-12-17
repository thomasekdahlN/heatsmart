import type { Facing } from './solar/sun';
export type Lang = 'en' | 'no' | 'nl';
/**
 * How long nobody has been home: `away` (a few hours: work, school), `trip` (a day or two: a weekend away, a night out) or
 * `holiday` (longer than that).
 */
export type Mode = 'home' | 'away' | 'trip' | 'holiday';
/** The modes that lower the temperature from the Home calendar. */
export type AwayMode = Exclude<Mode, 'home'>;
/**
 * The kind of heating in a room (see heatingTypes.ts): `panel` electric panel heater, `electric` electric floor heating in
 * concrete or tile, `electricLight` electric floor heating under a light floor, `airToAir` air-to-air heat pump, `hydronic`
 * water floor heating in concrete, `hydronicLight` water floor heating in a wooden floor, `radiator` water radiators,
 * `fireplace` a fireplace or stove Homey controls, `other`.
 */
export type HeatingType = 'panel' | 'electric' | 'electricLight' | 'airToAir' | 'hydronic' | 'hydronicLight' | 'radiator' | 'fireplace' | 'other';
/**
 * What heats the water for floors and radiators: an air-to-water heat pump (its efficiency falls with the cold), a ground-source
 * heat pump (nearly flat, the ground keeps its warmth) or an electric boiler (1 kWh of heat per kWh, whatever the weather).
 */
export type PlantType = 'airToWater' | 'ground' | 'electricBoiler';
/** One point of a COP curve: kWh of heat per kWh of electricity at outdoor temperature `t` (°C). */
export interface CopPoint {
  t: number;
  cop: number;
}
export type PriceZone = 'NO1' | 'NO2' | 'NO3' | 'NO4' | 'NO5';
export type PriceLevel = 'cheap' | 'normal' | 'expensive';
export type ContactKind = 'window' | 'exteriorDoor' | 'interiorDoor';
/** What the user can pick on a room device. */
export type ZoneModeChoice = 'auto' | Mode | 'boost';
/** What a room can be displaying/doing. */
export type ZoneState = Mode | 'preheat' | 'window' | 'manual' | 'boost' | 'shed' | 'always';

export interface ScheduleEntry {
  id: string;
  enabled: boolean;
  weeks: 'every' | 'odd' | 'even';
  /** 0 = Sunday .. 6 = Saturday */
  arrivalDay: number;
  arrivalTime: string;
  departureDay: number;
  departureTime: string;
}

export interface ScheduleException {
  id: string;
  /** YYYY-MM-DD, inclusive, local date */
  from: string;
  to: string;
  present: boolean;
}

export type PersonSource =
  | { type: 'user'; id: string }
  | { type: 'device'; id: string }
  | { type: 'manual'; id: string };

export interface PersonConfig {
  id: string;
  name: string;
  source: PersonSource;
  countsForHouse: boolean;
  schedule: ScheduleEntry[];
  exceptions: ScheduleException[];
}

export type PresenceRule =
  | { type: 'house' }
  | { type: 'people'; personIds: string[] }
  | { type: 'minPeople'; min: number }
  | { type: 'micro'; holdMinutes: number }
  /** Always on: the Home table of the day whoever is home, with nothing smart on top; chosen under "When should this room be heated?" */
  | { type: 'always' };

export interface ThermostatRef {
  deviceId: string;
  enabled: boolean;
}

export interface ContactRef {
  deviceId: string;
  kind: ContactKind;
}

export interface ZoneShedConfig {
  /** may HeatSmart lower this room to keep under the capacity limit */
  enabled: boolean;
  /** null = automatic ordering; otherwise a comfort cost (lower = shed earlier) */
  priority: number | null;
  maxMinutes: number;
  /** 2 = the untouched old default of 120 minutes was moved to 180 */
  defaultsVersion: number;
  maxDropC: number;
  /** heat output in kW used for the sheddable-load estimate; null = measured/default */
  nominalKw: number | null;
  /** minutes until lowering this room shows up as lower power (null = automatic from heating type) */
  lagMinutes: number | null;
}

export interface TariffStep {
  fromKw: number;
  /** null = no upper bound */
  toKw: number | null;
  priceNok: number;
}

export interface CapacityConfig {
  enabled: boolean;
  meterDeviceId: string | null;
  /** optional device whose measure_power is the heating plant (heat pump), for the sheddable estimate */
  plantDeviceId: string | null;
  /** kW limit per calendar month, index 0 = January; 0 = no limit */
  limitsKw: number[];
  /** 3 = winter months default to 10 kW (set when the defaults were last applied) */
  defaultsVersion: number;
  tiers: TariffStep[];
  /** how many of the highest daily peaks are averaged */
  topDays: number;
  /** start shedding when the projected hour mean exceeds limit × (1 − buffer) */
  bufferPct: number;
}

export interface PriceConfig {
  type: 'spot' | 'fixed';
  zone: PriceZone;
  vatPct: number;
  /** NOK per kWh incl. VAT */
  fixedNokPerKwh: number;
  /** grid energy charge, taxes etc. in NOK per kWh */
  otherChargesNok: number;
  /** 2 = other charges default to Lede's current grid energy charge and taxes */
  defaultsVersion: number;
  maxOverheatC: number;
  coastDropC: number;
}

/** One Home temperature calendar: 24 hourly temperatures (index = local hour) for the days of the week that use it. */
export interface TempCalendar {
  id: string;
  /** days of the week it applies to, 0 = Sunday ... 6 = Saturday, no day in two calendars of a room */
  days: number[];
  temps: number[];
}

/**
 * A room's temperatures: the Home calendars; for Away and Trip how many degrees below the Home calendar (at that hour) the room
 * is held (0 or negative, e.g. -2), so it can come back quickly; and for Holiday one fixed temperature (°C) that holds through
 * the day and night, so the room is not warmed up and let down again every day while nobody is there.
 */
export interface Setpoints {
  calendars: TempCalendar[];
  away: number;
  trip: number;
  /** °C, a fixed temperature (not below the Home calendar as Away and Trip) */
  holiday: number;
}

export interface ZoneConfig {
  id: string;
  name: string;
  enabled: boolean;
  heatingType: HeatingType;
  thermostats: ThermostatRef[];
  contacts: ContactRef[];
  motionDeviceIds: string[];
  tempSensorId: string | null;
  /**
   * a meter of the room's heating (a heat pump's own power, or a meter on its circuit; measure_power or meter_power), for electric
   * rooms and air-to-air heat pumps; null = thermostats that measure their own power, if any
   */
  powerDeviceId: string | null;
  /** the compass direction the room's windows face; 'none' = not chosen (the sun is then left out) */
  facing: Facing;
  rule: PresenceRule;
  /**
   * 2 = the away levels were absolute temperatures (away 17, holiday 12); 3 = they are degrees below the Home calendar;
   * 4 = Away and Trip are degrees below the Home calendar, Holiday is a fixed temperature
   */
  setpointsVersion: number;
  /**
   * Home: any number of temperature calendars (a temperature for each hour, index = local hour); a day of the week is in at most
   * one of them, and a day that is in none uses the first one. Away and Trip: degrees below the Home calendar of that hour.
   * Holiday: a fixed temperature.
   */
  setpoints: Setpoints;
  minTemp: number;
  maxTemp: number;
  /** null = global window setpoint */
  windowSetpoint: number | null;
  shed: ZoneShedConfig;
}

export interface CurvePoint {
  /** smoothed outdoor temperature, °C */
  t: number;
  /** setpoint offset, °C */
  offset: number;
}

export interface ClimateConfig {
  outdoorDeviceId: string | null;
  useForecast: boolean;
  curve: CurvePoint[];
  seasonEnabled: boolean;
}

/** The heating element of a hot water tank: switched off for a while when the house draws too much power. */
export interface WaterHeaterConfig {
  id: string;
  name: string;
  /** the switch or socket (onoff) that powers the element */
  deviceId: string | null;
  /** optional meter for the element; without it `nominalKw` is used */
  powerDeviceId: string | null;
  /** kW the element draws while it heats, used when there is no meter */
  nominalKw: number;
  /** null = switched off before everything else; a lower number goes off earlier (rooms are 0.5 to 5) */
  priority: number | null;
  /** longest time in a row it may stay off (minutes) */
  maxOffMinutes: number;
}

/** Valve exercise: a water-heated room whose heat has not been on for `days` days gets its valve opened for 15 minutes. */
export interface ValveExerciseSettings {
  enabled: boolean;
  /** run when the heat has not been on for this many days (3–30) */
  days: number;
  /** from this hour of the day (local, 0–21) */
  hour: number;
}

export interface Config {
  version: 1;
  persons: PersonConfig[];
  zones: ZoneConfig[];
  waterHeaters: WaterHeaterConfig[];
  /**
   * 2 = the away delay defaults to 0.25 h (a quarter of an hour); 3 = three away levels: away from the delay, trip after
   * `tripAfterHours`, holiday after `holidayAfterHours`
   */
  presence: {
    defaultsVersion: number;
    awayDelayHours: number;
    tripAfterHours: number;
    holidayAfterHours: number;
    forcedHomeHours: number;
  };
  climate: ClimateConfig;
  /** 2 = both delays default to 120 seconds, so people can pass through a door or air briefly */
  windows: { openDelaySec: number; closeDelaySec: number; setpoint: number; defaultsVersion: number };
  /**
   * The lowest temperature HeatSmart ever asks any room for (°C): above every room's own minimum, the away levels, an open
   * window, the power guard, the price and the sun. Lower it only if a room really should go colder.
   */
  absoluteMinTemp: number;
  /**
   * How many days each room's 10-minute samples are kept (30–90): the model uses the last 30, the rest is for looking back at
   * what a room did (a stuck valve). Older days are kept as hourly summaries.
   */
  learningDays: number;
  /** moving the valves of water-heated rooms that have not opened for a while (engine/valveExercise.ts) */
  valveExercise: ValveExerciseSettings;
  manualOverrideHours: number;
  modeOverrideHours: number;
  boostHours: number;
  /** 2 = manual temperature and boost last 4 hours by default */
  overridesVersion: number;
  capacity: CapacityConfig;
  price: PriceConfig;
  /** heat pump efficiency (COP) for water-floor heating; electric floors are 1 by definition */
  /** the heat pump that heats the water for floors and radiators, and its efficiency by outdoor temperature */
  /** plantType: what heats the water (its curve in copCurves is used); every kind keeps its own curve so each can be edited */
  savings: { plantType: PlantType; copCurves: Record<PlantType, CopPoint[]>; airCopCurve: CopPoint[] };
  /** which messages HeatSmart sends to the Homey timeline (the notifications of the Homey app) */
  notifications: NotificationSettings;
  /** the setup wizard has been completed */
  onboarded: boolean;
}

export interface NotificationSettings {
  /** a thermostat that does not answer, a sensor that looks stuck */
  devices: boolean;
  /** a window or door that has been open for hours */
  windows: boolean;
  /** the power guard has lowered rooms several times today */
  shed: boolean;
  /** the rooms have started to preheat for an arrival that was given */
  preheat: boolean;
}

export interface PersonState {
  id: string;
  name: string;
  state: Mode;
  /** ms epoch when the person entered this state */
  since: number;
  /** raw presence from the source, null = unknown */
  present: boolean | null;
  /** when the person left, while they are away (or in the grace period before counting as away) */
  leftAt: number | null;
  countsForHouse: boolean;
  /** the source has never given a reading (no device or user picked, or it no longer exists): the person is left out */
  unresolved?: boolean;
  /** away or on a trip, but counted as on holiday at once because an arrival date has been given (the period is known, so there is nothing to wait for) */
  byArrival?: boolean;
}

export type HouseSource = 'persons' | 'forced' | 'none';

export interface HouseState {
  mode: Mode;
  since: number;
  source: HouseSource;
}

export type ReasonCode =
  | 'base'
  | 'valve.exercise'
  | 'rule.house'
  | 'rule.people.home'
  | 'rule.people.notHome'
  | 'rule.minPeople.ok'
  | 'rule.minPeople.low'
  | 'rule.micro.active'
  | 'rule.micro.idle'
  | 'override.mode'
  | 'override.boost'
  | 'rule.always'
  | 'preheat'
  | 'preheat.plan'
  | 'preheat.waiting'
  | 'weather.offset'
  | 'sun.coast'
  | 'window.open'
  | 'window.drop'
  | 'rule.micro.recent'
  | 'rule.micro.never'
  | 'rule.micro.holiday'
  | 'rule.micro.nobody'
  | 'rule.arrival'
  | 'setback.limited'
  | 'manual.target'
  | 'shed.capacity'
  | 'price.cheap'
  | 'price.expensive'
  | 'clamp.min'
  | 'clamp.houseMin'
  | 'calendar.day'
  | 'clamp.max'
  | 'disabled'
  | 'warn.tempStale'
  | 'warn.noPersons'
  | 'warn.outdoorStale'
  | 'warn.noThermostat'
  | 'warn.thermostatUnavailable'
  | 'warn.deviceUnavailable'
  | 'warn.writeFailing'
  | 'warn.writeFlaky'
  | 'warn.motionStuck'
  | 'warn.valveOpen'
  | 'warn.valveClosed'
  | 'warn.windowLong';

export interface Reason {
  code: ReasonCode;
  params?: Record<string, string | number>;
}

/** One line of the sum that gives the room's temperature: either sets the value or adds to it. */
export interface CalcStep {
  kind: 'set' | 'add';
  /** the new value (set) or the change in degrees (add) */
  value: number;
  /** message key suffix under calc.* */
  code: string;
  params?: Record<string, string | number>;
}

/**
 * A preheat that has started and is kept until its time, so it cannot switch off and on again as the room warms (the lead
 * time shrinks faster than the clock when the room warms faster than the model says). Held in memory per room.
 */
export interface PreheatHold {
  /** 'plan': the Home table steps up at `until`; 'arrival': someone arrives at `until` */
  kind: 'plan' | 'arrival';
  /** when the room has to be warm (ms) */
  until: number;
  /** the temperature to be at then */
  wanted: number;
  /** when this preheat started (ms), the room temperature then, and the hours the room model said it would take */
  startedAt?: number;
  fromTemp?: number;
  modelHours?: number;
  /** what the room aims at during it (the wanted temperature with the weather offset, within the room's min and max) */
  aim?: number;
}

export interface Decision {
  /** the temperature as a sum: plan, weather, price, power limit ... the result is `target` */
  steps: CalcStep[];
  target: number;
  state: ZoneState;
  /** the mode before overrides: what the presence rule says */
  zoneMode: Mode;
  reasons: Reason[];
  warnings: Reason[];
  /** target before a capacity shed was applied (same as target when not shed) */
  unshedTarget: number;
  /** index into reasons of the decisive one (headline) */
  headline: number;
  /** the preheat to keep until its time, or null; the caller gives it back as `preheatHold` in the next round */
  preheatHold?: PreheatHold | null;
  /**
   * the power guard may not lower this room (an open window, Holiday, boost, Always on, a temperature set by hand): the same
   * rule the decision itself applies, so the guard never counts a room as lowered that is not
   */
  shedExempt?: boolean;
  /** °C the target was lowered because the sun is on its way (0 when not); the caller gives it back as `sunDropBefore` */
  sunDrop?: number;
}

export interface OverrideMode {
  mode: Mode | 'boost';
  until: number;
}

export interface OverrideTarget {
  target: number;
  until: number;
}
