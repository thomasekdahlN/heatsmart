import { SetpointWriterRuntime } from './SetpointWriter';
import { CapacityGuard, CapacitySnapshot } from './capacity/CapacityGuard';
import { ShedZoneInfo } from './capacity/shedPlanner';
import { LearningService } from './learning/LearningService';
import { PriceService } from './price/PriceService';
import { SavingsLedger, savingsStep } from './savings';
import { ClimateService } from './climate/ClimateService';
import { defaultConfig, sanitizeConfig, SETTINGS_KEYS } from './config';
import { ConfigStore, mergeConfig } from './director/ConfigStore';
import { homeSetpointAt } from './engine/setpoints';
import { zoneThermal } from './engine/thermal';
import { sunReport } from './learning/sunReport';
import { EventLog } from './EventLog';
import { discover } from './director/discovery';
import { CsvFile, ExportService } from './director/exports';
import { HeaterController } from './director/heaters';
import { DeviceReconciler } from './director/reconcile';
import { PresenceTracker } from './director/presence';
import { RoomManager, SavedZone } from './director/rooms';
import { DirectorEvent, HouseSink, HouseSnapshot, RoomSink, ZoneSnapshot } from './director/snapshots';
import { Timers, withTimeout } from './director/timeout';
import { DeviceGateway } from './gateway/DeviceGateway';
import { t } from './i18n';
import { renderReason } from './Reasons';
import { ForcedHouse, PersonRuntime } from './presence/PresenceModel';
import { computeStays, nextArrival } from './presence/schedule';
import { SolarService, SolarStatus } from './solar/SolarService';
import { HeaterRuntime } from './waterHeater';
import { formatAgoCompact, isoWeek, localParts } from './time';
import { Config, Lang, Mode, ZoneConfig, ZoneModeChoice } from './types';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export type { DirectorEvent, HouseSink, HouseSnapshot, RoomSink, ZoneSnapshot, Timers };

interface PersistedRuntime {
  persons: Record<string, PersonRuntime>;
  manualPresence: Record<string, boolean>;
  forced: ForcedHouse | null;
  zones: Record<string, SavedZone>;
  actuator: SetpointWriterRuntime;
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
const HOUR = 3600000;
const FULL_REFRESH_MS = 5 * MIN;
/** The device list is asked for with a time limit: a hanging call must never hold the control loop. */
const REFRESH_TIMEOUT_MS = 30000;
/** The weather, sun and price services get this long each round; the heating must not wait for the internet. */
const SERVICE_TIMEOUT_MS = 25000;
/** The sun graph looks at this many hours: a week, so there are several sunny and several grey days. */
const SUN_REPORT_HOURS = 7 * 24;
/** A tick that has not finished after this long is given up on and a new one starts. */
const TICK_WATCHDOG_MS = 5 * MIN;
/** The power guard waits for the first evaluation of the rooms after a start, but never longer than this. */
const GUARD_WAIT_MS = 2 * MIN;

/**
 * Ties the parts together: a round every minute (and on events) that reads Homey, works out who is home, evaluates every
 * room, writes to the thermostats, switches the hot water tank and saves. The work itself is done by the parts in
 * lib/director/ (rooms, presence, heaters, reconciler, exports) and by the services handed in.
 */
export class Director {
  private readonly cfg: ConfigStore;
  private rt: PersistedRuntime;
  private eventLog: EventLog;
  private readonly exports: ExportService;
  private readonly heaters: HeaterController;
  private readonly reconciler: DeviceReconciler;
  private readonly rooms: RoomManager;
  private readonly presence: PresenceTracker;
  private houseSink: HouseSink | null = null;
  private get config(): Config {
    return this.cfg.get();
  }
  private interval: any = null;
  private guardInterval: any = null;
  private guard: CapacityGuard;
  private ledger: SavingsLedger;
  private lastSavingsAt = 0;
  private lastLedgerSave = 0;
  private debounce: any = null;
  private ticking = false;
  private tickStartedAt = 0;
  private tickId = 0;
  /** the rooms have been evaluated once since the start: until then the power guard does not know them */
  private evaluated = false;
  private startedAt = 0;
  private again = false;
  /** the next round was asked for by the power guard: skip the slow inputs */
  private quickRound = false;
  private lastRefresh = 0;
  private lastPersisted = '';
  private started = false;
  /** the app is stopping: a round that is still running must not write or open new connections */
  private stopped = false;

  constructor(private readonly deps: DirectorDeps) {
    const stored = deps.store.get(SETTINGS_KEYS.config);
    this.cfg = new ConfigStore(deps.store, SETTINGS_KEYS.config, sanitizeConfig(stored ?? defaultConfig()));
    // settings saved in an older form (the two weekday/weekend tables) are saved again in the current one
    if (stored != null && JSON.stringify(stored) !== JSON.stringify(this.cfg.get())) this.cfg.set(this.cfg.get());
    const raw = (deps.store.get(SETTINGS_KEYS.runtime) ?? {}) as Partial<PersistedRuntime>;
    this.rt = {
      persons: raw.persons ?? {},
      manualPresence: raw.manualPresence ?? {},
      forced: raw.forced ?? null,
      zones: raw.zones ?? {},
      // the saved key keeps its old name "actuator" so that stored original setpoints survive the rename
      actuator: { originals: raw.actuator?.originals ?? {}, lastWrite: raw.actuator?.lastWrite ?? {} },
      heaters: raw.heaters ?? {},
      knownSensors: Array.isArray(raw.knownSensors) ? raw.knownSensors : null,
    };
    this.eventLog = new EventLog(deps.store, SETTINGS_KEYS.log, () => this.now(), deps.timers);
    this.reconciler = new DeviceReconciler({
      gateway: deps.gateway,
      log: deps.log,
      getConfig: () => this.config,
      setConfig: (c) => this.cfg.set(c),
      runtime: this.rt,
      saveRuntime: () => this.persist(false),
      onZonesDropped: (ids) => {
        this.rooms.forget(ids);
      },
    });
    this.presence = new PresenceTracker({ gateway: deps.gateway, getConfig: () => this.config, getTimezone: deps.getTimezone, runtime: this.rt, emit: (e) => deps.emit?.(e) });
    this.rooms = new RoomManager({
      gateway: deps.gateway,
      climate: deps.climate,
      price: deps.price,
      learning: deps.learning,
      solar: deps.solar,
      eventLog: this.eventLog,
      getConfig: () => this.config,
      getHouse: () => this.presence.house,
      getPersons: () => this.presence.persons,
      getShed: (id) => this.guard.getShed(id),
      runtime: this.rt,
      now: () => this.now(),
      getLang: deps.getLang,
      getTimezone: deps.getTimezone,
      log: deps.log,
      emit: (e) => deps.emit?.(e),
      requestTick: (ms) => this.requestTick(ms),
    });
    this.heaters = new HeaterController({
      gateway: deps.gateway,
      getGuard: () => this.guard,
      eventLog: this.eventLog,
      getHeaters: () => this.config.waterHeaters,
      state: this.rt.heaters,
      saveState: () => this.persist(false),
      timers: deps.timers,
      now: () => this.now(),
      getLang: deps.getLang,
      getTimezone: deps.getTimezone,
      log: deps.log,
    });
    this.exports = new ExportService({ getLang: deps.getLang, getTimezone: deps.getTimezone, getZones: () => this.config.zones, learning: deps.learning, solar: deps.solar, eventLog: this.eventLog });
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
      onShedChange: () => {
        this.quickRound = true;
        this.requestTick(0);
      },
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
    this.stopped = false;
    this.startedAt = this.now();
    try {
      await this.withTimeout(this.deps.gateway.refresh(), REFRESH_TIMEOUT_MS, 'device list');
      this.lastRefresh = this.now();
    } catch (err) {
      this.deps.log(`[director] initial refresh failed: ${(err as Error).message}`);
    }
    // whatever goes wrong here, the loops below must start and the app must answer: a half-tidied room list is better than none
    try {
      this.reconcileDevices();
      this.reconciler.dedupeThermostats();
      this.reconciler.pruneEmptyZones();
      this.syncSubscriptions();
    } catch (err) {
      this.deps.log(`[director] start-up tidy-up failed: ${(err as Error).message}`);
    }
    if (background) void this.tick();
    else await this.tick();
    this.interval = this.deps.timers.setInterval(() => void this.tick(), MIN);
    this.guardInterval = this.deps.timers.setInterval(() => this.guardTick(), 10000);
  }

  private guardTick(): void {
    // right after a start the rooms are not evaluated yet and the guard would take the shed rooms it remembers for removed ones
    if (!this.evaluated && this.now() - this.startedAt < GUARD_WAIT_MS) return;
    try {
      this.guard.tick();
    } catch (err) {
      this.deps.log(`[director] capacity guard failed: ${(err as Error).message}`);
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    this.stopped = true;
    if (this.interval) this.deps.timers.clearInterval(this.interval);
    if (this.guardInterval) this.deps.timers.clearInterval(this.guardInterval);
    this.guardInterval = null;
    if (this.debounce) this.deps.timers.clearTimeout(this.debounce);
    this.debounce = null;
    // give a round that is under way a moment to finish (it stops at the next room), so it does not write after the hand-back below
    for (let i = 0; i < 30 && this.ticking; i++) await new Promise<void>((resolve) => this.deps.timers.setTimeout(resolve, 100));
    await this.heaters.restoreAll(); // nothing is evaluated any more, so nothing switches it off again
    this.guard.save();
    this.ledger.save();
    this.deps.learning.saveIfDue(true);
    this.interval = null;
    this.eventLog.flush();
    this.persist(true);
    this.deps.gateway.destroy();
  }

  private withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
    return withTimeout(this.deps.timers, p, ms, what);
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

  /** Keeps the room list true to Homey (see DeviceReconciler). */
  reconcileDevices(): boolean {
    const before = this.config.zones;
    const changed = this.reconciler.reconcile();
    // a thermostat that left its room (removed from Homey, moved out of HeatSmart's rooms) gets its own setpoint back
    if (changed) void this.rooms.releaseLeaving(before, this.config.zones).catch((err: Error) => this.deps.log(`[director] hand-back of thermostats failed: ${err.message}`));
    return changed;
  }

  /**
   * `base` is the settings the page was given when it was opened. With it, what the app changed in the meantime (a power limit set by a
   * flow, a room that followed Homey) is kept, and only what the page itself changed is taken from it. Without it (restoring a file) the page's settings replace everything.
   */
  async saveConfig(raw: unknown, base?: unknown): Promise<Config> {
    const next = sanitizeConfig(base === undefined || base === null ? raw : mergeConfig(base, raw, this.config));
    next.zones = this.reconciler.dropOwnDevices(next.zones).filter((z) => z.thermostats.length > 0);
    const removed = this.config.zones.filter((z) => !next.zones.some((n) => n.id === z.id));
    const previousHeaters = this.config.waterHeaters;
    const previousZones = this.config.zones;
    this.presence.resetChangedSources(this.config.persons, next.persons);
    // the new settings take effect first, so an evaluation that runs while the old thermostats are handed back cannot write to them again
    this.cfg.set(next);
    for (const z of removed) {
      await this.rooms.release(z);
      this.rooms.forget([z.id]);
    }
    await this.rooms.releaseLeaving(previousZones, next.zones); // a thermostat switched off in a room, or taken out of it
    await this.heaters.release(previousHeaters, next.waterHeaters);
    this.reconcileDevices(); // a page that was open while a device was removed or added must not bring the old list back
    for (const z of this.config.zones) if (!z.enabled) this.rooms.publishDisabled(z);
    this.syncSubscriptions();
    this.requestTick(200);
    return this.config;
  }

  /** Creates a default zone config for a Homey zone (called when a room device is added). */
  async ensureZone(zoneId: string): Promise<ZoneConfig | null> {
    const existing = this.config.zones.find((z) => z.id === zoneId);
    if (existing) return existing;
    const zone = this.reconciler.createZone(zoneId);
    if (!zone) return null;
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
    return discover(this.deps.gateway, new Set(this.config.zones.map((z) => z.id)), this.now());
  }

  // ───────────────────────── user actions ─────────────────────────

  setHouseMode(choice: 'auto' | Mode, hours?: number): void {
    this.presence.setHouseMode(choice, this.now(), hours);
    this.requestTick(0);
  }

  setZoneMode(zoneId: string, choice: ZoneModeChoice, hours?: number): boolean {
    return this.rooms.setMode(zoneId, choice, hours);
  }

  setZoneTarget(zoneId: string, value: number): boolean {
    return this.rooms.setTarget(zoneId, value);
  }

  /** The coming visits of a person as edited on the page (not yet saved), plus the current ISO week. A visit that has begun is not coming. */
  previewStays(rawPerson: unknown, weeks = 8): { week: number; stays: Array<{ start: number; end: number }> } {
    const person = sanitizeConfig({ persons: [rawPerson] }).persons[0];
    const now = this.now();
    const tz = this.deps.getTimezone();
    const p = localParts(now, tz);
    const stays = person ? computeStays(person, now, tz, 8, weeks * 7).filter((s) => s.start > now).slice(0, 6) : [];
    return { week: isoWeek(p.year, p.month, p.day), stays };
  }

  setPersonPresent(personId: string, present: boolean): boolean {
    if (!this.presence.setPersonPresent(personId, present)) return false;
    this.requestTick(0);
    return true;
  }

  /** Flow action: expect an arrival at a given time (ms) so the room preheats for it. */
  setArrival(zoneId: string, at: number): boolean {
    return this.rooms.setArrival(zoneId, at);
  }

  // ───────────────────────── devices (wrapper sinks) ─────────────────────────

  registerRoomDevice(zoneId: string, sink: RoomSink): void {
    this.rooms.registerDevice(zoneId, sink);
  }
  unregisterRoomDevice(zoneId: string): void {
    this.rooms.unregisterDevice(zoneId);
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
    await this.rooms.release(zone);
    this.cfg.update((c) => ({ ...c, zones: c.zones.filter((z) => z.id !== zoneId) }));
    this.rooms.remove(zoneId);
    this.syncSubscriptions();
  }

  // ───────────────────────── status ─────────────────────────

  getStatus() {
    return {
      now: this.now(),
      house: this.houseSnapshot(),
      // what the config says wins over an older snapshot: a room that was just switched off must not linger
      zones: this.config.zones.map((z) => this.rooms.statusOf(z)),
      outdoor: this.deps.climate.getOutdoor(),
      forecastMax: this.deps.climate.getForecastMax(),
      capacity: this.guard.getSnapshot(),
      solar: this.solarStatus(),
      waterHeaters: this.heaters.snapshots(),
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

  /** Flow action: sets the kW limit for the current month (0 = no limit). False when the value is not a number from 0 to 100. */
  setMonthLimit(kw: number): boolean {
    if (!Number.isFinite(kw) || kw < 0 || kw > 100) return false;
    const month = localParts(this.now(), this.deps.getTimezone()).month;
    const limits = [...this.config.capacity.limitsKw];
    limits[month - 1] = Math.min(100, kw);
    this.cfg.update((c) => ({ ...c, capacity: { ...c.capacity, limitsKw: limits } }));
    return true;
  }

  getPriceLevel(): 'cheap' | 'normal' | 'expensive' | null {
    return this.deps.price.level(this.now());
  }

  getLog(limit = 100) {
    return this.eventLog.list(limit);
  }

  exportHistoryCsv(): CsvFile {
    return this.exports.historyCsv();
  }

  exportSunCsv(): CsvFile {
    return this.exports.sunCsv();
  }

  exportLogCsv(): CsvFile {
    return this.exports.logCsv();
  }

  getHistory(zoneId: string) {
    return this.deps.learning.recent(zoneId, 48);
  }

  /**
   * What the sun does to a room: the room model replayed on the last week's real outdoor temperature and sunlight, with and without
   * the sun term it has learned, against the measured temperature.
   */
  getSunReport(zoneId: string) {
    const zone = this.config.zones.find((z) => z.id === zoneId);
    if (!zone) return null;
    const info = this.deps.learning.getLearned(zoneId);
    const thermal = zoneThermal(zone, info && info.usable ? info : null);
    return {
      facing: zone.facing,
      learned: !!(info && info.usable),
      S: thermal.S,
      sunSegments: info?.sunSamples ?? 0,
      ...sunReport(this.deps.learning.recent(zoneId, SUN_REPORT_HOURS), { k: thermal.k, H: thermal.H, S: thermal.S }),
    };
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
    return this.rooms.snapshot(zoneId);
  }

  private houseSnapshot(): HouseSnapshot {
    const lang = this.lang();
    return {
      mode: this.presence.house.mode,
      since: this.presence.house.since,
      source: this.presence.house.source,
      forced: this.presence.house.source === 'forced',
      reason: renderReason(lang, { code: 'rule.house', params: { mode: this.presence.house.mode, source: this.presence.house.source, since: this.presence.house.since > 0 ? formatAgoCompact(this.now() - this.presence.house.since, lang) : '–' } }, false),
      persons: this.presence.persons.map((p) => ({ id: p.id, name: p.name, state: p.state, since: p.since, present: p.present, leftAt: p.leftAt, unresolved: !!p.unresolved })),
      projectedKw: this.guard.getSnapshot().projectedKw,
      monthPeakKw: this.guard.getSnapshot().monthPeakWithCurrentKw,
      shedCount: this.guard.getSnapshot().shedRooms.length,
    };
  }

  // ───────────────────────── tick ─────────────────────────

  /** One step of the tick that may fail without taking the others with it (a weather service that is down must not stop the heating). */
  private async step(what: string, fn: () => Promise<unknown> | unknown): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.deps.log(`[director] ${what} failed: ${(err as Error).message}`);
    }
  }

  async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.ticking) {
      // a tick that has hung (a call that never answers) is given up on, otherwise nothing would ever be controlled again
      if (this.now() - this.tickStartedAt < TICK_WATCHDOG_MS) {
        this.again = true;
        return;
      }
      this.deps.log(`[director] the previous evaluation has not finished in ${TICK_WATCHDOG_MS / MIN} min: starting a new one`);
    }
    const id = ++this.tickId;
    this.ticking = true;
    this.tickStartedAt = this.now();
    let pending: number | null = null;
    try {
      const now = this.now();
      // the power guard asked for this round: the rooms it lowers or restores are written first, the slow parts wait for the next
      const quick = this.quickRound;
      this.quickRound = false;
      if (!quick) await this.refreshInputs(now);
      this.presence.update(now);
      const tz = this.deps.getTimezone();
      const arrivals: Record<string, number | null> = {};
      for (const p of this.config.persons) arrivals[p.id] = nextArrival(p, now, tz);
      this.rooms.beginRound();
      for (const zone of this.config.zones) {
        if (this.stopped) break;
        const p = await this.rooms.evaluate(zone, now, arrivals);
        if (p !== null && (pending === null || p < pending)) pending = p;
      }
      if (this.stopped) {
        await this.rooms.settleWrites();
        return;
      }
      this.evaluated = true;
      await this.rooms.settleWrites();
      this.accumulateSavings(now);
      this.deps.learning.saveIfDue();
      if (now - this.lastLedgerSave > 10 * MIN) {
        this.lastLedgerSave = now;
        this.ledger.save();
      }
      this.pushHouse();
      await this.heaters.apply(now);
      this.rooms.seedTargetsSeen();
      this.persist(false);
    } catch (err) {
      this.deps.log(`[director] tick failed: ${(err as Error).message}`);
    } finally {
      // a tick that was given up on must not release the one that replaced it
      if (this.tickId === id) {
        this.ticking = false;
        if (this.again) {
          this.again = false;
          this.requestTick(500);
        } else if (pending !== null) this.requestTick(pending + 200);
      }
    }
  }

  /** Reads Homey, the weather, the sun and the prices. Each step may fail or be slow without taking the others with it. */
  private async refreshInputs(now: number): Promise<void> {
    if (now - this.lastRefresh >= FULL_REFRESH_MS) {
      // if the device list cannot be read, the rooms are still evaluated with what is known (and it is tried again next minute)
      await this.step('device refresh', async () => {
        await this.withTimeout(this.deps.gateway.refresh(), REFRESH_TIMEOUT_MS, 'device list');
        this.lastRefresh = now;
        this.reconcileDevices();
        this.syncSubscriptions();
      });
    } else {
      await this.step('user refresh', () => this.withTimeout(this.deps.gateway.refreshUsers(), REFRESH_TIMEOUT_MS, 'user list'));
    }
    await this.step('outdoor temperature', () => this.withTimeout(this.deps.climate.update(), SERVICE_TIMEOUT_MS, 'weather service'));
    await this.updateSolar();
    await this.step('prices', () => this.withTimeout(this.deps.price.update(), SERVICE_TIMEOUT_MS, 'price service'));
    this.deps.learning.analyzeIfDue(this.config.zones); // always learning
  }

  private pushHouse(): void {
    try {
      this.houseSink?.update(this.houseSnapshot());
    } catch (err) {
      this.deps.log(`[director] house device update failed: ${(err as Error).message}`);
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

  private onCapability(deviceId: string, capabilityId: string, value: unknown): void {
    if (capabilityId === 'measure_power') return; // the capacity guard polls the cache
    if (this.rooms.onDeviceEvent(deviceId, capabilityId, value)) return; // set by hand: the room has asked for a round itself
    this.requestTick(capabilityId === 'alarm_contact' ? 500 : 1500);
  }

  // ───────────────────────── sunlight forecast ─────────────────────────

  private solarWasDown = false;

  /** Asks the forecast service when it is time (at most every 6 hours) and only when a room has a direction. */
  private async updateSolar(): Promise<void> {
    if (!this.deps.solar) return;
    try {
      await this.withTimeout(this.deps.solar.update(this.config.zones.some((z) => z.enabled && z.facing !== 'none')), SERVICE_TIMEOUT_MS, 'sun forecast');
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

  private shedZones(): ShedZoneInfo[] {
    return [...this.heaters.loads(), ...this.rooms.shedZones()];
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
      const d = this.rooms.decision(z.id);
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
    this.rooms.saveInto(this.rt.zones);
    const json = JSON.stringify(this.rt);
    if (!force && json === this.lastPersisted) return;
    this.lastPersisted = json;
    this.deps.store.set(SETTINGS_KEYS.runtime, this.rt);
  }
}
