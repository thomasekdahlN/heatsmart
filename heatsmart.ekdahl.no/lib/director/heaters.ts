import { CapacityGuard, CapacitySnapshot } from '../capacity/CapacityGuard';
import { ShedZoneInfo } from '../capacity/shedPlanner';
import { EventLog } from '../EventLog';
import { DeviceGateway } from '../gateway/DeviceGateway';
import { formatNumber, t } from '../i18n';
import { Lang, WaterHeaterConfig } from '../types';
import { canShed, explainHeater, freshHeaterRuntime, heaterShedId, HeaterRuntime } from '../waterHeater';
import { Timers, withTimeout } from './timeout';

const MIN = 60000;

export interface HeaterDeps {
  gateway: DeviceGateway;
  /** the power guard decides when a tank goes off; it is created after this class, so it is asked for when needed */
  getGuard: () => CapacityGuard;
  eventLog: EventLog;
  getHeaters: () => WaterHeaterConfig[];
  /** what is remembered about each tank between runs (the object that is saved with the rest of the runtime) */
  state: Record<string, HeaterRuntime>;
  timers: Timers;
  now: () => number;
  /** saves the runtime state now: a tank that was switched off must be remembered even if the app dies a moment later */
  saveState?: () => void;
  getLang: () => Lang;
  getTimezone: () => string;
  log: (msg: string) => void;
}

/** The hot water tanks as loads for the power guard: switched off first when the house draws too much, on again in time. */
export class HeaterController {
  private failedAt = new Map<string, number>();

  constructor(private readonly d: HeaterDeps) {}

  /** the tank is always called the same, in the app's language */
  private name(): string {
    return t(this.d.getLang(), 'heater.defaultName');
  }

  /** kW the element frees when it is switched off: the meter if there is one, otherwise the number the user gave. */
  private kw(h: WaterHeaterConfig): number {
    const m = h.powerDeviceId ? this.d.gateway.getDevice(h.powerDeviceId) : undefined;
    if (m && m.available && typeof m.values.measure_power === 'number') return Math.max(0, (m.values.measure_power as number) / 1000);
    return h.nominalKw;
  }

  /** The heaters as loads the power guard can switch off. */
  loads(): ShedZoneInfo[] {
    const now = this.d.now();
    const out: ShedZoneInfo[] = [];
    for (const h of this.d.getHeaters()) {
      if (!h.deviceId) continue;
      const dev = this.d.gateway.getDevice(h.deviceId);
      const rt = this.d.state[h.id] ?? freshHeaterRuntime();
      const on = dev?.values.onoff === true;
      out.push({
        id: heaterShedId(h.id),
        kind: 'heater',
        name: this.name(),
        heatingType: 'electric',
        coastHours: 0,
        mode: 'home',
        unshedTarget: 1,
        minTemp: 0,
        roomTemp: null,
        shed: { enabled: true, priority: h.priority, maxMinutes: h.maxOffMinutes, defaultsVersion: 2, maxDropC: 0, nominalKw: h.nominalKw, lagMinutes: 0 },
        estKw: rt.offByUs ? h.nominalKw : this.kw(h),
        lagMin: 0,
        // unavailable, already off by hand, or it has not been on as long as it was off last time
        protectedRoom: !dev || !dev.available || (!on && !rt.offByUs) || !canShed(rt, now),
        occupiedMicro: false,
      });
    }
    return out;
  }

  private async set(h: WaterHeaterConfig, on: boolean): Promise<boolean> {
    try {
      await this.d.gateway.setCapability(h.deviceId as string, 'onoff', on);
      return true;
    } catch (err) {
      const now = this.d.now();
      if (now - (this.failedAt.get(h.id) ?? 0) > 5 * MIN) {
        this.failedAt.set(h.id, now);
        this.d.eventLog.add('heater', t(this.d.getLang(), 'heater.log.failed', { name: this.name(), to: t(this.d.getLang(), on ? 'word.on' : 'word.off'), error: (err as Error).message }));
      }
      return false;
    }
  }

  /** Switches the heaters off and on as the power guard decides, and logs why. */
  async apply(now: number): Promise<void> {
    const lang = this.d.getLang();
    const guard = this.d.getGuard();
    const cap = guard.getSnapshot();
    for (const h of this.d.getHeaters()) {
      const rt = (this.d.state[h.id] ??= freshHeaterRuntime());
      if (!h.deviceId) continue;
      const dev = this.d.gateway.getDevice(h.deviceId);
      if (!dev || !dev.available) continue;
      const shed = guard.getShed(heaterShedId(h.id)) !== null;
      const on = dev.values.onoff === true;
      if (shed) {
        if (!rt.offByUs) {
          if (!on) continue; // somebody switched it off already
          // A command to a relay can time out after it has reached it (Z-Wave is slow). If that were not remembered, the tank would
          // stay off for good and look as if somebody had switched it off by hand: so a failed command counts as ours too. If it
          // did not go through, the next round tries again, and switching on a heater that is on does no harm.
          const done = await this.set(h, false);
          rt.offByUs = true;
          rt.offSince = now;
          rt.offNowKw = cap.currentKw;
          rt.offAvgKw = cap.projectedKw;
          rt.offLimitKw = cap.limitKw;
          this.d.saveState?.();
          if (done) {
            const f = (n: number | null) => (n === null ? '–' : formatNumber(lang, n));
            this.d.eventLog.add('heater', t(lang, 'heater.log.off', { name: this.name(), now: f(cap.currentKw), avg: f(cap.projectedKw), limit: f(cap.limitKw) }));
          }
        } else if (on) await this.set(h, false); // switched on by hand while it should be off
      } else if (rt.offByUs) {
        await this.switchOn(h, rt, now, cap);
      }
    }
  }

  /** Switches a heater that HeatSmart has switched off back on, remembers why, and logs it. */
  private async switchOn(h: WaterHeaterConfig, rt: HeaterRuntime, now: number, cap: CapacitySnapshot, stopped = false): Promise<boolean> {
    if (!(await this.set(h, true))) return false;
    const lang = this.d.getLang();
    const offMs = now - (rt.offSince ?? now);
    rt.lastOffMs = Math.min(Math.max(0, offMs), h.maxOffMinutes * 60000);
    rt.onSince = now;
    rt.onReason = stopped ? 'stopped' : offMs >= h.maxOffMinutes * 60000 - 90000 ? 'maxTime' : cap.active ? 'restore' : 'inactive';
    rt.onAvgKw = cap.projectedKw;
    rt.onLimitKw = cap.limitKw;
    rt.offByUs = false;
    rt.offSince = null;
    // the log line has its own time, so the reason is said without "on since"
    const f = (n: number | null) => (n === null ? '–' : formatNumber(lang, n));
    const reason = t(lang, `heater.log.why.${rt.onReason}`, { avg: f(cap.projectedKw), limit: f(cap.limitKw), max: h.maxOffMinutes });
    this.d.eventLog.add('heater', t(lang, 'heater.log.on', { name: this.name(), min: Math.round(offMs / MIN), reason }));
    return true;
  }

  /**
   * The app is stopping (an update, a restart, or the app being removed): a heater HeatSmart switched off is switched on
   * again, so there is never a tank left cold by an app that is no longer running. It is switched off again, if needed,
   * once the app is back.
   */
  async restoreAll(): Promise<void> {
    const now = this.d.now();
    for (const h of this.d.getHeaters()) {
      const rt = this.d.state[h.id];
      if (!rt?.offByUs || !h.deviceId) continue;
      try {
        await withTimeout(this.d.timers, this.switchOn(h, rt, now, this.d.getGuard().getSnapshot(), true), 5000, 'hot water switch');
      } catch (err) {
        this.d.log(`[director] could not switch the hot water tank on at stop: ${(err as Error).message}`);
      }
    }
  }

  /** What the settings page shows for each heater: state, kW and why (with the house's power and the times). */
  snapshots() {
    const now = this.d.now();
    const tz = this.d.getTimezone();
    const lang = this.d.getLang();
    return this.d.getHeaters().map((h) => {
      const dev = h.deviceId ? this.d.gateway.getDevice(h.deviceId) : undefined;
      const rt = this.d.state[h.id] ?? freshHeaterRuntime();
      const on = dev && typeof dev.values.onoff === 'boolean' ? (dev.values.onoff as boolean) : null;
      const available = !!dev && dev.available;
      return {
        id: h.id,
        name: this.name(),
        available,
        on,
        offByUs: rt.offByUs,
        kw: Math.round(this.kw(h) * 10) / 10,
        lines: explainHeater(h, rt, { now, tz, lang, on, available, name: this.name() }),
      };
    });
  }

  /** A heater that is removed, or gets another switch, must not stay switched off. */
  async release(previous: WaterHeaterConfig[], next: WaterHeaterConfig[]): Promise<void> {
    for (const old of previous) {
      const kept = next.find((n) => n.id === old.id);
      const rt = this.d.state[old.id];
      if (!rt) continue;
      if (kept && kept.deviceId === old.deviceId) continue;
      if (rt.offByUs && old.deviceId) await this.set(old, true);
      delete this.d.state[old.id];
    }
  }
}
