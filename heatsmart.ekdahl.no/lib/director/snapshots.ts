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
  learned: { heatUpHours: number; coastHours: number; source: { heatUp: 'learned' | 'preset'; coast: 'learned' | 'preset' }; idleSegments: number; heatSegments: number; k: number; H: number; S: number; sunSegments: number; presetK: number; presetH: number; usable: boolean; spanDays: number; needDays: number } | null;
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
}

export interface RoomSink {
  update(s: ZoneSnapshot): void;
}
export interface HouseSink {
  update(h: HouseSnapshot): void;
}

export type DirectorEvent =
  | { type: 'capacity'; event: CapacityEvent }
  | { type: 'houseModeChanged'; mode: Mode; previous: Mode }
  | { type: 'zoneStateChanged'; zoneId: string; zone: string; state: ZoneState; target: number; reason: string }
  | { type: 'solar'; status: 'down' | 'up'; error: string | null };
