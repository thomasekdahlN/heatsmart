import { echoTolerance, SetpointWriter, SetpointWriterRuntime, WRITE_RETRY_MS, WriteEvent } from '../SetpointWriter';
import { heatingSignal, plausibleIndoor, roundToStep } from '../adapters/thermostat';
import { defaultLagMinutes, ShedZoneInfo } from '../capacity/shedPlanner';
import { ClimateService } from '../climate/ClimateService';
import { DropDetector } from '../engine/drop';
import { evaluateZone } from '../engine/pipeline';
import { DayCalendars } from '../engine/setpoints';
import { leadFromModelHours, seedModel, ThermalParams, zoneThermal } from '../engine/thermal';
import { checkValve, newValveState, stepValve, VALVE_WINDOW_H, ValveFinding, ValveKind, valveSettleHours, ValveState } from '../engine/valve';
import { EXERCISE_MINUTES, exerciseBlock, exerciseDue, exerciseHours, exerciseTarget } from '../engine/valveExercise';
import { newWindowRuntime, updateWindow, WindowRuntime } from '../engine/window';
import { EventLog } from '../EventLog';
import { copAt, heatingProfile, STORES_HEAT_COAST_HOURS } from '../heatingTypes';
import { DeviceGateway, DeviceInfo } from '../gateway/DeviceGateway';
import { formatNumber as fmtNum, t } from '../i18n';
import { LEARN_DAYS_NEEDED, LearningService, PreheatBasis } from '../learning/LearningService';
import { PriceService } from '../price/PriceService';
import { Problem } from '../notify';
import { renderDecision, renderLogReason, renderReason, stateLabel } from '../Reasons';
import { SolarService } from '../solar/SolarService';
import { facingDegrees } from '../solar/sun';
import { dateKey, formatWhen, localParts } from '../time';
import { Config, Decision, HouseState, Lang, OverrideMode, OverrideTarget, PersonState, PreheatHold, Reason, ZoneConfig, ZoneModeChoice } from '../types';
import { RoomPower } from './roomPower';
import { motionStuckSince } from './sensors';
import { DirectorEvent, ZoneSnapshot } from './snapshots';

const MIN = 60000;
const HOUR = 3600000;
const DAY = 24 * HOUR;
/** A thermostat that missed this many writes over the last day (each answered in the end) is pointed out: its link is weak. */
const WRITE_FLAKY_TIMES = 3;
/** A window or door that has been open this long is probably a sensor that stuck, and is pointed out. */
const WINDOW_LONG_MS = 12 * HOUR;

export interface ZoneRuntime {
  modeOverride: OverrideMode | null;
  manualTarget: OverrideTarget | null;
  arrivalOverride: number | null;
  lastMotionAt: number | null;
  window: WindowRuntime;
  coastSince: number | null;
  drop: DropDetector;
  lastTarget: number | null;
  targetLoweredAt: number | null;
  targetRaisedAt: number | null;
  /** a preheat that has started, kept until its time so it does not switch off and on again; not saved */
  preheatHold: PreheatHold | null;
  /** the preheat being measured: when the room got there against what the model said (see trackPreheat); not saved */
  preheatRun: PreheatRun | null;
  /** a valve that looks stuck (water-heated rooms, see engine/valve.ts); not saved */
  valve: ValveState;
  /** the last sample the valve was checked on, and what it found */
  valveSampleT: number | null;
  valveFinding: ValveFinding | null;
  /** the stuck valve is shown and has been told (log, flow) */
  valveTold: boolean;
  /** the valve exercise that runs now (engine/valveExercise.ts); not saved: a restart ends it */
  exercise: { target: number; until: number; startedAt: number; days: number; heat: boolean | null } | null;
  /** the local date an exercise was last said to wait (so it is said once a day) */
  exerciseWaitDay: string | null;
}

/** A preheat on its way, to learn from how long it really took. */
interface PreheatRun {
  until: number;
  startedAt: number;
  from: number;
  modelHours: number;
  aim: number;
  /** the power guard held it back, so it says nothing about the room */
  disturbed: boolean;
  /** the room got there (it has been counted) */
  done: boolean;
  /** the warmest it has been during the preheat, and when it got there */
  maxTemp: number;
  maxAt: number;
}

/** A room whose meter shows at least this much is heating (a heat pump on standby or only running its fan draws less). */
const METER_HEATING_W = 50;

/** A room that has not got any warmer for this long at the end of a late preheat has stalled short of its aim (a thermostat that
 * measures more than the room sensor, a heater that cannot do more): that is not a slow room and is not counted. */
const PREHEAT_STALL_MS = HOUR;

/** A preheat says something about the room when it had at least this far to go and the model gave it a quarter of an hour. */
const PREHEAT_MIN_STEP_C = 0.5;
const PREHEAT_MIN_MODEL_H = 0.25;


/** What is saved of a room between runs. */
export type SavedZone = Pick<ZoneRuntime, 'modeOverride' | 'manualTarget' | 'arrivalOverride' | 'lastMotionAt'>;

export interface RoomDeps {
  gateway: DeviceGateway;
  climate: ClimateService;
  price: PriceService;
  learning: LearningService;
  /** sunlight forecast; without it (or when it is down) the rooms run as before */
  solar?: SolarService;
  eventLog: EventLog;
  getConfig: () => Config;
  getHouse: () => HouseState;
  getPersons: () => PersonState[];
  /** dates the house uses another day's calendar; missing = the normal week */
  getDayCalendars?: () => DayCalendars;
  /** the shed the power guard has put on a room, or null */
  getShed: (zoneId: string) => { dropC: number; projectedKw: number; limitKw: number } | null;
  /** the runtime state that is saved with the rest: rooms and the thermostats' original setpoints */
  runtime: { zones: Record<string, SavedZone>; actuator: SetpointWriterRuntime };
  now: () => number;
  getLang: () => Lang;
  getTimezone: () => string;
  log: (msg: string) => void;
  emit: (e: DirectorEvent) => void;
  requestTick: (delayMs: number) => void;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * The rooms: one evaluation per room each round (what the target is and why), what the user and the flows have asked for
 * (mode, a temperature by hand, an expected arrival), the writes to the thermostats, and what each room device shows.
 */
export class RoomManager {
  private readonly writer: SetpointWriter;
  private readonly power: RoomPower;
  private zoneRt = new Map<string, ZoneRuntime>();
  private snapshots = new Map<string, ZoneSnapshot>();
  private lastKey = new Map<string, string>();
  private lastLoggedTarget = new Map<string, number>();
  private lastDecision = new Map<string, Decision>();
  /** the decision behind the last log line, to say what changed since */
  private lastLoggedDecision = new Map<string, Decision>();
  private pendingWrites: Array<Promise<unknown>> = [];
  /** last thermostat setpoint we have seen per device, to ignore repeated/initial events */
  private targetSeen = new Map<string, number>();
  /** Rooms whose thermostat was turned while on Holiday: the next write puts the Holiday temperature back at once. */
  private putBack = new Set<string>();

  constructor(private readonly d: RoomDeps) {
    this.writer = new SetpointWriter(d.gateway, d.runtime.actuator, d.log, () => d.now(), (e) => this.logWrite(e));
    this.power = new RoomPower(d.gateway);
  }

  /**
   * A thermostat that stops answering when its temperature is set (a Z-Wave or Zigbee timeout), and that answers again: one
   * line each in the log, not one per try.
   */
  private logWrite(e: WriteEvent): void {
    const lang = this.d.getLang();
    const zone = this.d.getConfig().zones.find((z) => z.thermostats.some((th) => th.deviceId === e.deviceId));
    const room = zone ? `${zone.name}: ` : '';
    if (e.kind === 'failed') {
      this.d.eventLog.add('device', room + t(lang, 'log.writeFailed', { name: e.name, value: fmtNum(lang, e.value), error: e.error, min: WRITE_RETRY_MS / MIN }));
    } else {
      const min = Math.max(1, Math.round((this.d.now() - e.since) / MIN));
      this.d.eventLog.add('device', room + t(lang, e.tries > 1 ? 'log.writeAnswered.tries' : 'log.writeAnswered', { name: e.name, min, tries: e.tries }));
    }
  }

  // ───────────────────────── a round ─────────────────────────

  /** Call before the rooms are evaluated in a round. */
  beginRound(): void {
    this.pendingWrites = [];
    this.problems = [];
  }

  /** What is wrong in the rooms that were evaluated this round: a thermostat that does not answer, a stuck sensor, a window open for hours. */
  private problems: Problem[] = [];
  getProblems(): Problem[] {
    return this.problems;
  }

  /** Waits for the writes the round started (they run in parallel, so a slow thermostat does not hold up the others). */
  async settleWrites(): Promise<void> {
    await Promise.all(this.pendingWrites);
  }

  /** Remembers what the thermostats say now, so a repeated event is not taken for a change. */
  seedTargetsSeen(): void {
    for (const z of this.d.getConfig().zones) {
      for (const th of z.thermostats) {
        const v = this.d.gateway.getDevice(th.deviceId)?.values.target_temperature;
        if (typeof v === 'number') this.targetSeen.set(th.deviceId, v);
      }
    }
  }

  /** The state of the rooms for saving. */
  saveInto(zones: Record<string, SavedZone>): void {
    for (const [id, z] of this.zoneRt) {
      zones[id] = { modeOverride: z.modeOverride, manualTarget: z.manualTarget, arrivalOverride: z.arrivalOverride, lastMotionAt: z.lastMotionAt };
    }
  }

  // ───────────────────────── what the user and the flows ask for ─────────────────────────

  setMode(zoneId: string, choice: ZoneModeChoice, hours?: number): boolean {
    const config = this.d.getConfig();
    const zone = config.zones.find((z) => z.id === zoneId);
    if (!zone) return false;
    const rt = this.zrt(zoneId);
    const now = this.d.now();
    rt.manualTarget = null;
    if (choice === 'auto') rt.modeOverride = null;
    else if (choice === 'boost') rt.modeOverride = { mode: 'boost', until: now + (hours ?? config.boostHours) * HOUR };
    else rt.modeOverride = { mode: choice, until: now + (hours ?? config.modeOverrideHours) * HOUR };
    this.d.requestTick(0);
    return true;
  }

  setTarget(zoneId: string, value: number): boolean {
    const config = this.d.getConfig();
    const zone = config.zones.find((z) => z.id === zoneId);
    if (!zone || !Number.isFinite(value)) return false;
    const rt = this.zrt(zoneId);
    rt.manualTarget = { target: Math.min(30, Math.max(5, value)), until: this.d.now() + config.manualOverrideHours * HOUR };
    rt.modeOverride = null;
    this.d.requestTick(0);
    return true;
  }

  /** Flow action: expect an arrival at a given time (ms) so the room preheats for it. */
  setArrival(zoneId: string, at: number): boolean {
    if (!this.d.getConfig().zones.some((z) => z.id === zoneId)) return false;
    this.zrt(zoneId).arrivalOverride = at;
    this.d.requestTick(0);
    return true;
  }

  // ───────────────────────── events from the devices ─────────────────────────

  /**
   * A thermostat's setpoint or a motion sensor changed. Returns true when it was a temperature set by hand (the room has
   * been told, and has asked for a new round), false when the caller should just schedule a round.
   */
  onDeviceEvent(deviceId: string, capabilityId: string, value: unknown): boolean {
    const config = this.d.getConfig();
    if (capabilityId === 'alarm_motion' && value === true) {
      for (const z of config.zones) if (z.motionDeviceIds.includes(deviceId)) this.zrt(z.id).lastMotionAt = this.d.now();
    }
    if (capabilityId === 'target_temperature' && typeof value === 'number') {
      const previous = this.targetSeen.get(deviceId);
      this.targetSeen.set(deviceId, value);
      // an event that repeats the value we already knew (e.g. when a subscription is renewed) is not a change
      const unchanged = previous !== undefined && Math.abs(previous - value) < 0.01;
      if (!unchanged) {
        const zone = config.zones.find((z) => z.enabled && z.thermostats.some((th) => th.deviceId === deviceId && th.enabled));
        const decided = zone ? this.lastDecision.get(zone.id) : undefined;
        const range = this.d.gateway.getDevice(deviceId)?.ranges.target_temperature ?? {};
        const tolerance = echoTolerance(range.step);
        if (zone && decided && !this.writer.isEcho(deviceId, value, tolerance)) {
          // compare with what the device would have been given (rounded to its own step), not the raw target
          const wanted = roundToStep(decided.target, range.min ?? 5, range.max ?? 35, range.step ?? 0.5);
          if (Math.abs(value - wanted) > tolerance) {
            // the thermostat went back to what it held before our write: it did not keep it, nobody turned the dial
            if (this.writer.isRevert(deviceId, value, tolerance)) {
              this.d.requestTick(3 * MIN);
              return false;
            }
            // on Holiday the room holds its Holiday temperature whatever is turned: HeatSmart puts it back
            if (decided.zoneMode === 'holiday') {
              this.d.log(`[setpoint] ${zone.name}: ${value} °C set on the thermostat while the room is on Holiday; the Holiday temperature is put back`);
              this.putBack.add(zone.id);
              this.d.requestTick(0);
              return false;
            }
            // a value outside the room's minimum and maximum is not taken for a temperature set by hand: a heat pump or its
            // driver that loses the network or starts again can report its own top value (often 30 °C) without anybody
            // touching it, and HeatSmart would then hold the room at its maximum for hours. It is put back at once.
            const houseMin = config.absoluteMinTemp ?? 0;
            const min = Math.max(zone.minTemp, houseMin);
            const max = Math.max(zone.maxTemp, houseMin);
            if (value > max + tolerance || value < min - tolerance) {
              this.d.log(`[setpoint] ${zone.name}: the thermostat reported ${value} °C, outside the room's ${min}–${max} °C, without HeatSmart setting it; taken for a reset or a glitch, not a change by hand, and ${wanted} °C is put back`);
              this.putBack.add(zone.id);
              this.d.requestTick(0);
              return false;
            }
            this.setTarget(zone.id, value);
            return true;
          }
        }
      }
    }
    return false;
  }

  // ───────────────────────── what each room shows ─────────────────────────

  snapshot(zoneId: string): ZoneSnapshot | undefined {
    return this.snapshots.get(zoneId);
  }

  /** The decision last made for a room. */
  decision(zoneId: string): Decision | undefined {
    return this.lastDecision.get(zoneId);
  }

  /** What the status shows for a room: what the config says wins over an older snapshot, so a room just switched off does not linger. */
  statusOf(z: ZoneConfig): ZoneSnapshot {
    const snap = this.snapshots.get(z.id);
    // a room without any enabled thermostat cannot be controlled, so it does not count as active either
    return z.enabled && snap?.enabled && z.thermostats.some((th) => th.enabled) ? snap : this.disabledSnapshot(z);
  }

  /** Shows a room as switched off. */
  publishDisabled(zone: ZoneConfig): void {
    this.publish(zone, this.disabledSnapshot(zone));
  }

  /** Forgets everything held for rooms that are gone (not what is saved). */
  forget(zoneIds: string[]): void {
    for (const id of zoneIds) {
      this.snapshots.delete(id);
      this.zoneRt.delete(id);
      this.lastKey.delete(id);
      this.lastLoggedTarget.delete(id);
      this.lastLoggedDecision.delete(id);
      this.lastDecision.delete(id);
      this.power.forget(id);
    }
  }

  /** A room that is removed for good: also what was saved for it. */
  remove(zoneId: string): void {
    this.forget([zoneId]);
    delete this.d.runtime.zones[zoneId];
  }

  /** Puts the thermostats of a room back to what they were before HeatSmart took over. */
  async release(zone: ZoneConfig): Promise<void> {
    await this.writer.release(zone);
    for (const th of zone.thermostats) this.targetSeen.delete(th.deviceId);
  }

  /**
   * Thermostats that were controlled by the rooms `before` and no longer are by the rooms `after` (switched off in their room,
   * taken out of it, or gone from Homey) are handed back; one that now sits in another room HeatSmart controls stays as it is.
   */
  async releaseLeaving(before: ZoneConfig[], after: ZoneConfig[]): Promise<void> {
    const controlled = (zones: ZoneConfig[]) => new Set(zones.filter((z) => z.enabled).flatMap((z) => z.thermostats.filter((t) => t.enabled).map((t) => t.deviceId)));
    const now = controlled(after);
    const leaving = [...controlled(before)].filter((id) => !now.has(id));
    await this.writer.releaseDevices(leaving);
    for (const id of leaving) this.targetSeen.delete(id);
  }

  // ───────────────────────── for the power guard ─────────────────────────

  /** The rooms as loads the power guard can lower. */
  shedZones(): ShedZoneInfo[] {
    const out: ShedZoneInfo[] = [];
    for (const z of this.d.getConfig().zones) {
      const d = this.lastDecision.get(z.id);
      if (!z.enabled || !d) continue;
      out.push({
        id: z.id,
        name: z.name,
        heatingType: z.heatingType,
        coastHours: this.thermalOf(z).coastHours,
        mode: d.zoneMode,
        unshedTarget: d.unshedTarget,
        minTemp: Math.max(z.minTemp, this.d.getConfig().absoluteMinTemp),
        roomTemp: this.snapshots.get(z.id)?.roomTemp ?? null,
        shed: z.shed,
        estKw: this.estimateKw(z),
        lagMin: z.shed.lagMinutes ?? defaultLagMinutes(z.heatingType),
        // the decision says which rooms it will not lower (an open window, Holiday, boost, Always on, a temperature set by hand)
        protectedRoom: d.shedExempt ?? (d.state === 'manual' || d.state === 'boost' || d.state === 'window' || d.state === 'always' || d.state === 'holiday'),
        occupiedMicro: z.rule.type === 'micro' && d.zoneMode === 'home',
      });
    }
    return out;
  }

  // ───────────────────────── runtime of one room ─────────────────────────

  zrt(zoneId: string): ZoneRuntime {
    let rt = this.zoneRt.get(zoneId);
    if (!rt) {
      const saved = this.d.runtime.zones[zoneId];
      rt = {
        modeOverride: saved?.modeOverride ?? null,
        // a manual temperature does not survive a restart of the app
        manualTarget: null,
        arrivalOverride: saved?.arrivalOverride ?? null,
        lastMotionAt: saved?.lastMotionAt ?? null,
        window: newWindowRuntime(),
        coastSince: null,
        drop: new DropDetector(),
        lastTarget: null,
        targetLoweredAt: null,
        targetRaisedAt: null,
        preheatHold: null,
        preheatRun: null,
        valve: newValveState(),
        valveSampleT: null,
        valveFinding: null,
        valveTold: false,
        exercise: null,
        exerciseWaitDay: null,
      };
      this.zoneRt.set(zoneId, rt);
    }
    return rt;
  }


  // ───────────────────────── evaluation ─────────────────────────

  /** Returns ms until a pending debounce transition, or null. */
  async evaluate(zone: ZoneConfig, now: number, arrivals: Record<string, number | null>, expectedArrival: number | null = null, arrivalHold: number | null = null): Promise<number | null> {
    const lang = this.d.getLang();
    const tz = this.d.getTimezone();
    const gw = this.d.gateway;
    if (!zone.enabled) {
      await this.writer.release(zone);
      this.publish(zone, this.disabledSnapshot(zone));
      return null;
    }
    const rt = this.zrt(zone.id);
    if (rt.modeOverride && rt.modeOverride.until <= now) rt.modeOverride = null;
    if (rt.manualTarget && rt.manualTarget.until <= now) rt.manualTarget = null;
    if (rt.arrivalOverride !== null && now > rt.arrivalOverride + 2 * HOUR) rt.arrivalOverride = null;

    const warnings: Reason[] = [];
    const thermostats = zone.thermostats.filter((r) => r.enabled).map((r) => ({ ref: r, dev: gw.getDevice(r.deviceId) }));
    const usable = thermostats.filter((x) => x.dev && x.dev.available);
    // one clear warning per problem, never the same fact twice
    if (thermostats.length === 0) warnings.push({ code: 'warn.noThermostat' });
    else if (usable.length === 0) warnings.push({ code: 'warn.thermostatUnavailable', params: { names: thermostats.map((x) => x.dev?.name ?? x.ref.deviceId).join(', ') } });
    else for (const x of thermostats) if (x.dev && !x.dev.available) warnings.push({ code: 'warn.deviceUnavailable', params: { name: x.dev.name } });
    // a thermostat that is there but does not answer when its temperature is set (now, or often over the last day)
    for (const x of usable) {
      const tr = this.writer.troubleOf(x.ref.deviceId);
      const n = this.writer.failuresLastDay(x.ref.deviceId);
      if (tr) warnings.push({ code: 'warn.writeFailing', params: { name: x.dev!.name, since: formatWhen(tr.since, now, tz), min: WRITE_RETRY_MS / MIN } });
      else if (n >= WRITE_FLAKY_TIMES) warnings.push({ code: 'warn.writeFlaky', params: { name: x.dev!.name, n } });
    }
    if (this.d.getConfig().persons.length === 0) warnings.push({ code: 'warn.noPersons' });

    // room temperature
    let roomTemp: number | null = null;
    let tempAge: number | null = null;
    const tempDev = zone.tempSensorId ? gw.getDevice(zone.tempSensorId) : undefined;
    if (tempDev && plausibleIndoor(tempDev.values.measure_temperature)) {
      roomTemp = tempDev.values.measure_temperature as number;
      const u = tempDev.updated.measure_temperature;
      tempAge = u ? (now - u) / HOUR : null;
    } else {
      const temps = usable.map((x) => x.dev!.values.measure_temperature).filter(plausibleIndoor);
      if (temps.length) roomTemp = Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10;
    }

    // windows (interior doors never count)
    const rawOpen = zone.contacts.some((c) => {
      if (c.kind === 'interiorDoor') return false;
      const d = gw.getDevice(c.deviceId);
      return !!d && d.available && d.values.alarm_contact === true;
    });
    const w = updateWindow(rt.window, rawOpen, now, this.d.getConfig().windows.openDelaySec * 1000, this.d.getConfig().windows.closeDelaySec * 1000);
    rt.window = w.rt;
    // a contact sensor that says "open" for half a day has most likely stuck: the room would stay at the window temperature
    // a room whose rule is Always on does not react to a window (unless a mode chosen on the room is in force), so a stuck contact is of no consequence
    const alwaysOn = zone.rule.type === 'always' && !rt.modeOverride;
    if (!alwaysOn && w.rt.active && rawOpen && w.rt.activeSince !== null && now - w.rt.activeSince > WINDOW_LONG_MS) {
      warnings.push({ code: 'warn.windowLong', params: { since: formatWhen(w.rt.activeSince, now, tz), temp: round1(zone.windowSetpoint ?? this.d.getConfig().windows.setpoint) } });
    }

    // motion
    // a sensor that has said "motion" for longer than any real movement lasts is stuck, not a person
    let motionActive = false;
    for (const id of zone.motionDeviceIds) {
      const d = gw.getDevice(id);
      if (!d || !d.available || d.values.alarm_motion !== true) continue;
      const stuck = motionStuckSince(d, now);
      if (stuck !== null) {
        // only a sensor that is used (a room that follows motion) is worth a warning
        if (zone.rule.type === 'micro') warnings.push({ code: 'warn.motionStuck', params: { name: d.name, since: formatWhen(stuck, now, tz) } });
        continue;
      }
      motionActive = true;
    }
    if (motionActive) rt.lastMotionAt = now;

    const outdoor = this.d.climate.getOutdoor();
    // fallback window detection from sudden temperature drops
    let dropActive = false;
    let dropSince: number | null = null;
    let windowDrop: { dropC: number; minutes: number } | null = null;
    const info = this.d.learning.getLearned(zone.id);
    const learned = info && info.usable ? info : null; // only a model with enough data replaces the starting values
    const thermal = this.thermalOf(zone);
    // sunlight on this room's windows (kW/m²), from the forecast and the direction the room faces
    const facingDeg = facingDegrees(zone.facing);
    const solarFn = facingDeg !== null && this.d.solar ? (ms: number) => this.d.solar!.verticalKw(ms, facingDeg) : null;
    const sunNowKw = solarFn ? solarFn(now) : null;
    // automatic for rooms without a sensor on a window or exterior door
    const hasWindowSensor = zone.contacts.some((c) => c.kind !== 'interiorDoor');
    if (!hasWindowSensor && roomTemp !== null) {
      rt.drop.push(now, roomTemp);
      // a fall has to be much faster than the room cools by itself (room model: loss rate times the gap to outdoors)
      const outdoorTemp = outdoor.stale ? null : outdoor.temp;
      const coolPerHour = outdoorTemp === null ? 0 : thermal.k * Math.max(0, roomTemp - outdoorTemp);
      const r = rt.drop.update(now, { outdoor: outdoorTemp, targetLoweredAt: rt.targetLoweredAt, targetRaisedAt: rt.targetRaisedAt, coolPerHour });
      dropActive = r.active;
      dropSince = r.since;
      if (r.active && r.dropC !== null && r.minutes !== null) windowDrop = { dropC: r.dropC, minutes: r.minutes };
    } else rt.drop.reset();
    const priceCfg = this.d.getConfig().price;
    // storing heat when power is cheap only makes sense for a room that keeps its heat (learned, or its kind) and is heated with electricity
    const shiftOn = priceCfg.type === 'spot' && thermal.coastHours >= STORES_HEAT_COAST_HOURS && heatingProfile(zone.heatingType).power !== 'fuel';
    const priceLevel = shiftOn ? this.d.price.level(now) : null;
    if (priceLevel !== 'expensive') rt.coastSince = null;
    if (outdoor.sensorStale && this.d.getConfig().climate.outdoorDeviceId) warnings.push({ code: 'warn.outdoorStale' });
    const valveWarning = this.valveOf(zone, rt, thermal, now);
    if (valveWarning) warnings.push(valveWarning);
    for (const w of warnings) {
      const kind = w.code === 'warn.windowLong' ? 'window' : ['warn.noThermostat', 'warn.thermostatUnavailable', 'warn.deviceUnavailable', 'warn.writeFailing', 'warn.motionStuck', 'warn.valveOpen', 'warn.valveClosed'].includes(w.code) ? 'device' : null;
      if (kind) this.problems.push({ key: `${zone.id}|${w.code}|${String(w.params?.name ?? w.params?.names ?? '')}`, kind, text: `${zone.name}: ${renderReason(lang, w)}` });
    }

    // a meter of the room's heating tells whether it heats better than a thermostat can (a heat pump says nothing about it)
    const powerSource = this.power.source(zone);
    const powerNow = this.power.add(zone, now);
    const heatingNow = powerSource === 'meter' && powerNow !== null ? powerNow >= METER_HEATING_W : this.zoneHeating(usable.map((x) => x.dev!));
    const exercise = this.exerciseOf(zone, rt, now, roomTemp, heatingNow, usable.length > 0, rt.window.active || dropActive);

    const decision = evaluateZone({
      now,
      tz,
      zone,
      config: { windows: this.d.getConfig().windows, climate: this.d.getConfig().climate, absoluteMinTemp: this.d.getConfig().absoluteMinTemp },
      house: this.d.getHouse(),
      persons: this.d.getPersons(),
      nextArrivals: arrivals,
      // the room's own expected arrival, else the one given for the house (passed in only to the rooms it concerns): the nearest that is still ahead
      arrivalOverride: [rt.arrivalOverride, expectedArrival].filter((v): v is number => v !== null && v > now).sort((a, b) => a - b)[0] ?? rt.arrivalOverride,
      motion: { active: motionActive, lastAt: rt.lastMotionAt },
      roomTemp,
      roomTempAgeHours: tempAge,
      outdoor: { temp: outdoor.temp, avg7: outdoor.avg7, stale: outdoor.stale },
      windowActive: rt.window.active || dropActive,
      windowSince: rt.window.active ? rt.window.activeSince : dropSince,
      windowKind: rt.window.active ? 'contact' : 'drop',
      windowDrop: rt.window.active ? null : windowDrop,
      modeOverride: rt.modeOverride,
      manualTarget: rt.manualTarget,
      warnings,
      thermal,
      solarKw: solarFn && this.d.solar?.available ? solarFn : null,
      price: shiftOn
        ? { level: priceLevel, nokPerKwh: this.d.price.nokPerKwh(now), coastMinutes: rt.coastSince === null ? 0 : (now - rt.coastSince) / MIN, maxOverheatC: priceCfg.maxOverheatC, coastDropC: priceCfg.coastDropC }
        : null,
      arrivalHold,
      preheatHold: rt.preheatHold,
      shed: this.d.getShed(zone.id),
      dayCalendars: this.d.getDayCalendars?.() ?? null,
      sunDropBefore: this.lastDecision.get(zone.id)?.sunDrop ?? null,
      valveExercise: exercise,
    });
    rt.preheatHold = decision.preheatHold ?? null;
    this.trackPreheat(zone, rt, decision, roomTemp, now, learned ? 'learned' : 'preset', { thermal, outdoor: outdoor.stale ? null : outdoor.temp, sun: !!solarFn && !!this.d.solar?.available && thermal.S > 0 });
    if (priceLevel === 'expensive' && rt.coastSince === null && decision.reasons.some((r) => r.code === 'price.expensive')) rt.coastSince = now;

    this.d.learning.setRetentionDays(this.d.getConfig().learningDays);
    const sampled = this.d.learning.sample(zone.id, {
      roomTemp,
      target: decision.target,
      outdoor: outdoor.stale ? null : outdoor.temp,
      heating: heatingNow,
      // a valve exercise is not the room heating: the learning does not count its few minutes
      excluded: rt.window.active || dropActive || !!rt.exercise,
      sun: sunNowKw === null ? null : sunNowKw * 1000,
      powerW: this.power.peek(zone.id),
    });
    if (sampled) this.power.take(zone.id);

    const key = `${decision.state}|${decision.target}`;
    const changed = this.lastKey.get(zone.id) !== key;
    const rendered = renderDecision(lang, decision);
    const previous = this.lastLoggedTarget.get(zone.id);
    const before = this.lastDecision.get(zone.id);
    // a drift of less than half a degree (the weather offset moving) is not worth a line; it is logged once it adds up
    if (previous !== undefined && Math.abs(previous - decision.target) >= 0.5) {
      // the log only records changes of the set temperature, and why. When something that held the room back has ended
      // (the power limit, an open window, boost, a manual value) that is the reason for the change, then the plan follows
      const endedKey = before && before.state !== decision.state && ['shed', 'window', 'boost', 'manual'].includes(before.state) ? `log.ended.${before.state}` : null;
      // when something that held the room back has ended, that is the whole reason (back on the plan): short, the log is long
      // otherwise what changed since the last line: a new person home, the comfort temperature of the new hour, the weather
      const why = endedKey ? t(lang, endedKey) : renderLogReason(lang, this.lastLoggedDecision.get(zone.id), decision);
      this.d.eventLog.add('temperature', `${zone.name}: ${fmtNum(lang, previous)}°C → ${fmtNum(lang, decision.target)}°C. ${why}`);
      this.lastLoggedTarget.set(zone.id, decision.target);
      this.lastLoggedDecision.set(zone.id, decision);
    } else if (previous === undefined) {
      this.lastLoggedTarget.set(zone.id, decision.target);
      this.lastLoggedDecision.set(zone.id, decision);
    }
    if (changed) {
      const first = this.lastKey.has(zone.id) === false;
      this.lastKey.set(zone.id, key);
      if (!first) this.d.emit?.({ type: 'zoneStateChanged', zoneId: zone.id, zone: zone.name, state: decision.state, target: decision.target, reason: rendered.short });
      if (!first && decision.state === 'preheat' && before?.state !== 'preheat') {
        const pre = decision.reasons.find((r) => r.code === 'preheat' || r.code === 'preheat.plan');
        this.d.emit?.({ type: 'preheatStarted', zoneId: zone.id, zone: zone.name, target: decision.target, time: String(pre?.params?.time ?? '') });
      }
    }
    this.lastDecision.set(zone.id, decision);

    if (rt.lastTarget !== null && decision.target < rt.lastTarget - 0.3) rt.targetLoweredAt = now;
    if (rt.lastTarget !== null && decision.target > rt.lastTarget + 0.3) rt.targetRaisedAt = now;
    rt.lastTarget = decision.target;

    {
      // only a change of state is urgent; the target drifting inside the same state (weather, sun, price) waits for the
      // setpoint writer's hysteresis and rate limit, so the thermostats are not written to for every small step
      const urgent = !before || before.state !== decision.state || decision.state === 'manual' || decision.state === 'window' || this.putBack.delete(zone.id);
      // a slow or unreachable thermostat must not hold up the other rooms: all rooms write in parallel
      this.pendingWrites.push(this.writer.apply(zone, decision.target, urgent).catch((err: Error) => this.d.log(`[director] write for ${zone.name} failed: ${err.message}`)));
    }

    const snapshot: ZoneSnapshot = {
      id: zone.id,
      name: zone.name,
      enabled: true,
      target: decision.target,
      state: decision.state,
      stateLabel: stateLabel(lang, decision.state),
      modeChoice: rt.modeOverride ? rt.modeOverride.mode : 'auto',
      zoneMode: decision.zoneMode,
      reasonShort: rendered.short,
      calcFormula: rendered.formula,
      calcLines: rendered.calc,
      reasonFull: rendered.full,
      warnings: rendered.warnings,
      roomTemp,
      thermostats: thermostats.map((x) => ({
        deviceId: x.ref.deviceId,
        name: x.dev?.name ?? x.ref.deviceId,
        target: typeof x.dev?.values.target_temperature === 'number' ? (x.dev.values.target_temperature as number) : null,
        available: !!x.dev?.available,
      })),
      learned: {
        heatUpHours: round1(thermal.heatUpHours),
        coastHours: round1(thermal.coastHours),
        source: {
          heatUp: learned ? 'learned' : 'preset',
          coast: learned ? 'learned' : 'preset',
        },
        idleSegments: info?.idleSamples ?? 0,
        heatSegments: info?.heatSamples ?? 0,
        k: thermal.k,
        H: thermal.H,
        S: round1(thermal.S),
        sunSegments: info?.sunSamples ?? 0,
        presetK: seedModel(zone.heatingType).k,
        presetH: seedModel(zone.heatingType).H,
        usable: !!learned,
        spanDays: Math.round(this.d.learning.spanDays(zone.id) * 10) / 10,
        needDays: LEARN_DAYS_NEEDED,
        preheatFactor: Math.round((thermal.factor ?? 1) * 100) / 100,
        preheatRuns: (() => { const p = this.d.learning.preheatRecord(zone.id); return p && p.basis === (learned ? 'learned' : 'preset') ? p.runs : 0; })(),
        checkFailed: !learned && !!info?.checkFailed,
        capped: thermal.capped ?? null,
        power: powerSource === null ? null : { source: powerSource, nowW: powerNow === null ? null : Math.round(powerNow), fullW: info?.fullPowerW ?? null },
      },
    };
    this.publish(zone, snapshot);
    return w.pendingMs;
  }

  /**
   * The room model in use: the learned one once the room has a month of data, otherwise the starting values of its heating
   * type; with what the room's preheats have taken against that model.
   */
  private thermalOf(zone: ZoneConfig) {
    const info = this.d.learning.getLearned(zone.id);
    const learned = info && info.usable ? info : null;
    return zoneThermal(zone, learned, this.d.learning.preheatFactor(zone.id, learned ? 'learned' : 'preset'));
  }

  /**
   * Learns from every preheat whether the room model's time was right, the way a good thermostat's optimum start does: when
   * the room gets to its aim, the real hours are set against the model's; when the time comes and it is not there, the hours
   * it would have needed at the pace it kept. One factor per room follows (LearningService.recordPreheat), and the next
   * preheat starts that much earlier or later. A preheat the power guard held back, or that an open window or a temperature
   * set by hand ended, teaches nothing.
   */
  private trackPreheat(zone: ZoneConfig, rt: ZoneRuntime, decision: Decision, roomTemp: number | null, now: number, basis: PreheatBasis, why?: { thermal: ThermalParams; outdoor: number | null; sun: boolean }): void {
    const hold = decision.preheatHold ?? null;
    const run = rt.preheatRun;
    if (run) {
      const useful = !run.disturbed && run.modelHours >= PREHEAT_MIN_MODEL_H && run.aim - run.from >= PREHEAT_MIN_STEP_C;
      const elapsedH = (now - run.startedAt) / HOUR;
      if (!hold || hold.until !== run.until || hold.startedAt !== run.startedAt) {
        // the preheat has ended. A room that got there more than an hour before its time is let go in the very round it arrives
        // (it coasts, and preheats again when the model says), so arriving is counted here too: counting only the preheats
        // that were late or got there in their last hour would let the correction only ever go up (a room that is quicker than
        // its model would never be measured, and each late one raises it further).
        // When its time has come and the room is not there, it was late: the hours it would have needed at the pace it kept
        // (the last part is the slowest, so this is on the short side). Ended before its time by something else (a window, a
        // temperature set by hand, the arrival moved), it says nothing.
        const gained = roomTemp === null ? 0 : roomTemp - run.from;
        const stalled = now - run.maxAt > PREHEAT_STALL_MS;
        const arrived = !run.done && roomTemp !== null && roomTemp >= run.aim - 0.2;
        if (arrived && useful && decision.state !== 'shed') this.d.learning.recordPreheat(zone.id, basis, elapsedH / run.modelHours);
        else if (!run.done && !arrived && now >= run.until && useful && !stalled && gained >= 0.1) this.d.learning.recordPreheat(zone.id, basis, (elapsedH * (run.aim - run.from)) / gained / run.modelHours);
        rt.preheatRun = null;
      } else if (!run.done) {
        if (decision.state === 'shed') run.disturbed = true;
        if (roomTemp !== null && roomTemp > run.maxTemp + 0.05) {
          run.maxTemp = roomTemp;
          run.maxAt = now;
        }
        if (roomTemp !== null && roomTemp >= run.aim - 0.2) {
          if (useful) this.d.learning.recordPreheat(zone.id, basis, elapsedH / run.modelHours);
          run.done = true; // measured once; the hold may go on until its time
        }
      }
    }
    if (!rt.preheatRun && hold && hold.startedAt !== undefined && hold.modelHours !== undefined && hold.fromTemp !== undefined && hold.aim !== undefined && now < hold.until) {
      rt.preheatRun = { until: hold.until, startedAt: hold.startedAt, from: hold.fromTemp, modelHours: hold.modelHours, aim: hold.aim, disturbed: decision.state === 'shed', done: roomTemp !== null && roomTemp >= hold.aim - 0.2, maxTemp: roomTemp ?? hold.fromTemp, maxAt: now };
      if (hold.startedAt === now && why) this.d.log(this.preheatStartLine(zone, hold, basis, why));
    }
  }

  /**
   * Valve exercise (engine/valveExercise.ts): a water-heated room whose heat has not been on for the days set (a summer, a room
   * kept cool) gets its valve opened for 15 minutes from the hour set, so the valve and its actuator do not seize. In the heating
   * season the heat comes on every day and it never runs. Every start, wait and end is written in the log with why.
   */
  private exerciseOf(zone: ZoneConfig, rt: ZoneRuntime, now: number, roomTemp: number | null, heatingNow: boolean | null, hasThermostat: boolean, window: boolean): { target: number; until: number; days: number } | null {
    const cfg = this.d.getConfig().valveExercise;
    const lang = this.d.getLang();
    const tz = this.d.getTimezone();
    const block = exerciseBlock({ window, manual: !!rt.manualTarget && rt.manualTarget.until > now, shed: !!this.d.getShed(zone.id) });
    const ex = rt.exercise;
    if (ex) {
      if (heatingNow === true) ex.heat = true;
      else if (heatingNow === false && ex.heat === null) ex.heat = false;
      const stop = !cfg.enabled || valveSettleHours(zone.heatingType) === null || !hasThermostat ? 'off' : block;
      if (now < ex.until && !stop) return { target: ex.target, until: ex.until, days: ex.days };
      rt.exercise = null;
      if (stop) {
        // ended before its time: it is tried again later (today, if there is time, otherwise the next day)
        this.d.log(`[valve exercise] ${zone.name}: stopped early (${stop}); tried again later`);
        this.d.eventLog.add('zone', t(lang, 'log.exercise.stopped', { zone: zone.name, why: t(lang, `log.exercise.why.${stop}`) }));
        return null;
      }
      this.d.learning.markExercised(zone.id, now);
      const result = ex.heat === true ? 'heat' : ex.heat === false ? 'noHeat' : 'noSignal';
      this.d.log(`[valve exercise] ${zone.name}: done after ${EXERCISE_MINUTES} min; the thermostat ${result === 'heat' ? 'called for heat, so the valve opened' : result === 'noHeat' ? 'did not call for heat (its own maximum, or a floor limit?)' : 'does not say whether it heats'}; next in ${cfg.days} days unless the heat comes on before`);
      this.d.eventLog.add('zone', t(lang, `log.exercise.done.${result}`, { zone: zone.name, days: cfg.days }));
      return null;
    }
    if (!cfg.enabled || valveSettleHours(zone.heatingType) === null || !hasThermostat || heatingNow === true) return null;
    const parts = localParts(now, tz);
    // only looked at in the hours it may start (and the scan of the kept samples only then)
    if (!exerciseHours(cfg, parts.hour)) return null;
    const lastHeat = this.d.learning.lastHeatAt(zone.id);
    const lastDone = this.d.learning.exercisedAt(zone.id);
    const lastMoved = lastHeat === null ? lastDone : Math.max(lastHeat, lastDone ?? 0);
    if (!exerciseDue(cfg, parts.hour, now, lastMoved)) return null;
    const idleDays = Math.floor((now - (lastMoved as number)) / DAY);
    const moved = lastDone !== null && lastDone >= (lastHeat ?? 0) ? 'exercise' : 'heat';
    if (block) {
      const today = dateKey(parts);
      if (rt.exerciseWaitDay !== today) {
        rt.exerciseWaitDay = today;
        this.d.log(`[valve exercise] ${zone.name}: due (${idleDays} days without the valve opening) but waits: ${block}`);
        this.d.eventLog.add('zone', t(lang, 'log.exercise.wait', { zone: zone.name, days: idleDays, why: t(lang, `log.exercise.why.${block}`) }));
      }
      return null;
    }
    const target = exerciseTarget(roomTemp);
    rt.exercise = { target, until: now + EXERCISE_MINUTES * MIN, startedAt: now, days: idleDays, heat: null };
    const since = formatWhen(lastMoved as number, now, tz);
    this.d.log(
      `[valve exercise] ${zone.name}: the valve has not opened for ${idleDays} days (${moved === 'heat' ? 'heat last on' : 'last exercised'} ${since}; the limit is ${cfg.days} days): ` +
        `${target} °C for ${EXERCISE_MINUTES} min so the thermostat opens it and it does not seize`,
    );
    this.d.eventLog.add('zone', t(lang, `log.exercise.start.${moved}`, { zone: zone.name, days: idleDays, since, limit: cfg.days, target, min: EXERCISE_MINUTES }));
    return { target, until: rt.exercise.until, days: idleDays };
  }

  /** When the log last said that several water-heated rooms looked stuck at once (so it says it once, not every round). */
  private valvePlantLogged: Record<ValveKind, number> = { open: 0, closed: 0 };

  /**
   * A valve that sticks in a water-heated room (engine/valve.ts): checked on each new sample (every 10 minutes), told when it has held
   * for an hour (a warning on the room, which is also a notification and the Problem alarm, a line in the log and the flow
   * trigger), let go when it has been gone for two hours. When half or more of the water-heated rooms (at least two, of at
   * least three) look stuck the same way at once, it is not one valve but the heat source (the heat pump, the water
   * temperature, the mixing valve): no room is warned, and the log says so once.
   */
  private valveOf(zone: ZoneConfig, rt: ZoneRuntime, thermal: ThermalParams, now: number): Reason | null {
    const settle = valveSettleHours(zone.heatingType);
    if (settle === null) {
      if (rt.valve.kind !== null || rt.valveTold) Object.assign(rt, { valve: newValveState(), valveFinding: null, valveTold: false });
      return null;
    }
    const samples = this.d.learning.recent(zone.id, settle + VALVE_WINDOW_H + 0.5);
    const lastT = samples.length ? samples[samples.length - 1].t : null;
    if (lastT === null || now - lastT > 20 * 60000) rt.valveFinding = null;
    else if (lastT !== rt.valveSampleT) rt.valveFinding = checkValve(zone.heatingType, thermal.H, thermal.S, samples, now);
    rt.valveSampleT = lastT;
    stepValve(rt.valve, rt.valveFinding, now);
    const kind = rt.valve.kind;
    let plantWide = false;
    if (kind !== null) {
      const plant = this.d.getConfig().zones.filter((z) => z.enabled && valveSettleHours(z.heatingType) !== null);
      const same = plant.filter((z) => {
        const v = z.id === zone.id ? rt.valve : this.zoneRt.get(z.id)?.valve;
        return !!v && v.kind === kind && v.lastSeen !== null && now - v.lastSeen < 30 * 60000;
      });
      plantWide = plant.length >= 3 && same.length >= Math.max(2, Math.ceil(plant.length / 2));
      if (plantWide && rt.valve.alerted && now - this.valvePlantLogged[kind] > 12 * HOUR) {
        this.valvePlantLogged[kind] = now;
        this.d.log(`[valve] ${same.map((z) => z.name).join(', ')} all look like a valve stuck ${kind} at once: more likely the heat source (heat pump, water temperature, mixing valve) than one valve; no room is warned`);
      }
    }
    const show = rt.valve.alerted && !plantWide && rt.valve.last !== null;
    const f = rt.valve.last;
    if (show && !rt.valveTold && f) {
      this.d.log(
        `[valve] ${zone.name}: looks stuck ${f.kind}: ${f.gapC.toFixed(1)} °C ${f.kind === 'open' ? 'above' : 'below'} the wanted temperature with the heat ${f.kind === 'open' ? 'off' : 'on'} for ${f.hours.toFixed(1)} h;` +
          ` it changes ${f.slope.toFixed(2)} °C/h where such a room ${f.kind === 'open' ? 'cools' : 'warms'} ${f.expected.toFixed(2)} °C/h ${f.kind === 'open' ? 'with the heat off' : 'before heating'} (heat from the valve about ${Math.round(f.share * 100)} % of full)`,
      );
      this.d.emit?.({ type: 'valveStuck', zoneId: zone.id, zone: zone.name, kind: f.kind, gap: f.gapC });
    } else if (!show && rt.valveTold) {
      this.d.log(`[valve] ${zone.name}: ${plantWide ? 'no longer warned: several rooms look the same, so it is the heat source' : 'the room behaves as it should again'}`);
    }
    rt.valveTold = show;
    if (!show || !f) return null;
    const hours = Math.round((f.hours + (now - (rt.valve.since ?? now)) / HOUR) * 10) / 10;
    return { code: f.kind === 'open' ? 'warn.valveOpen' : 'warn.valveClosed', params: { gap: Math.round(f.gapC * 10) / 10, hours } };
  }

  /**
   * What a preheat that starts now was worked out from, for the log: when a room heats too early or too late, this says why
   * (a cold night, a high aim, a slow learned model or a large correction factor).
   */
  private preheatStartLine(zone: ZoneConfig, hold: { kind: 'plan' | 'arrival'; until: number; wanted: number; fromTemp?: number; modelHours?: number; aim?: number }, basis: PreheatBasis, why: { thermal: ThermalParams; outdoor: number | null; sun: boolean }): string {
    const tz = this.d.getTimezone();
    const f1 = (n: number) => n.toFixed(1);
    const factor = why.thermal.factor ?? 1;
    const leadH = leadFromModelHours(hold.modelHours ?? 0, factor) / HOUR;
    const what = hold.kind === 'arrival' ? 'the arrival' : 'the plan';
    const cap = why.thermal.capped;
    const held = cap ? ` (held at the ceiling for ${zone.heatingType}: ${f1(cap.capHours)} h; the room's own data said ${cap.saidHours === null ? 'it never gets there' : `${f1(cap.saidHours)} h`})` : '';
    const model = `${basis === 'learned' ? 'learned' : 'preset'} model, ${f1(why.thermal.heatUpHours)} h per 2 °C${held}`;
    return (
      `[preheat] ${zone.name}: starts for ${what} at ${formatWhen(hold.until, this.d.now(), tz)} (${f1(hold.wanted)} °C, aim ${f1(hold.aim ?? hold.wanted)} °C)` +
      ` from ${f1(hold.fromTemp ?? NaN)} °C, outdoor ${why.outdoor === null ? 'unknown (5 °C assumed)' : `${f1(why.outdoor)} °C`}:` +
      ` ${model}${why.sun ? ' and the sun forecast' : ''} says ${f1(hold.modelHours ?? 0)} h, × ${factor.toFixed(2)} learned from earlier preheats, with margin ${f1(leadH)} h`
    );
  }


  private publish(zone: ZoneConfig, snapshot: ZoneSnapshot): void {
    this.snapshots.set(zone.id, snapshot);
  }


  // ───────────────────────── snapshots and estimates ─────────────────────────

  disabledSnapshot(z: ZoneConfig): ZoneSnapshot {
    const lang = this.d.getLang();
    return {
      id: z.id,
      name: z.name,
      enabled: false,
      target: null,
      state: 'disabled',
      stateLabel: stateLabel(lang, 'disabled'),
      modeChoice: 'auto',
      zoneMode: null,
      reasonShort: t(lang, 'reason.disabled'),
      calcFormula: null,
      calcLines: [],
      reasonFull: [t(lang, 'reason.disabled')],
      warnings: [],
      roomTemp: null,
      thermostats: [],
      learned: null,
    };
  }

  private zoneHeating(devs: DeviceInfo[]): boolean | null {
    const signals = devs.map((d) => heatingSignal(d.capabilities, d.values)).filter((x): x is boolean => x !== null);
    if (!signals.length) return null;
    return signals.some(Boolean);
  }

  /**
   * Electricity (kW) that lowering this room can free.
   * 1. Thermostats that measure their own power: the measurement is used as it is (already electricity, no COP).
   * 2. Otherwise an estimate: the room's heat output (nominal) as electricity, i.e. divided by the heat pump COP for
   *    water floors, 1:1 for electric floors; without a nominal value a share of the heating plant's power or a default.
   *    A room that is known not to be calling for heat frees little right now.
   */
  private estimateKw(zone: ZoneConfig): number {
    const gw = this.d.gateway;
    const devs = zone.thermostats.filter((t) => t.enabled).map((t) => gw.getDevice(t.deviceId)).filter((d): d is DeviceInfo => !!d && d.available);
    // the room's own meter, else thermostats that measure their own power
    const metered = this.power.source(zone) === 'meter' ? this.power.read(zone, this.d.now()) : null;
    const measuredW = metered ?? devs.reduce((s, d) => s + (typeof d.values.measure_power === 'number' ? (d.values.measure_power as number) : 0), 0);
    if (measuredW > 50) return measuredW / 1000;
    const nominal = zone.shed.nominalKw;
    const idle = this.zoneHeating(devs) === false;
    const profile = heatingProfile(zone.heatingType);
    // heat pumps give less heat per kWh the colder it is: the COP at today's outdoor temperature
    const out = this.d.climate.getOutdoor();
    const outdoor = out.stale ? null : out.temp;
    let full: number;
    if (profile.power === 'plant') {
      // Water floors and radiators draw power at the heat pump, not in the room: closing a loop lowers the pump's power
      // later, once it no longer has to heat that room.
      if (nominal !== null) full = nominal / copAt(this.d.getConfig().savings.copCurves[this.d.getConfig().savings.plantType], outdoor);
      else {
        const plantId = this.d.getConfig().capacity.plantDeviceId;
        const plant = plantId ? gw.getDevice(plantId) : undefined;
        const plantKw = plant && typeof plant.values.measure_power === 'number' ? (plant.values.measure_power as number) / 1000 : 0;
        const waterRooms = this.d.getConfig().zones.filter((z) => z.enabled && heatingProfile(z.heatingType).power === 'plant');
        const callingForHeat = waterRooms.filter((z) => this.zoneHeating(z.thermostats.map((t) => gw.getDevice(t.deviceId)).filter((d): d is DeviceInfo => !!d)) === true).length;
        full = plantKw > 0.3 ? plantKw / Math.max(1, callingForHeat || waterRooms.length) : profile.defaultKw;
      }
    } else if (profile.power === 'airPump') {
      // the given number is heat output: the heat pump draws a quarter of it in mild weather, half in hard frost
      full = nominal !== null ? nominal / copAt(this.d.getConfig().savings.airCopCurve, outdoor) : profile.defaultKw;
    } else {
      // electric heating 1:1; a fire frees no electricity unless its (electric) output is given
      full = nominal ?? profile.defaultKw;
    }
    return idle ? full * 0.3 : full;
  }
}
