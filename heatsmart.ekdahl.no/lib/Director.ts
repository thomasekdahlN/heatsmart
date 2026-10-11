import { Actuator, ActuatorRuntime } from './Actuator';
import { CapacityEvent, CapacityGuard, CapacitySnapshot } from './capacity/CapacityGuard';
import { defaultLagMinutes, ShedZoneInfo } from './capacity/shedPlanner';
import { LearningService } from './learning/LearningService';
import { PriceService } from './price/PriceService';
import { SavingsLedger, savingsStep } from './savings';
import { ClimateService } from './climate/ClimateService';
import { defaultConfig, defaultZone, sanitizeConfig, SETTINGS_KEYS } from './config';
import { evaluateZone } from './engine/pipeline';
import { seedModel, zoneThermal } from './engine/thermal';
import { DropDetector } from './engine/drop';
import { homeSetpointAt } from './engine/setpoints';
import { newWindowRuntime, updateWindow, WindowRuntime } from './engine/window';
import { EventLog } from './EventLog';
import { DeviceGateway, DeviceInfo } from './gateway/DeviceGateway';
import { t } from './i18n';
import { renderDecision, renderReason, stateLabel } from './Reasons';
import {
  computeHouseState,
  computePersonState,
  ForcedHouse,
  parseLastSeen,
  PersonRuntime,
} from './presence/PresenceModel';
import { computeStays, nextArrival } from './presence/schedule';
import {
  detectFamily,
  heatingSignal,
  isHeatSmartDevice,
  isThermostatCandidate,
  plausibleIndoor,
  roundToStep,
  suggestContactKind,
  suggestHeatingType,
} from './adapters/thermostat';
import { SolarService, SolarStatus } from './solar/SolarService';
import { facingDegrees } from './solar/sun';
import { canShed, explainHeater, freshHeaterRuntime, heaterShedId, HeaterRuntime } from './waterHeater';
import { formatAgoCompact, formatWhen, isoWeek, localParts, zonedToUtc } from './time';
import {
  Config,
  Decision,
  HouseState,
  Lang,
  Mode,
  OverrideMode,
  OverrideTarget,
  PersonState,
  Reason,
  ZoneConfig,
  ContactRef,
  WaterHeaterConfig,
  ZoneModeChoice,
  ZoneState,
} from './types';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): any;
  clearTimeout(h: any): void;
  setInterval(fn: () => void, ms: number): any;
  clearInterval(h: any): void;
}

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
  learned: { heatUpHours: number; coastHours: number; source: { heatUp: 'learned' | 'preset'; coast: 'learned' | 'preset' }; idleSegments: number; heatSegments: number; k: number; H: number; S: number; sunSegments: number; presetK: number; presetH: number; usable: boolean } | null;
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

interface ZoneRuntime {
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
}

interface PersistedRuntime {
  persons: Record<string, PersonRuntime>;
  manualPresence: Record<string, boolean>;
  forced: ForcedHouse | null;
  zones: Record<string, Pick<ZoneRuntime, 'modeOverride' | 'manualTarget' | 'arrivalOverride' | 'lastMotionAt'>>;
  actuator: ActuatorRuntime;
  heaters: Record<string, HeaterRuntime>;
  /** window/door and motion sensors HeatSmart has already seen; null until the first look. Anything new is added to its room. */
  knownSensors: string[] | null;
}

export interface DirectorDeps {
  store: Store;
  gateway: DeviceGateway;
  climate: ClimateService;
  price: PriceService;
  learning: LearningService;
  /** sunlight forecast; without it (or when it is down) the app runs as before */
  solar?: SolarService;
  timers: Timers;
  getTimezone: () => string;
  getLang: () => Lang;
  log: (msg: string) => void;
  emit?: (e: DirectorEvent) => void;
  now?: () => number;
}

const MIN = 60000;
/** Motion that has stayed "on" longer than this is a stuck sensor. */
const MOTION_STUCK_MS = 30 * 60000;
const HOUR = 3600000;

/** When a motion sensor started saying "motion" without ever letting go, or null if it is behaving. */
function motionStuckSince(d: DeviceInfo | undefined, now: number): number | null {
  if (!d || d.values.alarm_motion !== true) return null;
  const since = d.updated?.alarm_motion;
  return since !== undefined && now - since > MOTION_STUCK_MS ? since : null;
}
const FULL_REFRESH_MS = 5 * MIN;

export class Director {
  private config: Config;
  private rt: PersistedRuntime;
  private zoneRt = new Map<string, ZoneRuntime>();
  private actuator: Actuator;
  private eventLog: EventLog;
  private snapshots = new Map<string, ZoneSnapshot>();
  private lastKey = new Map<string, string>();
  private lastLoggedTarget = new Map<string, number>();
  private pendingWrites: Array<Promise<unknown>> = [];
  /** last thermostat setpoint we have seen per device, to ignore repeated/initial events */
  private targetSeen = new Map<string, number>();
  private lastDecision = new Map<string, Decision>();
  private personStates: PersonState[] = [];
  private house: HouseState = { mode: 'home', since: 0, source: 'none' };
  private roomSinks = new Map<string, RoomSink>();
  private houseSink: HouseSink | null = null;
  private interval: any = null;
  private guardInterval: any = null;
  private guard: CapacityGuard;
  private ledger: SavingsLedger;
  private lastSavingsAt = 0;
  private lastLedgerSave = 0;
  private debounce: any = null;
  private ticking = false;
  private again = false;
  private lastRefresh = 0;
  private lastPersisted = '';
  private started = false;

  constructor(private readonly deps: DirectorDeps) {
    this.config = sanitizeConfig(deps.store.get(SETTINGS_KEYS.config) ?? defaultConfig());
    const raw = (deps.store.get(SETTINGS_KEYS.runtime) ?? {}) as Partial<PersistedRuntime>;
    this.rt = {
      persons: raw.persons ?? {},
      manualPresence: raw.manualPresence ?? {},
      forced: raw.forced ?? null,
      zones: raw.zones ?? {},
      actuator: { originals: raw.actuator?.originals ?? {}, lastWrite: raw.actuator?.lastWrite ?? {} },
      heaters: raw.heaters ?? {},
      knownSensors: Array.isArray(raw.knownSensors) ? raw.knownSensors : null,
    };
    this.actuator = new Actuator(deps.gateway, this.rt.actuator, deps.log, () => this.now());
    this.eventLog = new EventLog(deps.store, SETTINGS_KEYS.log, () => this.now(), deps.timers);
    this.ledger = new SavingsLedger(deps.store, SETTINGS_KEYS.savings);
    this.guard = new CapacityGuard({
      getConfig: () => this.config,
      gateway: deps.gateway,
      getTimezone: deps.getTimezone,
      now: () => this.now(),
      store: deps.store,
      storeKey: SETTINGS_KEYS.capacity,
      log: deps.log,
      getZones: () => this.shedZones(),
      onShedChange: () => this.requestTick(0),
      emit: (e) => {
        deps.emit?.({ type: 'capacity', event: e });
      },
    });
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  private lang(): Lang {
    return this.deps.getLang();
  }

  // ───────────────────────── lifecycle ─────────────────────────

  /** `background`: return as soon as the devices are known; the first evaluation runs on its own. */
  async start(background = false): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      await this.deps.gateway.refresh();
      this.lastRefresh = this.now();
    } catch (err) {
      this.deps.log(`[director] initial refresh failed: ${(err as Error).message}`);
    }
    this.reconcileDevices();
    await this.dedupeThermostats();
    this.pruneZonesWithoutThermostat();
    this.syncSubscriptions();
    if (background) void this.tick();
    else await this.tick();
    this.interval = this.deps.timers.setInterval(() => void this.tick(), MIN);
    this.guardInterval = this.deps.timers.setInterval(() => this.guardTick(), 10000);
  }

  private guardTick(): void {
    try {
      this.guard.tick();
    } catch (err) {
      this.deps.log(`[director] capacity guard failed: ${(err as Error).message}`);
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    if (this.interval) this.deps.timers.clearInterval(this.interval);
    if (this.guardInterval) this.deps.timers.clearInterval(this.guardInterval);
    this.guardInterval = null;
    this.guard.save();
    this.ledger.save();
    this.deps.learning.saveIfDue(true);
    if (this.debounce) this.deps.timers.clearTimeout(this.debounce);
    this.interval = null;
    this.debounce = null;
    this.eventLog.flush();
    this.persist(true);
    this.deps.gateway.destroy();
  }

  requestTick(delayMs = 1500): void {
    if (!this.started) return;
    if (this.debounce) this.deps.timers.clearTimeout(this.debounce);
    this.debounce = this.deps.timers.setTimeout(() => {
      this.debounce = null;
      void this.tick();
    }, delayMs);
  }

  // ───────────────────────── config & discovery ─────────────────────────

  getConfig(): Config {
    return this.config;
  }

  /**
   * A thermostat may belong to one room only. Older settings could list the same thermostat in a room and in
   * its parent zone (for example "2nd floor"); it stays in the room it is really placed in.
   */
  /** Removes HeatSmart's own room/house devices from any room's thermostat list. */
  private dropOwnDevices(zones: ZoneConfig[]): ZoneConfig[] {
    return zones.map((z) => {
      const kept = z.thermostats.filter((t) => {
        const d = this.deps.gateway.getDevice(t.deviceId);
        return !(d && isHeatSmartDevice(d.driverId, d.capabilities));
      });
      return kept.length === z.thermostats.length ? z : { ...z, thermostats: kept };
    });
  }

  private async dedupeThermostats(): Promise<void> {
    this.config = { ...this.config, zones: this.dropOwnDevices(this.config.zones) };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
    const owner = new Map<string, string>();
    let changed = false;
    const zones = this.config.zones.map((z) => ({ ...z, thermostats: [...z.thermostats] }));
    const placed = (deviceId: string) => this.deps.gateway.getDevice(deviceId)?.zoneId;
    for (const z of zones) {
      for (const t of z.thermostats) {
        const current = owner.get(t.deviceId);
        if (current === undefined || placed(t.deviceId) === z.id) owner.set(t.deviceId, z.id);
      }
    }
    for (const z of zones) {
      const kept = z.thermostats.filter((t) => owner.get(t.deviceId) === z.id);
      if (kept.length !== z.thermostats.length) {
        z.thermostats = kept;
        changed = true;
      }
    }
    if (!changed) return;
    this.config = { ...this.config, zones };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
  }

  /**
   * Keeps the room list true to Homey: devices that were removed (or replaced) disappear from the rooms, and a
   * thermostat that was added to a room HeatSmart controls starts out active. Nothing is touched when the device list
   * could not be read, so a failed refresh never empties a room.
   */
  reconcileDevices(): boolean {
    const gw = this.deps.gateway;
    const all = gw.getDevices();
    if (all.length === 0) return false;
    const own = (d: DeviceInfo) => isHeatSmartDevice(d.driverId, d.capabilities);
    const exists = (id: string) => all.some((d) => d.id === id && !own(d));
    const configured = new Set(this.config.zones.map((z) => z.id));
    // a thermostat that now sits in another room HeatSmart controls moves there
    const moved = (z: ZoneConfig, t: { deviceId: string }) => {
      const d = all.find((x) => x.id === t.deviceId);
      return !!d && d.zoneId !== z.id && configured.has(d.zoneId);
    };
    const taken = new Set(this.config.zones.flatMap((z) => z.thermostats.filter((t) => !moved(z, t)).map((t) => t.deviceId)));
    let changed = false;
    // sensors that appeared since the last look go to the room they are placed in (or the nearest room HeatSmart controls above it)
    const isSensor = (d: DeviceInfo) => !own(d) && (d.capabilities.includes('alarm_motion') || d.capabilities.includes('alarm_contact'));
    const sensors = all.filter(isSensor);
    const known = new Set(this.rt.knownSensors ?? sensors.map((d) => d.id)); // the first look only takes stock
    const newSensors = sensors.filter((d) => !known.has(d.id));
    const parentOf = new Map(gw.getZones().map((zn) => [zn.id, zn.parent]));
    const roomFor = (zoneId: string): string | null => {
      for (let id: string | null | undefined = zoneId, hops = 0; id && hops < 20; id = parentOf.get(id), hops++) if (configured.has(id)) return id;
      return null;
    };
    const newMotion = new Map<string, string[]>();
    const newContacts = new Map<string, ContactRef[]>();
    for (const d of newSensors) {
      const room = roomFor(d.zoneId);
      if (!room) continue;
      if (d.capabilities.includes('alarm_motion')) newMotion.set(room, [...(newMotion.get(room) ?? []), d.id]);
      if (d.capabilities.includes('alarm_contact')) {
        const kind = suggestContactKind(d.name) ?? 'window'; // not recognised from the name: treat as a window, the safe choice for heating
        if (kind !== 'interiorDoor') newContacts.set(room, [...(newContacts.get(room) ?? []), { deviceId: d.id, kind }]);
      }
    }
    this.rt.knownSensors = sensors.map((d) => d.id);
    const zones = this.config.zones.map((z) => {
      const added = all
        .filter((d) => d.zoneId === z.id && !own(d) && isThermostatCandidate(d.class, d.capabilities) && !taken.has(d.id))
        .map((d) => ({ deviceId: d.id, enabled: true }));
      for (const t of added) taken.add(t.deviceId);
      const thermostats = [...z.thermostats.filter((t) => exists(t.deviceId) && !moved(z, t)), ...added];
      const addedContacts = (newContacts.get(z.id) ?? []).filter((c) => !z.contacts.some((x) => x.deviceId === c.deviceId));
      const addedMotion = (newMotion.get(z.id) ?? []).filter((m) => !z.motionDeviceIds.includes(m));
      const contacts = [...z.contacts.filter((c) => exists(c.deviceId)), ...addedContacts];
      const motionDeviceIds = [...z.motionDeviceIds.filter(exists), ...addedMotion];
      const tempSensorId = z.tempSensorId && !exists(z.tempSensorId) ? null : z.tempSensorId;
      if (added.length === 0 && addedContacts.length === 0 && addedMotion.length === 0 && thermostats.length === z.thermostats.length && contacts.length === z.contacts.length && motionDeviceIds.length === z.motionDeviceIds.length && tempSensorId === z.tempSensorId) return z;
      changed = true;
      const gone = z.thermostats.filter((t) => !exists(t.deviceId) || moved(z, t)).length + (z.contacts.length - contacts.length) + (z.motionDeviceIds.length - motionDeviceIds.length) + (tempSensorId !== z.tempSensorId ? 1 : 0);
      if (gone > 0) this.deps.log(`[director] ${z.name}: ${gone} removed device(s) dropped`);
      if (addedContacts.length + addedMotion.length > 0) this.deps.log(`[director] ${z.name}: ${addedContacts.length + addedMotion.length} new sensor(s) added`);
      if (added.length > 0) this.deps.log(`[director] ${z.name}: ${added.length} new thermostat(s) added and active`);
      return { ...z, thermostats, contacts, motionDeviceIds, tempSensorId };
    });
    this.persist(false);
    if (!changed) return false;
    this.config = { ...this.config, zones };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
    this.pruneZonesWithoutThermostat();
    return true;
  }

  /** A room without any thermostat can do nothing: it is never kept, shown or selectable. */
  private pruneZonesWithoutThermostat(): void {
    const kept = this.config.zones.filter((z) => z.thermostats.length > 0);
    if (kept.length === this.config.zones.length) return;
    for (const z of this.config.zones) {
      if (kept.includes(z)) continue;
      this.snapshots.delete(z.id);
      this.zoneRt.delete(z.id);
    }
    this.config = { ...this.config, zones: kept };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
  }

  async saveConfig(raw: unknown): Promise<Config> {
    const next = sanitizeConfig(raw);
    next.zones = this.dropOwnDevices(next.zones).filter((z) => z.thermostats.length > 0);
    const removed = this.config.zones.filter((z) => !next.zones.some((n) => n.id === z.id));
    for (const z of removed) await this.releaseZone(z);
    await this.releaseHeaters(this.config.waterHeaters, next.waterHeaters);
    // a person whose source changed starts from scratch: the old state belongs to the old source
    for (const p of next.persons) {
      const before = this.config.persons.find((x) => x.id === p.id);
      if (before && (before.source.type !== p.source.type || before.source.id !== p.source.id)) {
        delete this.rt.persons[p.id];
        delete this.rt.manualPresence[p.id];
      }
    }
    this.config = next;
    this.deps.store.set(SETTINGS_KEYS.config, next);
    this.reconcileDevices(); // a page that was open while a device was removed or added must not bring the old list back
    for (const z of this.config.zones) if (!z.enabled) this.publish(z, this.disabledSnapshot(z));
    this.syncSubscriptions();
    this.requestTick(200);
    return this.config;
  }

  /** Creates a default zone config for a Homey zone (called when a room device is added). */
  async ensureZone(zoneId: string): Promise<ZoneConfig | null> {
    const existing = this.config.zones.find((z) => z.id === zoneId);
    if (existing) return existing;
    const info = this.deps.gateway.getZones().find((z) => z.id === zoneId);
    if (!info) return null;
    const tree = new Set(this.deps.gateway.zoneTree(zoneId));
    const devs = this.deps.gateway.getDevices().filter((d) => tree.has(d.zoneId) && !isHeatSmartDevice(d.driverId, d.capabilities));
    // a thermostat belongs to the Homey zone it is placed in, never to that zone's parents
    const thermostats = devs.filter((d) => d.zoneId === zoneId && isThermostatCandidate(d.class, d.capabilities));
    const zone = defaultZone(zoneId, info.name, thermostats[0] ? suggestHeatingType(thermostats[0].capabilities) : 'hydronic');
    if (thermostats.length === 0) return null; // no thermostat, no room
    zone.thermostats = thermostats.map((d) => ({ deviceId: d.id, enabled: true }));
    zone.contacts = devs
      .filter((d) => d.capabilities.includes('alarm_contact'))
      .map((d) => ({ deviceId: d.id, kind: suggestContactKind(d.name) }))
      .filter((c): c is { deviceId: string; kind: NonNullable<typeof c.kind> } => c.kind !== null && c.kind !== 'interiorDoor');
    zone.motionDeviceIds = devs.filter((d) => d.capabilities.includes('alarm_motion')).map((d) => d.id);
    this.config = { ...this.config, zones: [...this.config.zones, zone] };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
    this.syncSubscriptions();
    this.requestTick(200);
    return zone;
  }

  /** Refreshes the device/zone cache (used before showing pick-lists). */
  async refreshDevices(maxAgeMs = 0): Promise<void> {
    if (maxAgeMs > 0 && this.now() - this.lastRefresh < maxAgeMs) return;
    await this.deps.gateway.refresh();
    this.lastRefresh = this.now();
    if (this.reconcileDevices()) this.requestTick(500);
    this.syncSubscriptions();
  }

  /** What the settings page can offer the user to pick from. */
  discover() {
    const gw = this.deps.gateway;
    const zones = gw.getZones();
    const devices = gw.getDevices().filter((d) => !isHeatSmartDevice(d.driverId, d.capabilities)); // never offer HeatSmart's own devices
    const byZoneTree = (zoneId: string) => {
      const tree = new Set(gw.zoneTree(zoneId));
      return devices.filter((d) => tree.has(d.zoneId));
    };
    const seenOf = (d: DeviceInfo) => {
      const times = Object.values(d.updated);
      return times.length ? Math.max(...times) : null;
    };
    // the room a device is in, by its own name only (no floor or parent zones in front)
    const roomOf = (zoneId: string) => gw.zonePath(zoneId).split(' > ').pop() ?? '';
    const brief = (d: DeviceInfo) => ({ id: d.id, name: d.name, zone: roomOf(d.zoneId), seen: seenOf(d), available: d.available });
    const thermostatZones = zones
      .map((z) => {
        const inZone = byZoneTree(z.id);
        return {
          id: z.id,
          name: z.name,
          configured: this.config.zones.some((c) => c.id === z.id),
          thermostats: inZone
            .filter((d) => d.zoneId === z.id && isThermostatCandidate(d.class, d.capabilities))
            .map((d) => ({ ...brief(d), family: detectFamily(d.capabilities), suggestedType: suggestHeatingType(d.capabilities) })),
        };
      })
      .filter((z) => z.thermostats.length > 0);
    const zoneDevices: Record<string, unknown> = {};
    for (const z of zones) {
      const inZone = byZoneTree(z.id);
      zoneDevices[z.id] = {
        contacts: inZone
          .filter((d) => d.capabilities.includes('alarm_contact'))
          .map((d) => ({ ...brief(d), suggestedKind: suggestContactKind(d.name), open: d.values.alarm_contact === true })),
        motion: inZone.filter((d) => d.capabilities.includes('alarm_motion')).map((d) => ({ ...brief(d), stuckSince: motionStuckSince(d, this.now()) })),
        tempSensors: inZone.filter((d) => d.capabilities.includes('measure_temperature') && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
      };
    }
    return {
      zones: thermostatZones,
      zoneDevices,
      users: gw.getUsers().map((u) => ({ id: u.id, name: u.name })),
      presenceDevices: devices.filter((d) => typeof d.values.presence === 'boolean').map(brief),
      switches: devices.filter((d) => d.capabilities.includes('onoff') && d.class !== 'light' && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
      powerDevices: devices.filter((d) => d.capabilities.includes('measure_power') && d.class !== 'evcharger').map(brief),
      outdoorCandidates: devices.filter((d) => d.capabilities.includes('measure_temperature') && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
    };
  }

  // ───────────────────────── user actions ─────────────────────────

  setHouseMode(choice: 'auto' | Mode, hours?: number): void {
    const now = this.now();
    if (choice === 'auto') this.rt.forced = null;
    else if (choice === 'home') this.rt.forced = { mode: 'home', startedAt: now, until: now + (hours ?? this.config.presence.forcedHomeHours) * HOUR };
    else this.rt.forced = { mode: choice, startedAt: now, until: hours ? now + hours * HOUR : null };
    this.requestTick(0);
  }

  setZoneMode(zoneId: string, choice: ZoneModeChoice, hours?: number): boolean {
    const zone = this.config.zones.find((z) => z.id === zoneId);
    if (!zone) return false;
    const rt = this.zrt(zoneId);
    const now = this.now();
    rt.manualTarget = null;
    if (choice === 'auto') rt.modeOverride = null;
    else if (choice === 'boost') rt.modeOverride = { mode: 'boost', until: now + (hours ?? this.config.boostHours) * HOUR };
    else rt.modeOverride = { mode: choice, until: now + (hours ?? this.config.modeOverrideHours) * HOUR };
    this.requestTick(0);
    return true;
  }

  setZoneTarget(zoneId: string, value: number): boolean {
    const zone = this.config.zones.find((z) => z.id === zoneId);
    if (!zone || !Number.isFinite(value)) return false;
    const rt = this.zrt(zoneId);
    rt.manualTarget = { target: Math.min(30, Math.max(5, value)), until: this.now() + this.config.manualOverrideHours * HOUR };
    rt.modeOverride = null;
    this.requestTick(0);
    return true;
  }

  /** The coming visits of a person as edited on the page (not yet saved), plus the current ISO week. */
  previewStays(rawPerson: unknown, weeks = 8): { week: number; stays: Array<{ start: number; end: number }> } {
    const person = sanitizeConfig({ persons: [rawPerson] }).persons[0];
    const now = this.now();
    const tz = this.deps.getTimezone();
    const p = localParts(now, tz);
    const stays = person ? computeStays(person, now, tz, 8, weeks * 7).filter((s) => s.end > now).slice(0, 6) : [];
    return { week: isoWeek(p.year, p.month, p.day), stays };
  }

  setPersonPresent(personId: string, present: boolean): boolean {
    if (!this.config.persons.some((p) => p.id === personId)) return false;
    this.rt.manualPresence[personId] = present;
    this.requestTick(0);
    return true;
  }

  /** Flow action: expect an arrival at a given time (ms) so the room preheats for it. */
  setArrival(zoneId: string, at: number): boolean {
    if (!this.config.zones.some((z) => z.id === zoneId)) return false;
    this.zrt(zoneId).arrivalOverride = at;
    this.requestTick(0);
    return true;
  }

  // ───────────────────────── devices (wrapper sinks) ─────────────────────────

  registerRoomDevice(zoneId: string, sink: RoomSink): void {
    this.roomSinks.set(zoneId, sink);
    const snap = this.snapshots.get(zoneId);
    if (snap) sink.update(snap);
  }
  unregisterRoomDevice(zoneId: string): void {
    this.roomSinks.delete(zoneId);
  }
  registerHouseDevice(sink: HouseSink): void {
    this.houseSink = sink;
    sink.update(this.houseSnapshot());
  }
  unregisterHouseDevice(): void {
    this.houseSink = null;
  }

  /** Called when the user deletes a room device: hands the thermostats back. */
  async removeZone(zoneId: string): Promise<void> {
    const zone = this.config.zones.find((z) => z.id === zoneId);
    if (!zone) return;
    await this.releaseZone(zone);
    this.config = { ...this.config, zones: this.config.zones.filter((z) => z.id !== zoneId) };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
    this.snapshots.delete(zoneId);
    this.zoneRt.delete(zoneId);
    delete this.rt.zones[zoneId];
    this.syncSubscriptions();
  }

  private async releaseZone(zone: ZoneConfig): Promise<void> {
    await this.actuator.release(zone);
  }

  // ───────────────────────── status ─────────────────────────

  getStatus() {
    return {
      now: this.now(),
      house: this.houseSnapshot(),
      // what the config says wins over an older snapshot: a room that was just switched off must not linger
      zones: this.config.zones.map((z) => {
        const snap = this.snapshots.get(z.id);
        // a room without any enabled thermostat cannot be controlled, so it does not count as active either
        return z.enabled && snap?.enabled && z.thermostats.some((t) => t.enabled) ? snap : this.disabledSnapshot(z);
      }),
      outdoor: this.deps.climate.getOutdoor(),
      forecastMax: this.deps.climate.getForecastMax(),
      capacity: this.guard.getSnapshot(),
      solar: this.solarStatus(),
      waterHeaters: this.heaterSnapshots(),
      price: {
        type: this.config.price.type,
        zone: this.config.price.zone,
        nokPerKwh: this.deps.price.nokPerKwh(this.now()),
        level: this.deps.price.level(this.now()),
        hasData: this.deps.price.hasData(),
      },
      savings: this.ledger.summary(this.now(), this.deps.getTimezone()),
    };
  }

  getCapacity(): CapacitySnapshot {
    return this.guard.getSnapshot();
  }

  /** Flow action: sets the kW limit for the current month. */
  setMonthLimit(kw: number): boolean {
    if (!Number.isFinite(kw) || kw < 0) return false;
    const month = localParts(this.now(), this.deps.getTimezone()).month;
    const limits = [...this.config.capacity.limitsKw];
    limits[month - 1] = Math.min(100, kw);
    this.config = { ...this.config, capacity: { ...this.config.capacity, limitsKw: limits } };
    this.deps.store.set(SETTINGS_KEYS.config, this.config);
    return true;
  }

  getPriceLevel(): 'cheap' | 'normal' | 'expensive' | null {
    return this.deps.price.level(this.now());
  }

  getLog(limit = 100) {
    return this.eventLog.list(limit);
  }

  /** The whole log as CSV (time in ISO format, local time zone offset omitted). */
  /** Text as a table the owner's spreadsheet understands: Norwegian ones use semicolons and decimal commas, others commas and points. */
  private tableFormat(): { sep: string; num: (n: number | null, decimals: number) => string; stamp: (ms: number) => string } {
    const no = this.lang() === 'no';
    const tz = this.deps.getTimezone();
    return {
      sep: no ? ';' : ',',
      num: (n, decimals) => (n === null ? '' : no ? n.toFixed(decimals).replace('.', ',') : n.toFixed(decimals)),
      stamp: (ms) => {
        const p = localParts(ms, tz);
        const two = (v: number) => String(v).padStart(2, '0');
        return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
      },
    };
  }

  /** The hourly history of every room for as far back as it is kept (four months), as a table. */
  exportHistoryCsv(): { filename: string; content: string } {
    const f = this.tableFormat();
    const tz = this.deps.getTimezone();
    const lines = [t(this.lang(), 'csv.history.header', { tz }).split(',').join(f.sep)];
    for (const z of this.config.zones) {
      for (const h of this.deps.learning.history(z.id)) {
        lines.push([f.stamp(h.t), `"${z.name.replace(/"/g, '""')}"`, f.num(h.temp, 1), f.num(h.target, 1), f.num(h.outdoor, 1), h.heatShare === null ? '' : String(h.heatShare), h.sun === null ? '' : String(h.sun)].join(f.sep));
      }
    }
    return { filename: 'heatsmart-history.csv', content: lines.join('\n') };
  }

  /** The hourly sun forecast kept (four months), as a table. */
  exportSunCsv(): { filename: string; content: string } {
    const f = this.tableFormat();
    const tz = this.deps.getTimezone();
    const lines = [t(this.lang(), 'csv.sun.header', { tz }).split(',').join(f.sep)];
    for (const [sec, dni, dhi] of this.deps.solar?.hourly() ?? []) lines.push([f.stamp(sec * 1000), String(dni), String(dhi)].join(f.sep));
    return { filename: 'heatsmart-sun.csv', content: lines.join('\n') };
  }

  exportLogCsv(): { filename: string; content: string } {
    const tz = this.deps.getTimezone();
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const stamp = (ms: number) => {
      const p = localParts(ms, tz);
      const two = (n: number) => String(n).padStart(2, '0');
      return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}:${two(p.second)}`;
    };
    const rows = this.eventLog.list(300).reverse().map((e) => `${stamp(e.t)},${esc(e.text)}`);
    return { filename: 'heatsmart-log.csv', content: [t(this.lang(), 'csv.header', { tz }), ...rows].join('\n') };
  }

  getHistory(zoneId: string) {
    return this.deps.learning.recent(zoneId, 48);
  }

  getCurves() {
    const now = this.now();
    return {
      now,
      price: this.deps.price.curve(now, 36),
      power: this.guard.getHistory(),
      limitKw: this.guard.getSnapshot().limitKw,
    };
  }

  getSnapshot(zoneId: string): ZoneSnapshot | undefined {
    return this.snapshots.get(zoneId);
  }

  private houseSnapshot(): HouseSnapshot {
    const lang = this.lang();
    return {
      mode: this.house.mode,
      since: this.house.since,
      source: this.house.source,
      forced: this.house.source === 'forced',
      reason: renderReason(lang, { code: 'rule.house', params: { mode: this.house.mode, source: this.house.source, since: this.house.since > 0 ? formatAgoCompact(this.now() - this.house.since, lang) : '–' } }, false),
      persons: this.personStates.map((p) => ({ id: p.id, name: p.name, state: p.state, since: p.since, present: p.present, leftAt: p.leftAt, unresolved: !!p.unresolved })),
      projectedKw: this.guard.getSnapshot().projectedKw,
      monthPeakKw: this.guard.getSnapshot().monthPeakWithCurrentKw,
      shedCount: this.guard.getSnapshot().shedRooms.length,
    };
  }

  private disabledSnapshot(z: ZoneConfig): ZoneSnapshot {
    const lang = this.lang();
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

  // ───────────────────────── tick ─────────────────────────

  private zrt(zoneId: string): ZoneRuntime {
    let rt = this.zoneRt.get(zoneId);
    if (!rt) {
      const saved = this.rt.zones[zoneId];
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
      };
      this.zoneRt.set(zoneId, rt);
    }
    return rt;
  }

  async tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return;
    }
    this.ticking = true;
    let pending: number | null = null;
    try {
      const now = this.now();
      if (now - this.lastRefresh >= FULL_REFRESH_MS) {
        await this.deps.gateway.refresh();
        this.lastRefresh = now;
        this.reconcileDevices();
        this.syncSubscriptions();
      } else {
        await this.deps.gateway.refreshUsers();
      }
      await this.deps.climate.update();
      await this.updateSolar();
      await this.deps.price.update();
      this.deps.learning.analyzeIfDue(this.config.zones); // always learning
      this.updatePersons(now);
      this.updateHouse(now);
      const tz = this.deps.getTimezone();
      const arrivals: Record<string, number | null> = {};
      for (const p of this.config.persons) arrivals[p.id] = nextArrival(p, now, tz);
      this.pendingWrites = [];
      for (const zone of this.config.zones) {
        const p = await this.evaluateOne(zone, now, arrivals);
        if (p !== null && (pending === null || p < pending)) pending = p;
      }
      await Promise.all(this.pendingWrites);
      this.accumulateSavings(now);
      this.deps.learning.saveIfDue();
      if (now - this.lastLedgerSave > 10 * MIN) {
        this.lastLedgerSave = now;
        this.ledger.save();
      }
      this.pushHouse();
      await this.applyWaterHeaters(now);
      this.seedTargetsSeen();
      this.persist(false);
    } catch (err) {
      this.deps.log(`[director] tick failed: ${(err as Error).message}`);
    } finally {
      this.ticking = false;
      if (this.again) {
        this.again = false;
        this.requestTick(500);
      } else if (pending !== null) this.requestTick(pending + 200);
    }
  }

  private personRaw(p: Config['persons'][number], now: number): { present: boolean | null; seed: number | null } {
    if (p.source.type === 'manual') return { present: this.rt.manualPresence[p.id] ?? true, seed: null };
    if (p.source.type === 'user') {
      const u = this.deps.gateway.getUsers().find((x) => x.id === p.source.id);
      return { present: u ? u.present : null, seed: null };
    }
    const dev = p.source.id ? this.deps.gateway.getDevice(p.source.id) : undefined;
    const present = dev && typeof dev.values.presence === 'boolean' ? (dev.values.presence as boolean) : null;
    const tz = this.deps.getTimezone();
    const seed = parseLastSeen(dev?.values.lastseen_datetime, (y, m, d, h, mi) => zonedToUtc(y, m, d, h, mi, tz));
    return { present, seed: seed !== null && seed <= now ? seed : null };
  }

  private updatePersons(now: number): void {
    const states: PersonState[] = [];
    for (const p of this.config.persons) {
      const raw = this.personRaw(p, now);
      const prev = this.rt.persons[p.id];
      // someone first seen away has no known departure: no grace period, they count as away right away
      const firstAway = raw.seed !== null ? raw.seed : now - this.config.presence.awayDelayHours * HOUR;
      if (!prev) {
        this.rt.persons[p.id] = { present: raw.present, since: raw.present === false ? firstAway : now, arrivedAt: raw.present === true ? now : null };
      } else if (raw.present === null && prev.present !== null) {
        // an unreadable value (device briefly unavailable, restart, empty reading) is not a change: keep the last known state
      } else if (prev.present !== raw.present) {
        if (raw.present === true && prev.present === false && this.rt.forced?.mode === 'home' && p.countsForHouse) {
          this.rt.forced = null;
        }
        const since = raw.present === false && prev.present === null ? firstAway : now;
        this.rt.persons[p.id] = { present: raw.present, since, arrivedAt: raw.present === true ? now : prev.arrivedAt ?? null };
      }
      const st = computePersonState(p, this.rt.persons[p.id], this.config.presence, now);
      // without any reading the person cannot say anything about the house: leave them out and flag it
      if (this.rt.persons[p.id].present === null) {
        st.unresolved = true;
        st.countsForHouse = false;
      }
      states.push(st);
    }
    for (const id of Object.keys(this.rt.persons)) if (!this.config.persons.some((p) => p.id === id)) delete this.rt.persons[id];
    this.personStates = states;
  }

  private updateHouse(now: number): void {
    const previous = this.house.mode;
    this.house = computeHouseState(this.personStates, this.rt.forced, now);
    if (this.rt.forced && this.rt.forced.until !== null && this.rt.forced.until <= now) this.rt.forced = null;
    if (previous !== this.house.mode) {
      this.deps.emit?.({ type: 'houseModeChanged', mode: this.house.mode, previous });
    }
  }

  private pushHouse(): void {
    try {
      this.houseSink?.update(this.houseSnapshot());
    } catch (err) {
      this.deps.log(`[director] house device update failed: ${(err as Error).message}`);
    }
  }

  /** Returns ms until a pending debounce transition, or null. */
  private async evaluateOne(zone: ZoneConfig, now: number, arrivals: Record<string, number | null>): Promise<number | null> {
    const lang = this.lang();
    const tz = this.deps.getTimezone();
    const gw = this.deps.gateway;
    if (!zone.enabled) {
      await this.actuator.release(zone);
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
    if (this.config.persons.length === 0) warnings.push({ code: 'warn.noPersons' });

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
    const w = updateWindow(rt.window, rawOpen, now, this.config.windows.openDelaySec * 1000, this.config.windows.closeDelaySec * 1000);
    rt.window = w.rt;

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

    const outdoor = this.deps.climate.getOutdoor();
    // fallback window detection from sudden temperature drops
    let dropActive = false;
    let dropSince: number | null = null;
    let windowDrop: { dropC: number; minutes: number } | null = null;
    const info = this.deps.learning.getLearned(zone.id);
    const learned = info && info.usable ? info : null; // only a model with enough data replaces the preset
    const thermal = zoneThermal(zone, learned);
    // sunlight on this room's windows (kW/m²), from the forecast and the direction the room faces
    const facingDeg = facingDegrees(zone.facing);
    const solarFn = facingDeg !== null && this.deps.solar ? (ms: number) => this.deps.solar!.verticalKw(ms, facingDeg) : null;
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
    const priceCfg = this.config.price;
    const shiftOn = priceCfg.type === 'spot' && zone.preset === 'high';
    const priceLevel = shiftOn ? this.deps.price.level(now) : null;
    if (priceLevel !== 'expensive') rt.coastSince = null;
    if (outdoor.stale && this.config.climate.outdoorDeviceId) warnings.push({ code: 'warn.outdoorStale' });

    const decision = evaluateZone({
      now,
      tz,
      zone,
      config: { windows: this.config.windows, climate: this.config.climate },
      house: this.house,
      persons: this.personStates,
      nextArrivals: arrivals,
      arrivalOverride: rt.arrivalOverride,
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
      solarKw: solarFn && this.deps.solar?.available ? solarFn : null,
      price: shiftOn
        ? { level: priceLevel, nokPerKwh: this.deps.price.nokPerKwh(now), coastMinutes: rt.coastSince === null ? 0 : (now - rt.coastSince) / MIN, maxOverheatC: priceCfg.maxOverheatC, coastDropC: priceCfg.coastDropC }
        : null,
      shed: this.guard.getShed(zone.id),
    });
    if (priceLevel === 'expensive' && rt.coastSince === null && decision.reasons.some((r) => r.code === 'price.expensive')) rt.coastSince = now;

    this.deps.learning.sample(zone.id, {
      roomTemp,
      target: decision.target,
      outdoor: outdoor.stale ? null : outdoor.temp,
      heating: this.zoneHeating(usable.map((x) => x.dev!)),
      excluded: rt.window.active || dropActive,
      sun: sunNowKw === null ? null : sunNowKw * 1000,
    });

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
      const why = endedKey ? `${t(lang, endedKey)}. ${rendered.headline}` : rendered.headline;
      this.eventLog.add('temperature', `${zone.name}: ${previous}°C → ${decision.target}°C. ${why}`);
      this.lastLoggedTarget.set(zone.id, decision.target);
    } else if (previous === undefined) this.lastLoggedTarget.set(zone.id, decision.target);
    if (changed) {
      const first = this.lastKey.has(zone.id) === false;
      this.lastKey.set(zone.id, key);
      if (!first) this.deps.emit?.({ type: 'zoneStateChanged', zoneId: zone.id, zone: zone.name, state: decision.state, target: decision.target, reason: rendered.short });
    }
    this.lastDecision.set(zone.id, decision);

    if (rt.lastTarget !== null && decision.target < rt.lastTarget - 0.3) rt.targetLoweredAt = now;
    if (rt.lastTarget !== null && decision.target > rt.lastTarget + 0.3) rt.targetRaisedAt = now;
    rt.lastTarget = decision.target;

    {
      const urgent = changed || decision.state === 'manual' || decision.state === 'window';
      // a slow or unreachable thermostat must not hold up the other rooms: all rooms write in parallel
      this.pendingWrites.push(this.actuator.apply(zone, decision.target, urgent).catch((err: Error) => this.deps.log(`[director] write for ${zone.name} failed: ${err.message}`)));
    }

    const snapshot: ZoneSnapshot = {
      id: zone.id,
      name: zone.name,
      enabled: true,
      target: decision.target,
      state: decision.state,
      stateLabel: stateLabel(lang, decision.state),
      modeChoice: rt.modeOverride ? (rt.modeOverride.mode === 'boost' ? 'boost' : rt.modeOverride.mode) : 'auto',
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
        presetK: seedModel(zone.preset, zone.heatingType).k,
        presetH: seedModel(zone.preset, zone.heatingType).H,
        usable: !!learned,
      },
    };
    this.publish(zone, snapshot);
    return w.pendingMs;
  }

  private publish(zone: ZoneConfig, snapshot: ZoneSnapshot): void {
    this.snapshots.set(zone.id, snapshot);
    try {
      this.roomSinks.get(zone.id)?.update(snapshot);
    } catch (err) {
      this.deps.log(`[director] room device update failed: ${(err as Error).message}`);
    }
  }

  // ───────────────────────── subscriptions ─────────────────────────

  private syncSubscriptions(): void {
    const wanted: Array<{ deviceId: string; capabilityId: string }> = [];
    for (const z of this.config.zones) {
      for (const t of z.thermostats) wanted.push({ deviceId: t.deviceId, capabilityId: 'target_temperature' });
      for (const c of z.contacts) wanted.push({ deviceId: c.deviceId, capabilityId: 'alarm_contact' });
      for (const m of z.motionDeviceIds) wanted.push({ deviceId: m, capabilityId: 'alarm_motion' });
      if (z.tempSensorId) wanted.push({ deviceId: z.tempSensorId, capabilityId: 'measure_temperature' });
    }
    for (const p of this.config.persons) if (p.source.type === 'device') wanted.push({ deviceId: p.source.id, capabilityId: 'presence' });
    if (this.config.climate.outdoorDeviceId) wanted.push({ deviceId: this.config.climate.outdoorDeviceId, capabilityId: 'measure_temperature' });
    if (this.config.capacity.meterDeviceId) wanted.push({ deviceId: this.config.capacity.meterDeviceId, capabilityId: 'measure_power' });
    for (const h of this.config.waterHeaters) {
      if (h.deviceId) wanted.push({ deviceId: h.deviceId, capabilityId: 'onoff' });
      if (h.powerDeviceId) wanted.push({ deviceId: h.powerDeviceId, capabilityId: 'measure_power' });
    }
    if (this.config.capacity.plantDeviceId) wanted.push({ deviceId: this.config.capacity.plantDeviceId, capabilityId: 'measure_power' });
    this.deps.gateway.syncSubscriptions(wanted, (deviceId, capabilityId, value) => this.onCapability(deviceId, capabilityId, value));
  }

  private seedTargetsSeen(): void {
    for (const z of this.config.zones) {
      for (const t of z.thermostats) {
        const v = this.deps.gateway.getDevice(t.deviceId)?.values.target_temperature;
        if (typeof v === 'number') this.targetSeen.set(t.deviceId, v);
      }
    }
  }

  private onCapability(deviceId: string, capabilityId: string, value: unknown): void {
    if (capabilityId === 'measure_power') return; // the capacity guard polls the cache
    if (capabilityId === 'alarm_motion' && value === true) {
      for (const z of this.config.zones) if (z.motionDeviceIds.includes(deviceId)) this.zrt(z.id).lastMotionAt = this.now();
    }
    if (capabilityId === 'target_temperature' && typeof value === 'number') {
      const previous = this.targetSeen.get(deviceId);
      this.targetSeen.set(deviceId, value);
      // an event that repeats the value we already knew (e.g. when a subscription is renewed) is not a change
      const unchanged = previous !== undefined && Math.abs(previous - value) < 0.01;
      if (!unchanged) {
        const zone = this.config.zones.find((z) => z.enabled && z.thermostats.some((t) => t.deviceId === deviceId && t.enabled));
        const decided = zone ? this.lastDecision.get(zone.id) : undefined;
        if (zone && decided && !this.actuator.isEcho(deviceId, value)) {
          // compare with what the device would have been given (rounded to its own step), not the raw target
          const range = this.deps.gateway.getDevice(deviceId)?.ranges.target_temperature ?? {};
          const wanted = roundToStep(decided.target, range.min ?? 5, range.max ?? 35, range.step ?? 0.5);
          if (Math.abs(value - wanted) > 0.1) {
            this.setZoneTarget(zone.id, value);
            return;
          }
        }
      }
    }
    this.requestTick(capabilityId === 'alarm_contact' ? 500 : 1500);
  }

  // ───────────────────────── capacity, savings, learning helpers ─────────────────────────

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
    const gw = this.deps.gateway;
    const devs = zone.thermostats.filter((t) => t.enabled).map((t) => gw.getDevice(t.deviceId)).filter((d): d is DeviceInfo => !!d && d.available);
    const measuredW = devs.reduce((s, d) => s + (typeof d.values.measure_power === 'number' ? (d.values.measure_power as number) : 0), 0);
    if (measuredW > 50) return measuredW / 1000;
    const nominal = zone.shed.nominalKw;
    const idle = this.zoneHeating(devs) === false;
    let full: number;
    if (zone.heatingType === 'electric') {
      full = nominal ?? 1;
    } else if (zone.heatingType === 'hydronic') {
      // Water floors draw power at the heat pump, not in the room: closing a loop lowers the pump's power
      // later, once it no longer has to heat that room.
      if (nominal !== null) full = nominal / Math.max(1, this.config.savings.copHydronic);
      else {
        const plant = this.config.capacity.plantDeviceId ? gw.getDevice(this.config.capacity.plantDeviceId) : undefined;
        const plantKw = plant && typeof plant.values.measure_power === 'number' ? (plant.values.measure_power as number) / 1000 : 0;
        const hydronic = this.config.zones.filter((z) => z.enabled && z.heatingType === 'hydronic');
        const callingForHeat = hydronic.filter((z) => this.zoneHeating(z.thermostats.map((t) => gw.getDevice(t.deviceId)).filter((d): d is DeviceInfo => !!d)) === true).length;
        full = plantKw > 0.3 ? plantKw / Math.max(1, callingForHeat || hydronic.length) : 0.4;
      }
    } else {
      full = nominal ?? 0.5;
    }
    return idle ? full * 0.3 : full;
  }

  // ───────────────────────── sunlight forecast ─────────────────────────

  private solarWasDown = false;

  /** Asks the forecast service when it is time (at most every 6 hours) and only when a room has a direction. */
  private async updateSolar(): Promise<void> {
    if (!this.deps.solar) return;
    try {
      await this.deps.solar.update(this.config.zones.some((z) => z.enabled && z.facing !== 'none'));
    } catch (err) {
      this.deps.log(`[director] solar update failed: ${(err as Error).message}`);
    }
  }

  /** The service calls this when it goes down or comes back. The app keeps running without the forecast, and says so. */
  solarStatusChanged(status: SolarStatus, error: string | null): void {
    if (status === 'down' && !this.solarWasDown) {
      this.solarWasDown = true;
      this.eventLog.add('solar', t(this.lang(), 'solar.log.down', { error: error ?? '–' }));
      this.deps.emit?.({ type: 'solar', status: 'down', error });
    } else if (status === 'ok' && this.solarWasDown) {
      this.solarWasDown = false;
      this.eventLog.add('solar', t(this.lang(), 'solar.log.up'));
      this.deps.emit?.({ type: 'solar', status: 'up', error: null });
    }
  }

  /** For the settings page: is the sun forecast in use, and if not why. */
  private solarStatus() {
    const needed = this.config.zones.some((z) => z.enabled && z.facing !== 'none');
    const snap = this.deps.solar?.snapshot();
    return {
      needed,
      status: !this.deps.solar || !needed ? 'off' : snap!.status,
      lastSuccessAt: snap?.lastSuccessAt ?? null,
      nextAttemptAt: snap?.nextAttemptAt ?? null,
      error: snap?.error ?? null,
    };
  }

  // ───────────────────────── hot water heaters ─────────────────────────

  /** kW the element frees when it is switched off: the meter if there is one, otherwise the number the user gave. */
  private heaterKw(h: WaterHeaterConfig): number {
    const m = h.powerDeviceId ? this.deps.gateway.getDevice(h.powerDeviceId) : undefined;
    if (m && m.available && typeof m.values.measure_power === 'number') return Math.max(0, (m.values.measure_power as number) / 1000);
    return h.nominalKw;
  }

  /** The heaters as loads the power guard can switch off. */
  private heaterLoads(): ShedZoneInfo[] {
    const now = this.now();
    const out: ShedZoneInfo[] = [];
    for (const h of this.config.waterHeaters) {
      if (!h.deviceId) continue;
      const dev = this.deps.gateway.getDevice(h.deviceId);
      const rt = this.rt.heaters[h.id] ?? freshHeaterRuntime();
      const on = dev?.values.onoff === true;
      out.push({
        id: heaterShedId(h.id),
        kind: 'heater',
        name: this.heaterName(),
        heatingType: 'electric',
        preset: 'low',
        mode: 'home',
        unshedTarget: 1,
        minTemp: 0,
        roomTemp: null,
        shed: { enabled: true, priority: h.priority, maxMinutes: h.maxOffMinutes, defaultsVersion: 2, maxDropC: 0, nominalKw: h.nominalKw, lagMinutes: 0 },
        estKw: rt.offByUs ? h.nominalKw : this.heaterKw(h),
        lagMin: 0,
        // unavailable, already off by hand, or it has not been on as long as it was off last time
        protectedRoom: !dev || !dev.available || (!on && !rt.offByUs) || !canShed(rt, now),
        occupiedMicro: false,
      });
    }
    return out;
  }

  /** the tank is always called the same, in the app's language */
  private heaterName(): string {
    return t(this.lang(), 'heater.defaultName');
  }

  private heaterFailedAt = new Map<string, number>();

  private async setHeater(h: WaterHeaterConfig, on: boolean): Promise<boolean> {
    try {
      await this.deps.gateway.setCapability(h.deviceId as string, 'onoff', on);
      return true;
    } catch (err) {
      const now = this.now();
      if (now - (this.heaterFailedAt.get(h.id) ?? 0) > 5 * MIN) {
        this.heaterFailedAt.set(h.id, now);
        this.eventLog.add('heater', t(this.lang(), 'heater.log.failed', { name: this.heaterName(), to: on ? (this.lang() === 'no' ? 'på' : 'on') : this.lang() === 'no' ? 'av' : 'off', error: (err as Error).message }));
      }
      return false;
    }
  }

  /** Switches the heaters off and on as the power guard decides, and logs why. */
  private async applyWaterHeaters(now: number): Promise<void> {
    const lang = this.lang();
    const tz = this.deps.getTimezone();
    const cap = this.guard.getSnapshot();
    for (const h of this.config.waterHeaters) {
      const rt = (this.rt.heaters[h.id] ??= freshHeaterRuntime());
      if (!h.deviceId) continue;
      const dev = this.deps.gateway.getDevice(h.deviceId);
      if (!dev || !dev.available) continue;
      const shed = this.guard.getShed(heaterShedId(h.id)) !== null;
      const on = dev.values.onoff === true;
      if (shed) {
        if (!rt.offByUs) {
          if (!on) continue; // somebody switched it off already
          if (await this.setHeater(h, false)) {
            rt.offByUs = true;
            rt.offSince = now;
            rt.offNowKw = cap.currentKw;
            rt.offAvgKw = cap.projectedKw;
            rt.offLimitKw = cap.limitKw;
            const f = (n: number | null) => (n === null ? '–' : lang === 'no' ? String(n).replace('.', ',') : String(n));
            this.eventLog.add('heater', t(lang, 'heater.log.off', { name: this.heaterName(), now: f(cap.currentKw), avg: f(cap.projectedKw), limit: f(cap.limitKw) }));
          }
        } else if (on) await this.setHeater(h, false); // switched on by hand while it should be off
      } else if (rt.offByUs) {
        if (await this.setHeater(h, true)) {
          const offMs = now - (rt.offSince ?? now);
          rt.lastOffMs = Math.min(Math.max(0, offMs), h.maxOffMinutes * 60000);
          rt.onSince = now;
          rt.onReason = offMs >= h.maxOffMinutes * 60000 - 90000 ? 'maxTime' : cap.active ? 'restore' : 'inactive';
          rt.onAvgKw = cap.projectedKw;
          rt.onLimitKw = cap.limitKw;
          rt.offByUs = false;
          rt.offSince = null;
          const reason = explainHeater(h, rt, { now, tz, lang, on: true, available: true, name: this.heaterName() })[0];
          this.eventLog.add('heater', t(lang, 'heater.log.on', { name: this.heaterName(), min: Math.round(offMs / MIN), reason }));
        }
      }
    }
  }

  /** What the settings page shows for each heater: state, kW and why (with the house's power and the times). */
  private heaterSnapshots() {
    const now = this.now();
    const tz = this.deps.getTimezone();
    const lang = this.lang();
    return this.config.waterHeaters.map((h) => {
      const dev = h.deviceId ? this.deps.gateway.getDevice(h.deviceId) : undefined;
      const rt = this.rt.heaters[h.id] ?? freshHeaterRuntime();
      const on = dev && typeof dev.values.onoff === 'boolean' ? (dev.values.onoff as boolean) : null;
      const available = !!dev && dev.available;
      return {
        id: h.id,
        name: this.heaterName(),
        available,
        on,
        offByUs: rt.offByUs,
        kw: Math.round(this.heaterKw(h) * 10) / 10,
        lines: explainHeater(h, rt, { now, tz, lang, on, available, name: this.heaterName() }),
      };
    });
  }

  /** A heater that is removed, or gets another switch, must not stay switched off. */
  private async releaseHeaters(previous: WaterHeaterConfig[], next: WaterHeaterConfig[]): Promise<void> {
    for (const old of previous) {
      const now = next.find((n) => n.id === old.id);
      const rt = this.rt.heaters[old.id];
      if (!rt) continue;
      if (now && now.deviceId === old.deviceId) continue;
      if (rt.offByUs && old.deviceId) await this.setHeater(old, true);
      delete this.rt.heaters[old.id];
    }
  }

  private shedZones(): ShedZoneInfo[] {
    const out: ShedZoneInfo[] = this.heaterLoads();
    for (const z of this.config.zones) {
      const d = this.lastDecision.get(z.id);
      if (!z.enabled || !d) continue;
      out.push({
        id: z.id,
        name: z.name,
        heatingType: z.heatingType,
        preset: z.preset,
        mode: d.zoneMode,
        unshedTarget: d.unshedTarget,
        minTemp: z.minTemp,
        roomTemp: this.snapshots.get(z.id)?.roomTemp ?? null,
        shed: z.shed,
        estKw: this.estimateKw(z),
        lagMin: z.shed.lagMinutes ?? defaultLagMinutes(z.heatingType, z.preset),
        protectedRoom: d.state === 'manual' || d.state === 'boost' || d.state === 'window',
        occupiedMicro: z.rule.type === 'micro' && d.zoneMode === 'home',
      });
    }
    return out;
  }

  private accumulateSavings(now: number): void {
    const last = this.lastSavingsAt;
    this.lastSavingsAt = now;
    if (!last) return;
    const dtHours = Math.min(now - last, 5 * MIN) / HOUR;
    if (dtHours <= 0) return;
    const tz = this.deps.getTimezone();
    const price = this.deps.price.nokPerKwh(now);
    let kwh = 0;
    let nok = 0;
    for (const z of this.config.zones) {
      const d = this.lastDecision.get(z.id);
      if (!z.enabled || !d) continue;
      const cop = z.heatingType === 'hydronic' ? this.config.savings.copHydronic : 1;
      const step = savingsStep({ baseline: homeSetpointAt(z, now, tz), target: d.target, dtHours, nominalKw: z.shed.nominalKw ?? 1, cop, nokPerKwh: price });
      kwh += step.kwh;
      nok += step.nok;
    }
    this.ledger.add(now, tz, kwh, nok);
  }

  // ───────────────────────── persistence ─────────────────────────

  private persist(force: boolean): void {
    for (const [id, z] of this.zoneRt) {
      this.rt.zones[id] = { modeOverride: z.modeOverride, manualTarget: z.manualTarget, arrivalOverride: z.arrivalOverride, lastMotionAt: z.lastMotionAt };
    }
    const json = JSON.stringify(this.rt);
    if (!force && json === this.lastPersisted) return;
    this.lastPersisted = json;
    this.deps.store.set(SETTINGS_KEYS.runtime, this.rt);
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
