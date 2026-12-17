import { heatingProfile } from '../heatingTypes';
import { DeviceGateway } from '../gateway/DeviceGateway';
import { ZoneConfig } from '../types';

const MIN = 60000;
/** A meter that only counts kWh is read as the average over at least this long (its count moves in steps of 0.01–0.1 kWh). */
const ENERGY_SPAN_MS = 30 * MIN;
/** kWh readings older than this are not kept */
const ENERGY_KEEP_MS = 75 * MIN;

/** Where a room's heating power is read from. */
export type PowerSource = 'meter' | 'thermostat' | null;

/**
 * Whether a room's heating power can be measured in the room: electric heating (panel heaters, heating cables) and air-to-air heat
 * pumps draw it there. Water-heated rooms draw theirs at the heat pump or boiler, and a fireplace burns wood or pellets.
 */
export function roomPowerApplies(zone: ZoneConfig): boolean {
  const kind = heatingProfile(zone.heatingType).power;
  return kind === 'direct' || kind === 'airPump';
}

/**
 * The heating power of each room, averaged over the 10 minutes between two learning samples. It is read from the meter chosen
 * for the room (a heat pump's own power, or a meter on its circuit), else from thermostats that measure their own power.
 */
export class RoomPower {
  private sums = new Map<string, { w: number; n: number }>();
  private energy = new Map<string, Array<[number, number]>>();

  constructor(private readonly gw: DeviceGateway) {}

  /** Where the room's power comes from right now. */
  source(zone: ZoneConfig): PowerSource {
    if (!roomPowerApplies(zone)) return null;
    if (zone.powerDeviceId) {
      const m = this.gw.getDevice(zone.powerDeviceId);
      if (m && (m.capabilities.includes('measure_power') || m.capabilities.includes('meter_power'))) return 'meter';
    }
    const own = zone.thermostats.filter((t) => t.enabled).map((t) => this.gw.getDevice(t.deviceId)).some((d) => d && d.capabilities.includes('measure_power'));
    return own ? 'thermostat' : null;
  }

  /** The room's heating power now (W), or null when it cannot be told. */
  read(zone: ZoneConfig, now: number): number | null {
    const src = this.source(zone);
    if (src === null) return null;
    if (src === 'thermostat') {
      const devs = zone.thermostats.filter((t) => t.enabled).map((t) => this.gw.getDevice(t.deviceId)).filter((d) => d && d.available && typeof d.values.measure_power === 'number');
      return devs.length ? Math.max(0, devs.reduce((s, d) => s + (d!.values.measure_power as number), 0)) : null;
    }
    const m = this.gw.getDevice(zone.powerDeviceId!);
    if (!m || !m.available) return null;
    if (typeof m.values.measure_power === 'number') return Math.max(0, m.values.measure_power as number);
    if (typeof m.values.meter_power !== 'number') return null;
    // only a kWh count: its increase over the last half hour or more
    const kwh = m.values.meter_power as number;
    const list = this.energy.get(zone.id) ?? [];
    if (list.length && kwh < list[list.length - 1][1] - 0.001) list.length = 0; // the count was reset
    list.push([now, kwh]);
    while (list.length > 1 && now - list[0][0] > ENERGY_KEEP_MS) list.shift();
    this.energy.set(zone.id, list);
    let k = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (now - list[i][0] >= ENERGY_SPAN_MS) {
        k = i;
        break;
      }
    }
    if (k < 0) return null;
    const hours = (now - list[k][0]) / 3600000;
    return Math.max(0, ((kwh - list[k][1]) * 1000) / hours);
  }

  /** Adds this round's reading to the room's average. */
  add(zone: ZoneConfig, now: number): number | null {
    const w = this.read(zone, now);
    if (w === null) return null;
    const s = this.sums.get(zone.id) ?? { w: 0, n: 0 };
    s.w += w;
    s.n++;
    this.sums.set(zone.id, s);
    return w;
  }

  /** The average since it was last taken, without taking it (null when nothing was read). */
  peek(zoneId: string): number | null {
    const s = this.sums.get(zoneId);
    return s && s.n ? s.w / s.n : null;
  }

  /** The average since it was last taken (null when nothing was read), and a fresh start. */
  take(zoneId: string): number | null {
    const s = this.sums.get(zoneId);
    this.sums.delete(zoneId);
    return s && s.n ? s.w / s.n : null;
  }

  /** Forgets a room that is gone. */
  forget(zoneId: string): void {
    this.sums.delete(zoneId);
    this.energy.delete(zoneId);
  }
}
