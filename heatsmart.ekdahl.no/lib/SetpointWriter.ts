import { DeviceGateway } from './gateway/DeviceGateway';
import { ZoneConfig } from './types';
import { roundToStep } from './adapters/thermostat';

export interface SetpointWriterRuntime {
  /** deviceId → target before HeatSmart first wrote (restored on release) */
  originals: Record<string, number>;
  /** deviceId → last value we wrote and when */
  lastWrite: Record<string, { value: number; at: number }>;
}

export interface ApplyResult {
  wrote: number;
  skipped: Array<{ deviceId: string; reason: 'in-sync' | 'rate-limited' | 'hysteresis' | 'unavailable' | 'error' }>;
}

const MIN_INTERVAL_MS = 30 * 60000;
/** the same value again (a thermostat that rounds it elsewhere or reports late) is not worth repeating sooner than this */
const REPEAT_INTERVAL_MS = 2 * 3600000;
/** a slow drift must move the wanted value this far from what the thermostat holds (stops flipping around a rounding edge) */
const HYSTERESIS = 0.4;
/** a change of at least this much (a table step, a mode change) is never held back by the rate limit */
const BIG_CHANGE = 1;
/** A thermostat that wakes up only now and then (battery, Zigbee, Z-Wave) can report a write minutes later, after the next one went out. */
const ECHO_WINDOW_MS = 5 * 60000;
/**
 * A write that failed or timed out has often reached the thermostat all the same (a Z-Wave or Zigbee command that is queued
 * until a battery thermostat wakes up, or a slow mesh): its report can come much later. It is taken for our own this long.
 */
const PENDING_WINDOW_MS = 60 * 60000;
/**
 * A thermostat that takes a new setpoint, reports it and then goes back to the old one (the command did not reach it, or it
 * ran its own program) is not somebody turning the dial: a report of the value it had before our write is this long taken for
 * that. Then the write is repeated, at most REVERT_RETRIES times an hour; after that the report counts as a change by hand.
 */
const REVERT_WINDOW_MS = 20 * 60000;
const REVERT_RETRY_AFTER_MS = 2 * 60000;
const REVERT_RETRIES = 3;

/**
 * How far a thermostat's reported setpoint may be from the wanted one before the difference means something: a little more than
 * half its own step (it rounds what it is given), but never less than 0.1 °C. One tolerance for the echo of our own write and for
 * the check for a change made by hand.
 */
export function echoTolerance(step: number | undefined): number {
  const s = step !== undefined && step > 0 ? step : 0.5;
  return Math.max(0.1, s / 2 + 0.01);
}

/** A failed write is tried again after this long. */
export const WRITE_RETRY_MS = 5 * 60000;
/** How far back failed writes are counted for a thermostat that often does not answer. */
export const WRITE_FAILURE_WINDOW_MS = 24 * 3600000;

/** A thermostat that has not answered a write yet: since the first write it missed, how many it missed, the last error. */
export interface WriteTrouble {
  since: number;
  tries: number;
  error: string;
}

/** A thermostat that stopped answering writes, or answers again (for the log). */
export type WriteEvent =
  | { kind: 'failed'; deviceId: string; name: string; value: number; error: string }
  | { kind: 'answered'; deviceId: string; name: string; since: number; tries: number };

/** Writes target temperatures to the real thermostats: rounding, hysteresis, rate limiting, restore. */
export class SetpointWriter {
  private failedUntil = new Map<string, number>();
  /** a thermostat whose last write failed, until a write goes through or it holds what we wanted (memory only) */
  private trouble = new Map<string, WriteTrouble>();
  /** when writes failed per device over the last day (memory only) */
  private failures = new Map<string, number[]>();
  /** every value written lately per device and until when its report counts as ours (memory only) */
  private recent = new Map<string, Array<{ value: number; until: number }>>();
  /** the last change we made per device and what the thermostat held before it (memory only) */
  private lastChange = new Map<string, { value: number; before: number | null; at: number }>();
  /** when a write that was undone may be repeated, and when it was last repeated (memory only) */
  private retryAt = new Map<string, number>();
  private retries = new Map<string, number[]>();

  constructor(
    private readonly gateway: DeviceGateway,
    private readonly rt: SetpointWriterRuntime,
    private readonly log: (msg: string) => void,
    private readonly now: () => number = Date.now,
    private readonly onWrite?: (e: WriteEvent) => void,
  ) {}

  /** The write problem a thermostat has now, or null when its last write went through. */
  troubleOf(deviceId: string): WriteTrouble | null {
    return this.trouble.get(deviceId) ?? null;
  }

  /** How many writes to a thermostat failed over the last day. */
  failuresLastDay(deviceId: string): number {
    const cutoff = this.now() - WRITE_FAILURE_WINDOW_MS;
    return (this.failures.get(deviceId) ?? []).filter((t) => t >= cutoff).length;
  }

  /** The thermostat took a write, or holds what we wanted: a problem it had is over. */
  private answered(deviceId: string): void {
    const tr = this.trouble.get(deviceId);
    if (!tr) return;
    this.trouble.delete(deviceId);
    this.onWrite?.({ kind: 'answered', deviceId, name: this.gateway.getDevice(deviceId)?.name ?? deviceId, since: tr.since, tries: tr.tries });
  }

  private failed(deviceId: string, value: number, error: string): void {
    const now = this.now();
    const cutoff = now - WRITE_FAILURE_WINDOW_MS;
    this.failures.set(deviceId, [...(this.failures.get(deviceId) ?? []).filter((t) => t >= cutoff), now].slice(-100));
    const tr = this.trouble.get(deviceId);
    if (tr) {
      tr.tries++;
      tr.error = error;
      return;
    }
    this.trouble.set(deviceId, { since: now, tries: 1, error });
    this.onWrite?.({ kind: 'failed', deviceId, name: this.gateway.getDevice(deviceId)?.name ?? deviceId, value, error });
  }

  /**
   * `urgent` bypasses hysteresis and rate limit (state changes, manual input, windows). Slow drifts of the target
   * (weather, sun, price) are held back until they have moved HYSTERESIS and the last write is MIN_INTERVAL old.
   */
  async apply(zone: ZoneConfig, desired: number, urgent: boolean): Promise<ApplyResult> {
    const result: ApplyResult = { wrote: 0, skipped: [] };
    for (const ref of zone.thermostats) {
      if (!ref.enabled) continue;
      const dev = this.gateway.getDevice(ref.deviceId);
      if (!dev || !dev.available || !dev.capabilities.includes('target_temperature')) {
        result.skipped.push({ deviceId: ref.deviceId, reason: 'unavailable' });
        continue;
      }
      const range = dev.ranges.target_temperature ?? {};
      const target = roundToStep(desired, range.min ?? 5, range.max ?? 35, range.step ?? 0.5);
      const current = dev.values.target_temperature;
      const diff = typeof current === 'number' ? Math.abs(current - target) : Infinity;
      if (diff < 0.01) {
        this.retryAt.delete(ref.deviceId);
        this.answered(ref.deviceId); // a write that timed out but arrived all the same
        result.skipped.push({ deviceId: ref.deviceId, reason: 'in-sync' });
        continue;
      }
      if ((this.failedUntil.get(ref.deviceId) ?? 0) > this.now()) {
        result.skipped.push({ deviceId: ref.deviceId, reason: 'error' });
        continue;
      }
      const last = this.rt.lastWrite[ref.deviceId];
      const retry = (this.retryAt.get(ref.deviceId) ?? Infinity) <= this.now(); // a write the thermostat undid: repeat it now
      if (!urgent && !retry) {
        const rawDiff = typeof current === 'number' ? Math.abs(current - desired) : Infinity;
        if (rawDiff < HYSTERESIS - 1e-6) {
          result.skipped.push({ deviceId: ref.deviceId, reason: 'hysteresis' });
          continue;
        }
        const wait = last && Math.abs(last.value - target) < 0.01 ? REPEAT_INTERVAL_MS : diff < BIG_CHANGE ? MIN_INTERVAL_MS : 0;
        if (last && this.now() - last.at < wait) {
          result.skipped.push({ deviceId: ref.deviceId, reason: 'rate-limited' });
          continue;
        }
      }
      if (!(ref.deviceId in this.rt.originals) && typeof current === 'number') this.rt.originals[ref.deviceId] = current;
      try {
        await this.gateway.setCapability(ref.deviceId, 'target_temperature', target);
        this.rt.lastWrite[ref.deviceId] = { value: target, at: this.now() };
        this.lastChange.set(ref.deviceId, { value: target, before: typeof current === 'number' ? current : null, at: this.now() });
        this.retryAt.delete(ref.deviceId);
        this.remember(ref.deviceId, target, ECHO_WINDOW_MS);
        this.answered(ref.deviceId);
        result.wrote++;
      } catch (err) {
        this.failedUntil.set(ref.deviceId, this.now() + WRITE_RETRY_MS); // do not hammer an unreachable thermostat
        this.failed(ref.deviceId, target, (err as Error).message);
        // it may have arrived all the same: its late report is ours, not a change outside HeatSmart
        this.remember(ref.deviceId, target, PENDING_WINDOW_MS);
        this.log(`[setpoint] write to ${this.label(ref.deviceId, zone.name)} failed: ${(err as Error).message}`);
        result.skipped.push({ deviceId: ref.deviceId, reason: 'error' });
      }
    }
    return result;
  }

  /**
   * A thermostat as the log names it: its name and room, since several often keep the same default name ("Eve Thermo 20EBP1701").
   * The room is the HeatSmart room when it is known, otherwise the Homey zone the device is in.
   */
  private label(deviceId: string, room?: string): string {
    const dev = this.gateway.getDevice(deviceId);
    if (!dev) return deviceId;
    const where = room ?? this.gateway.getZones().find((z) => z.id === dev.zoneId)?.name;
    return where ? `${dev.name} (${where})` : dev.name;
  }

  private remember(deviceId: string, value: number, windowMs: number): void {
    const now = this.now();
    const kept = (this.recent.get(deviceId) ?? []).filter((w) => w.until > now);
    kept.push({ value, until: now + windowMs });
    this.recent.set(deviceId, kept);
  }

  /**
   * True if the value is (close to) something we ourselves wrote a moment ago, i.e. the echo of our own change.
   * `tolerance` is how far a thermostat's report may be from what was written: just over half its own step.
   */
  isEcho(deviceId: string, value: number, tolerance = echoTolerance(0.5)): boolean {
    const now = this.now();
    if ((this.recent.get(deviceId) ?? []).some((w) => Math.abs(w.value - value) < tolerance && w.until > now)) return true;
    const last = this.rt.lastWrite[deviceId]; // written before the app (re)started: only memory of the very last one
    return !!last && Math.abs(last.value - value) < tolerance && now - last.at < ECHO_WINDOW_MS;
  }

  /**
   * True if the thermostat reports the value it held before our last change, a short time after it: it did not keep what we
   * wrote, which is not a change by hand. The write is then repeated in a couple of minutes (see REVERT_WINDOW_MS).
   */
  isRevert(deviceId: string, value: number, tolerance = echoTolerance(0.5)): boolean {
    const now = this.now();
    const c = this.lastChange.get(deviceId);
    if (!c || c.before === null || now - c.at > REVERT_WINDOW_MS) return false;
    if (Math.abs(c.before - value) >= tolerance || Math.abs(c.value - c.before) <= 0.5) return false; // half a degree is a rounding, not a plan
    const times = (this.retries.get(deviceId) ?? []).filter((t) => now - t < 3600000);
    if (times.length >= REVERT_RETRIES) return false; // it keeps doing this: take it for a change by hand
    times.push(now);
    this.retries.set(deviceId, times);
    this.retryAt.set(deviceId, now + REVERT_RETRY_AFTER_MS);
    this.log(`[setpoint] ${this.label(deviceId)} went back to ${value} after we set ${c.value}: not a change by hand, writing again`);
    return true;
  }

  /** Puts the thermostats of a room back to what the user had before HeatSmart took over. */
  async release(zone: ZoneConfig): Promise<void> {
    await this.releaseDevices(zone.thermostats.map((t) => t.deviceId));
  }

  /** Puts these thermostats back (a thermostat that left the room, was switched off in it, or is gone from Homey). */
  async releaseDevices(deviceIds: string[]): Promise<void> {
    for (const deviceId of deviceIds) {
      const original = this.rt.originals[deviceId];
      if (original === undefined) continue;
      try {
        if (this.gateway.getDevice(deviceId)) await this.gateway.setCapability(deviceId, 'target_temperature', original);
      } catch (err) {
        this.log(`[setpoint] restore of ${this.label(deviceId)} failed: ${(err as Error).message}`);
      }
      delete this.rt.originals[deviceId];
      delete this.rt.lastWrite[deviceId];
      this.recent.delete(deviceId);
      this.lastChange.delete(deviceId);
      this.retryAt.delete(deviceId);
      this.retries.delete(deviceId);
      this.failedUntil.delete(deviceId);
      this.trouble.delete(deviceId);
      this.failures.delete(deviceId);
    }
  }
}
