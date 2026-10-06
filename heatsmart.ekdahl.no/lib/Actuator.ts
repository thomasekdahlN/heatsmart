import { DeviceGateway } from './gateway/DeviceGateway';
import { ZoneConfig } from './types';
import { roundToStep } from './adapters/thermostat';

export interface ActuatorRuntime {
  /** deviceId → target before HeatSmart first wrote (restored on release) */
  originals: Record<string, number>;
  /** deviceId → last value we wrote and when */
  lastWrite: Record<string, { value: number; at: number }>;
}

export interface ApplyResult {
  wrote: number;
  skipped: Array<{ deviceId: string; reason: 'in-sync' | 'rate-limited' | 'hysteresis' | 'unavailable' | 'error' }>;
}

const MIN_INTERVAL_MS = 10 * 60000;
const HYSTERESIS = 0.5;
const ECHO_WINDOW_MS = 60000;

/** Writes target temperatures to the real thermostats: rounding, hysteresis, rate limiting, restore. */
export class Actuator {
  private failedUntil = new Map<string, number>();

  constructor(
    private readonly gateway: DeviceGateway,
    private readonly rt: ActuatorRuntime,
    private readonly log: (msg: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** `urgent` bypasses hysteresis and rate limit (state changes, manual input, windows). */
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
        result.skipped.push({ deviceId: ref.deviceId, reason: 'in-sync' });
        continue;
      }
      if ((this.failedUntil.get(ref.deviceId) ?? 0) > this.now()) {
        result.skipped.push({ deviceId: ref.deviceId, reason: 'error' });
        continue;
      }
      const last = this.rt.lastWrite[ref.deviceId];
      if (!urgent) {
        if (diff < HYSTERESIS) {
          result.skipped.push({ deviceId: ref.deviceId, reason: 'hysteresis' });
          continue;
        }
        if (last && this.now() - last.at < MIN_INTERVAL_MS) {
          result.skipped.push({ deviceId: ref.deviceId, reason: 'rate-limited' });
          continue;
        }
      }
      if (!(ref.deviceId in this.rt.originals) && typeof current === 'number') this.rt.originals[ref.deviceId] = current;
      try {
        await this.gateway.setCapability(ref.deviceId, 'target_temperature', target);
        this.rt.lastWrite[ref.deviceId] = { value: target, at: this.now() };
        result.wrote++;
      } catch (err) {
        this.failedUntil.set(ref.deviceId, this.now() + 5 * 60000); // do not hammer an unreachable thermostat
        this.log(`[actuator] write to ${dev.name} failed: ${(err as Error).message}`);
        result.skipped.push({ deviceId: ref.deviceId, reason: 'error' });
      }
    }
    return result;
  }

  /** True if the value is (close to) what we ourselves just wrote, i.e. the echo of our own change. */
  isEcho(deviceId: string, value: number): boolean {
    const last = this.rt.lastWrite[deviceId];
    return !!last && Math.abs(last.value - value) < 0.26 && this.now() - last.at < ECHO_WINDOW_MS;
  }

  /** Puts the thermostats back to what the user had before HeatSmart took over. */
  async release(zone: ZoneConfig): Promise<void> {
    for (const ref of zone.thermostats) {
      const original = this.rt.originals[ref.deviceId];
      if (original === undefined) continue;
      try {
        if (this.gateway.getDevice(ref.deviceId)) await this.gateway.setCapability(ref.deviceId, 'target_temperature', original);
      } catch (err) {
        this.log(`[actuator] restore of ${ref.deviceId} failed: ${(err as Error).message}`);
      }
      delete this.rt.originals[ref.deviceId];
      delete this.rt.lastWrite[ref.deviceId];
    }
  }
}
