import { HomeyAPI } from 'homey-api';
import { withTimeout } from '../director/timeout';
import { assertWritable, DeviceGateway, DeviceInfo, UserInfo, WRITE_TIMEOUT_MS, ZoneInfo, zonePathOf, zoneTreeOf } from './DeviceGateway';

type Logger = (msg: string) => void;

/** DeviceGateway backed by homey-api (needs permission homey:manager:api). */
export class HomeyApiGateway implements DeviceGateway {
  private api: any = null;
  private devices = new Map<string, DeviceInfo>();
  private raw = new Map<string, any>();
  private zones: ZoneInfo[] = [];
  private users: UserInfo[] = [];
  private subs = new Map<string, { instance: any; device: any }>();

  constructor(private readonly homey: any, private readonly log: Logger) {}

  private async getApi(): Promise<any> {
    if (!this.api) this.api = await (HomeyAPI as any).createAppAPI({ homey: this.homey });
    return this.api;
  }

  async refresh(): Promise<void> {
    const api = await this.getApi();
    const [devices, zones] = await Promise.all([api.devices.getDevices(), api.zones.getZones()]);
    this.zones = Object.values<any>(zones).map((z) => ({ id: z.id, name: z.name, parent: z.parent ?? null }));
    const next = new Map<string, DeviceInfo>();
    this.raw.clear();
    for (const d of Object.values<any>(devices)) {
      if (!Array.isArray(d.capabilities)) continue;
      const values: Record<string, unknown> = {};
      const updated: Record<string, number> = {};
      const ranges: DeviceInfo['ranges'] = {};
      for (const cap of d.capabilities) {
        const o = d.capabilitiesObj?.[cap];
        if (!o) continue;
        values[cap] = o.value;
        if (o.lastUpdated) updated[cap] = new Date(o.lastUpdated).getTime();
        if (o.min !== undefined || o.max !== undefined || o.step !== undefined) ranges[cap] = { min: o.min, max: o.max, step: o.step };
      }
      this.raw.set(d.id, d);
      next.set(d.id, {
        id: d.id,
        name: d.name,
        zoneId: typeof d.zone === 'string' ? d.zone : d.zone?.id,
        class: d.class,
        capabilities: [...d.capabilities],
        values,
        updated,
        ranges,
        available: d.available !== false,
        driverId: typeof d.driverId === 'string' ? d.driverId : typeof d.driverUri === 'string' ? d.driverUri : '',
      });
    }
    this.devices = next;
    await this.refreshUsers();
  }

  async refreshUsers(): Promise<void> {
    try {
      const api = await this.getApi();
      const users = await api.users.getUsers();
      this.users = Object.values<any>(users).map((u) => ({
        id: u.id,
        name: u.name,
        present: typeof u.present === 'boolean' ? u.present : null,
      }));
    } catch (err) {
      this.log(`[gateway] users unavailable: ${(err as Error).message}`);
    }
  }

  getDevices(): DeviceInfo[] {
    return [...this.devices.values()];
  }
  getDevice(id: string): DeviceInfo | undefined {
    return this.devices.get(id);
  }
  getZones(): ZoneInfo[] {
    return this.zones;
  }
  getUsers(): UserInfo[] {
    return this.users;
  }
  zoneTree(zoneId: string): string[] {
    return zoneTreeOf(this.zones, zoneId);
  }
  zonePath(zoneId: string): string {
    return zonePathOf(this.zones, zoneId);
  }

  async setCapability(deviceId: string, capabilityId: string, value: unknown): Promise<void> {
    assertWritable(capabilityId);
    const device = this.raw.get(deviceId);
    if (!device) throw new Error(`device ${deviceId} not found`);
    // one stuck device must not hold up the round for everybody else (and the hot water switch behind it)
    const timers = { setTimeout: (fn: () => void, ms: number) => this.homey.setTimeout(fn, ms), clearTimeout: (h: unknown) => this.homey.clearTimeout(h) };
    await withTimeout(timers, device.setCapabilityValue({ capabilityId, value }), WRITE_TIMEOUT_MS, `write to ${device.name ?? deviceId}`);
    const info = this.devices.get(deviceId);
    if (info) {
      info.values[capabilityId] = value;
      info.updated[capabilityId] = Date.now();
    }
  }

  syncSubscriptions(wanted: Array<{ deviceId: string; capabilityId: string }>, onChange: (deviceId: string, capabilityId: string, value: unknown) => void): void {
    const keys = new Set<string>();
    for (const w of wanted) {
      const key = `${w.deviceId}:${w.capabilityId}`;
      const device = this.raw.get(w.deviceId);
      if (!device || !device.capabilities?.includes(w.capabilityId)) continue;
      keys.add(key);
      const existing = this.subs.get(key);
      if (existing && existing.device === device) continue;
      existing?.instance?.destroy?.();
      try {
        const instance = device.makeCapabilityInstance(w.capabilityId, (value: unknown) => {
          const info = this.devices.get(w.deviceId);
          if (info) {
            info.values[w.capabilityId] = value;
            info.updated[w.capabilityId] = Date.now();
          }
          onChange(w.deviceId, w.capabilityId, value);
        });
        this.subs.set(key, { instance, device });
      } catch (err) {
        this.log(`[gateway] subscribe ${key} failed: ${(err as Error).message}`);
      }
    }
    for (const [key, sub] of this.subs) {
      if (!keys.has(key)) {
        sub.instance?.destroy?.();
        this.subs.delete(key);
      }
    }
  }

  destroy(): void {
    for (const sub of this.subs.values()) sub.instance?.destroy?.();
    this.subs.clear();
    try {
      this.api?.destroy?.();
    } catch {
      /* best effort */
    }
    this.api = null;
  }
}
