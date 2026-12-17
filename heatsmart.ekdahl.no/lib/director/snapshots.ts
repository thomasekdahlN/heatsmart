import { CapacityEvent } from '../capacity/CapacityGuard';
import { HouseState, Mode, ZoneModeChoice, ZoneState } from '../types';

export interface ZoneSnapshot {
  id: string;
  name: string;
  enabled: boolean;
  target: number | null;
  state: ZoneState | 'disabled';
  stateLabel: string;
  modeChoice: ZoneModeChoice;
  /** the mode the presence rule gives the room right now (what Auto means) */
  zoneMode: Mode | null;
  reasonShort: string;
  /** the temperature as a sum on one line (null when it is just the plan) */
  calcFormula: string | null;
  /** the same sum, one line per step */
  calcLines: string[];
  reasonFull: string[];
  warnings: string[];
  roomTemp: number | null;
  thermostats: Array<{ deviceId: string; name: string; target: number | null; available: boolean }>;
  learned: { heatUpHours: number; coastHours: number; source: { heatUp: 'learned' | 'preset'; coast: 'learned' | 'preset' }; idleSegments: number; heatSegments: number; k: number; H: number; S: number; sunSegments: number; presetK: number; presetH: number; usable: boolean; spanDays: number; needDays: number; preheatFactor: number; preheatRuns: number; checkFailed: boolean; capped: { saidHours: number | null; capHours: number } | null; power?: { source: 'meter' | 'thermostat'; nowW: number | null; fullW: number | null } | null } | null;
}

export interface HouseSnapshot {
  mode: Mode;
  since: number;
  source: HouseState['source'];
  forced: boolean;
  reason: string;
  persons: Array<{ id: string; name: string; state: Mode; since: number; present: boolean | null; leftAt: number | null; unresolved: boolean }>;
  projectedKw: number | null;
  monthPeakKw: number;
  shedCount: number;
  /** estimated electricity saved today by holding the rooms lower than Home (kWh) */
  savingsTodayKwh: number;
  /** a thermostat or a sensor has not been working for a while (the alarm of the house device) */
  problem: boolean;
  /** how many of the people are home right now, and the house mode as a number for Insights (0 home, 1 away, 2 trip, 3 holiday) */
  peopleHome: number;
  houseLevel: number;
  /** when somebody has said they will be home (ms), or null */
  expectedArrival: number | null;
  /** who is coming (a person id), or null when it is not said */
  expectedArrivalPerson: string | null;
  /** dates (today and later) the house uses another day's calendar: local date, the weekday whose calendar applies, and whether it is today */
  dayCalendars: Array<{ date: string; day: number; today: boolean }>;
}

export interface HouseSink {
  update(h: HouseSnapshot): void;
}

export type DirectorEvent =
  | { type: 'capacity'; event: CapacityEvent }
  | { type: 'houseModeChanged'; mode: Mode; previous: Mode }
  | { type: 'zoneStateChanged'; zoneId: string; zone: string; state: ZoneState; target: number; reason: string }
  | { type: 'solar'; status: 'down' | 'up'; error: string | null }
  /** a room has begun to preheat; `time` is when it is to be warm (as text, in the Homey time zone) */
  | { type: 'preheatStarted'; zoneId: string; zone: string; target: number; time: string }
  | { type: 'valveStuck'; zoneId: string; zone: string; kind: 'open' | 'closed'; gap: number }
  /** somebody gave the time they will be home (`personId` null: the house); `at` in ms */
  | { type: 'arrivalSet'; at: number; personId: string | null; person: string | null; text: string }
  /** somebody came home or left; `peopleHome` is how many are home afterwards */
  | { type: 'personHomeChanged'; person: string; home: boolean; peopleHome: number };
