import { defaultZone } from '../config';
import { isHeatSmartDevice, isThermostatCandidate, suggestContactKind, suggestHeatingType } from '../adapters/thermostat';
import { DeviceGateway, DeviceInfo } from '../gateway/DeviceGateway';
import { Config, ContactRef, ZoneConfig } from '../types';

export interface ReconcilerDeps {
  gateway: DeviceGateway;
  log: (msg: string) => void;
  getConfig: () => Config;
  /** replaces the configuration and saves it */
  setConfig: (config: Config) => void;
  /** the sensors seen so far; kept with the runtime state that is saved with the rest */
  runtime: { knownSensors: string[] | null };
  saveRuntime: () => void;
  /** rooms that left the configuration here, so the rest of the app can forget what it holds for them */
  onZonesDropped: (zoneIds: string[]) => void;
}

/** Keeps the rooms true to Homey: devices that are removed or added, sensors that appear, rooms without a thermostat. */
export class DeviceReconciler {
  constructor(private readonly d: ReconcilerDeps) {}

  /** Removes HeatSmart's own room/house devices from any room's thermostat list. */
  dropOwnDevices(zones: ZoneConfig[]): ZoneConfig[] {
    return zones.map((z) => {
      const kept = z.thermostats.filter((t) => {
        const dev = this.d.gateway.getDevice(t.deviceId);
        return !(dev && isHeatSmartDevice(dev.driverId, dev.capabilities));
      });
      return kept.length === z.thermostats.length ? z : { ...z, thermostats: kept };
    });
  }

  /**
   * A thermostat may belong to one room only. Older settings could list the same thermostat in a room and in
   * its parent zone (for example "2nd floor"); it stays in the room it is really placed in.
   */
  dedupeThermostats(): void {
    const config = this.d.getConfig();
    this.d.setConfig({ ...config, zones: this.dropOwnDevices(config.zones) });
    const owner = new Map<string, string>();
    let changed = false;
    const zones = this.d.getConfig().zones.map((z) => ({ ...z, thermostats: [...z.thermostats] }));
    const placed = (deviceId: string) => this.d.gateway.getDevice(deviceId)?.zoneId;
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
    this.d.setConfig({ ...this.d.getConfig(), zones });
  }

  /**
   * Keeps the room list true to Homey: devices that were removed (or replaced) disappear from the rooms, and a
   * thermostat that was added to a room HeatSmart controls starts out active. Nothing is touched when the device list
   * could not be read, so a failed refresh never empties a room.
   */
  reconcile(): boolean {
    const gw = this.d.gateway;
    const config = this.d.getConfig();
    const all = gw.getDevices();
    if (all.length === 0) return false;
    const own = (dev: DeviceInfo) => isHeatSmartDevice(dev.driverId, dev.capabilities);
    const exists = (id: string) => all.some((dev) => dev.id === id && !own(dev));
    const configured = new Set(config.zones.map((z) => z.id));
    // a thermostat that now sits in another room HeatSmart controls moves there
    const moved = (z: ZoneConfig, t: { deviceId: string }) => {
      const dev = all.find((x) => x.id === t.deviceId);
      return !!dev && dev.zoneId !== z.id && configured.has(dev.zoneId);
    };
    const taken = new Set(config.zones.flatMap((z) => z.thermostats.filter((t) => !moved(z, t)).map((t) => t.deviceId)));
    let changed = false;
    // sensors that appeared since the last look go to the room they are placed in (or the nearest room HeatSmart controls above it)
    const isSensor = (dev: DeviceInfo) => !own(dev) && (dev.capabilities.includes('alarm_motion') || dev.capabilities.includes('alarm_contact'));
    const sensors = all.filter(isSensor);
    const known = new Set(this.d.runtime.knownSensors ?? sensors.map((dev) => dev.id)); // the first look only takes stock
    const newSensors = sensors.filter((dev) => !known.has(dev.id));
    const parentOf = new Map(gw.getZones().map((zn) => [zn.id, zn.parent]));
    const roomFor = (zoneId: string): string | null => {
      for (let id: string | null | undefined = zoneId, hops = 0; id && hops < 20; id = parentOf.get(id), hops++) if (configured.has(id)) return id;
      return null;
    };
    const newMotion = new Map<string, string[]>();
    const newContacts = new Map<string, ContactRef[]>();
    for (const dev of newSensors) {
      const room = roomFor(dev.zoneId);
      if (!room) continue;
      if (dev.capabilities.includes('alarm_motion')) newMotion.set(room, [...(newMotion.get(room) ?? []), dev.id]);
      if (dev.capabilities.includes('alarm_contact')) {
        const kind = suggestContactKind(dev.name) ?? 'window'; // not recognised from the name: treat as a window, the safe choice for heating
        if (kind !== 'interiorDoor') newContacts.set(room, [...(newContacts.get(room) ?? []), { deviceId: dev.id, kind }]);
      }
    }
    this.d.runtime.knownSensors = sensors.map((dev) => dev.id);
    const zones = config.zones.map((z) => {
      const added = all
        .filter((dev) => dev.zoneId === z.id && !own(dev) && isThermostatCandidate(dev.class, dev.capabilities) && !taken.has(dev.id))
        .map((dev) => ({ deviceId: dev.id, enabled: true }));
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
      if (gone > 0) this.d.log(`[director] ${z.name}: ${gone} removed device(s) dropped`);
      if (addedContacts.length + addedMotion.length > 0) this.d.log(`[director] ${z.name}: ${addedContacts.length + addedMotion.length} new sensor(s) added`);
      if (added.length > 0) this.d.log(`[director] ${z.name}: ${added.length} new thermostat(s) added and active`);
      return { ...z, thermostats, contacts, motionDeviceIds, tempSensorId };
    });
    this.d.saveRuntime();
    if (!changed) return false;
    this.d.setConfig({ ...config, zones });
    this.pruneEmptyZones();
    return true;
  }

  /** A room without any thermostat can do nothing: it is never kept, shown or selectable. */
  pruneEmptyZones(): void {
    const config = this.d.getConfig();
    const kept = config.zones.filter((z) => z.thermostats.length > 0);
    if (kept.length === config.zones.length) return;
    this.d.onZonesDropped(config.zones.filter((z) => !kept.includes(z)).map((z) => z.id));
    this.d.setConfig({ ...config, zones: kept });
  }

  /**
   * A new room for a Homey zone that has a thermostat, with its sensors suggested from the names, added to the
   * configuration. Null when the zone does not exist or has no thermostat.
   */
  createZone(zoneId: string): ZoneConfig | null {
    const gw = this.d.gateway;
    const info = gw.getZones().find((z) => z.id === zoneId);
    if (!info) return null;
    const tree = new Set(gw.zoneTree(zoneId));
    const devs = gw.getDevices().filter((dev) => tree.has(dev.zoneId) && !isHeatSmartDevice(dev.driverId, dev.capabilities));
    // a thermostat belongs to the Homey zone it is placed in, never to that zone's parents
    const thermostats = devs.filter((dev) => dev.zoneId === zoneId && isThermostatCandidate(dev.class, dev.capabilities));
    if (thermostats.length === 0) return null; // no thermostat, no room
    const zone = defaultZone(zoneId, info.name, suggestHeatingType(thermostats[0].capabilities));
    zone.thermostats = thermostats.map((dev) => ({ deviceId: dev.id, enabled: true }));
    zone.contacts = devs
      .filter((dev) => dev.capabilities.includes('alarm_contact'))
      .map((dev) => ({ deviceId: dev.id, kind: suggestContactKind(dev.name) }))
      .filter((c): c is { deviceId: string; kind: NonNullable<typeof c.kind> } => c.kind !== null && c.kind !== 'interiorDoor');
    zone.motionDeviceIds = devs.filter((dev) => dev.capabilities.includes('alarm_motion')).map((dev) => dev.id);
    const config = this.d.getConfig();
    this.d.setConfig({ ...config, zones: [...config.zones, zone] });
    return zone;
  }
}
