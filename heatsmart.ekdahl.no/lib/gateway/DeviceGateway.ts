export interface CapabilityRange {
  min?: number;
  max?: number;
  step?: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  zoneId: string;
  class: string;
  capabilities: string[];
  values: Record<string, unknown>;
  /** capability id → ms epoch of last update */
  updated: Record<string, number>;
  ranges: Record<string, CapabilityRange>;
  available: boolean;
  /** e.g. "homey:app:no.ekdahl.heatsmart:room"; empty if unknown */
  driverId?: string;
}

export interface ZoneInfo {
  id: string;
  name: string;
  parent: string | null;
}

export interface UserInfo {
  id: string;
  name: string;
  present: boolean | null;
}

/** The only door from HeatSmart to other devices; faked in tests. */
export interface DeviceGateway {
  /** Full refresh of devices, zones and users (expensive, call rarely). */
  refresh(): Promise<void>;
  /** Cheap refresh of user presence only. */
  refreshUsers(): Promise<void>;
  getDevices(): DeviceInfo[];
  getDevice(id: string): DeviceInfo | undefined;
  getZones(): ZoneInfo[];
  getUsers(): UserInfo[];
  /** The zone itself plus all its descendants. */
  zoneTree(zoneId: string): string[];
  /** Zone names from the root to the zone, e.g. "2nd floor > Livingroom". */
  zonePath(zoneId: string): string;
  setCapability(deviceId: string, capabilityId: string, value: unknown): Promise<void>;
  /** Replaces the live subscription set. Callbacks fire on every change. */
  syncSubscriptions(wanted: Array<{ deviceId: string; capabilityId: string }>, onChange: (deviceId: string, capabilityId: string, value: unknown) => void): void;
  destroy(): void;
}

export function zoneTreeOf(zones: ZoneInfo[], zoneId: string): string[] {
  const out = [zoneId];
  for (let i = 0; i < out.length; i++) for (const z of zones) if (z.parent === out[i] && !out.includes(z.id)) out.push(z.id);
  return out;
}

export function zonePathOf(zones: ZoneInfo[], zoneId: string): string {
  const names: string[] = [];
  let cur = zones.find((z) => z.id === zoneId);
  while (cur && names.length < 10) {
    if (cur.parent !== null) names.unshift(cur.name); // skip the root "Home"
    cur = zones.find((z) => z.id === cur!.parent);
  }
  return names.join(' > ');
}

/** The only things HeatSmart ever writes to another device: a thermostat's wanted temperature and a switch. */
export const WRITABLE_CAPABILITIES: readonly string[] = ['target_temperature', 'onoff'];

/** The app holds permission to control every device in the Homey, so the gateway itself refuses to write anything else. */
export function assertWritable(capabilityId: string): void {
  if (!WRITABLE_CAPABILITIES.includes(capabilityId)) throw new Error(`HeatSmart does not write ${capabilityId}`);
}

/** A write that has not been answered after this long is given up on (the thermostat or the radio network is stuck). */
export const WRITE_TIMEOUT_MS = 15000;
