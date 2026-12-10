import { DeviceGateway, DeviceInfo, UserInfo, ZoneInfo, zonePathOf, zoneTreeOf } from '../../lib/gateway/DeviceGateway';

export class FakeGateway implements DeviceGateway {
  devices = new Map<string, DeviceInfo>();
  zones: ZoneInfo[] = [{ id: 'root', name: 'Home', parent: null }];
  users: UserInfo[] = [];
  writes: Array<{ deviceId: string; capabilityId: string; value: unknown }> = [];
  failWrites = false;
  /** devices whose writes time out after 10 s */
  slowDevices = new Set<string>();
  lateOff = new Set<string>();
  private onChange: ((d: string, c: string, v: unknown) => void) | null = null;
  wanted: Array<{ deviceId: string; capabilityId: string }> = [];

  addZone(id: string, name: string, parent = 'root') {
    this.zones.push({ id, name, parent });
  }

  addDevice(d: Partial<DeviceInfo> & { id: string }) {
    this.devices.set(d.id, {
      name: d.id,
      zoneId: 'root',
      class: 'sensor',
      capabilities: Object.keys(d.values ?? {}),
      values: {},
      updated: {},
      ranges: {},
      available: true,
      ...d,
    });
  }

  addThermostat(id: string, zoneId: string, target = 20, temp = 21, extraCaps: string[] = []) {
    this.addDevice({
      id,
      name: id,
      zoneId,
      class: 'thermostat',
      capabilities: ['target_temperature', 'measure_temperature', ...extraCaps],
      values: { target_temperature: target, measure_temperature: temp },
      ranges: { target_temperature: { min: 5, max: 35, step: 0.5 } },
    });
  }

  /** Simulates a device event from outside. */
  emit(deviceId: string, capabilityId: string, value: unknown) {
    const d = this.devices.get(deviceId)!;
    d.values[capabilityId] = value;
    d.updated[capabilityId] = Date.now();
    this.onChange?.(deviceId, capabilityId, value);
  }

  async refresh() {}
  async refreshUsers() {}
  getDevices() {
    return [...this.devices.values()];
  }
  getDevice(id: string) {
    return this.devices.get(id);
  }
  getZones() {
    return this.zones;
  }
  getUsers() {
    return this.users;
  }
  zoneTree(id: string) {
    return zoneTreeOf(this.zones, id);
  }
  zonePath(id: string) {
    return zonePathOf(this.zones, id);
  }
  async setCapability(deviceId: string, capabilityId: string, value: unknown) {
    if (this.slowDevices.has(deviceId)) {
      await new Promise((resolve) => setTimeout(resolve, 10000));
      throw new Error('Timeout after 10000ms');
    }
    if (value === false && this.lateOff.has(deviceId)) {
      // a switch-off that reaches the device, but the answer comes too late: the caller sees a timeout
      this.devices.get(deviceId)!.values[capabilityId] = value;
      throw new Error('Timeout after 10000ms');
    }
    if (this.failWrites) throw new Error('write failed');
    this.writes.push({ deviceId, capabilityId, value });
    this.devices.get(deviceId)!.values[capabilityId] = value;
  }
  syncSubscriptions(wanted: Array<{ deviceId: string; capabilityId: string }>, onChange: (d: string, c: string, v: unknown) => void) {
    this.wanted = wanted;
    this.onChange = onChange;
  }
  destroy() {}
}
