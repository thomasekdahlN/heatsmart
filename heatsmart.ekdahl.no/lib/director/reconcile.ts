import { isHeatSmartDevice, isThermostatCandidate, suggestContactKind, suggestHeatingType } from '../adapters/thermostat';
import { defaultZone } from '../config';
import { DeviceGateway, DeviceInfo } from '../gateway/DeviceGateway';
import { Config, ContactRef, ZoneConfig } from '../types';

export interface ReconcilerDeps {
  gateway: DeviceGateway;
  log: (msg: string) => void;
  getConfig: () => Config;
  /** replaces the configuration and saves it */
  setConfig: (config: Config) => void;
  /** the sensors seen so far; kept with the runtime state that is saved with the rest */
  runtime: { knownSensors: string[] | null; knownThermostats: string[] | null };
  saveRuntime: () => void;
  /** rooms that left the configuration here, so the rest of the app can forget what it holds for them */
  onZonesDropped: (zoneIds: string[]) => void;
  /** a room was made on its own, because a new thermostat was placed in it in Homey */
  onRoomAdded?: (name: string, thermostats: number) => void;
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
    const cleaned = this.dropOwnDevices(config.zones);
    this.d.setConfig({ ...config, zones: cleaned });
    // a room whose only "thermostat" was HeatSmart's own device was never a room
    this.dropRooms(config.zones.filter((z, i) => z.thermostats.length > 0 && cleaned[i].thermostats.length === 0).map((z) => z.id), 'had only HeatSmart\'s own device');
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
    const emptied: string[] = [];
    for (const z of zones) {
      const kept = z.thermostats.filter((t) => owner.get(t.deviceId) === z.id);
      if (kept.length !== z.thermostats.length) {
        if (kept.length === 0) emptied.push(z.id);
        z.thermostats = kept;
        changed = true;
      }
    }
    if (!changed) return;
    this.d.setConfig({ ...this.d.getConfig(), zones });
    // its thermostats belong to another room: the room itself was a mistake (a floor listed as a room)
    this.dropRooms(emptied, 'its thermostats belong to another room');
  }

  /** Lets rooms go (the rest of the app forgets what it holds for them). */
  private dropRooms(ids: string[], why: string): void {
    if (!ids.length) return;
    const config = this.d.getConfig();
    for (const z of config.zones.filter((x) => ids.includes(x.id))) this.d.log(`[director] ${z.name}: removed, ${why}`);
    this.d.onZonesDropped(ids);
    this.d.setConfig({ ...config, zones: config.zones.filter((z) => !ids.includes(z.id)) });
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
    const movedAway: string[] = [];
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
      const powerDeviceId = z.powerDeviceId && !exists(z.powerDeviceId) ? null : z.powerDeviceId ?? null;
      if (added.length === 0 && addedContacts.length === 0 && addedMotion.length === 0 && thermostats.length === z.thermostats.length && contacts.length === z.contacts.length && motionDeviceIds.length === z.motionDeviceIds.length && tempSensorId === z.tempSensorId && powerDeviceId === (z.powerDeviceId ?? null)) return z;
      changed = true;
      const gone = z.thermostats.filter((t) => !exists(t.deviceId) || moved(z, t)).length + (z.contacts.length - contacts.length) + (z.motionDeviceIds.length - motionDeviceIds.length) + (tempSensorId !== z.tempSensorId ? 1 : 0) + (powerDeviceId !== (z.powerDeviceId ?? null) ? 1 : 0);
      if (gone > 0) this.d.log(`[director] ${z.name}: ${gone} removed device(s) dropped`);
      // a thermostat that is swapped is first removed and later added: the room keeps its settings, calendar and learning and
      // waits for the new one (which is taken in use as soon as it is placed in the room in Homey)
      if (thermostats.length === 0 && z.thermostats.length > 0) {
        // all of them moved to another room HeatSmart controls (or were HeatSmart's own device): nothing of its own was ever lost
        const ownDevice = (id: string) => all.some((dev) => dev.id === id && own(dev));
        if (z.thermostats.every((t) => ownDevice(t.deviceId) || (exists(t.deviceId) && moved(z, t)))) movedAway.push(z.id);
        else this.d.log(`[director] ${z.name}: its last thermostat is gone; the room is kept and waits for a new one in the room in Homey`);
      }
      if (addedContacts.length + addedMotion.length > 0) this.d.log(`[director] ${z.name}: ${addedContacts.length + addedMotion.length} new sensor(s) added`);
      if (added.length > 0) this.d.log(`[director] ${z.name}: ${added.length} new thermostat(s) added and active`);
      return { ...z, thermostats, contacts, motionDeviceIds, tempSensorId, powerDeviceId };
    });
    const fresh = this.newRooms(all, configured, taken, sensors);
    if (fresh.length) changed = true;
    this.d.saveRuntime();
    if (!changed) return false;
    this.d.setConfig({ ...config, zones: [...zones, ...fresh] });
    this.dropRooms(movedAway, 'its thermostats moved to another room, or were HeatSmart\'s own devices');
    for (const z of fresh) {
      this.d.log(`[director] ${z.name}: a new thermostat was placed in it in Homey, so it is now a room HeatSmart controls (${z.heatingType}, the usual calendar)`);
      this.d.onRoomAdded?.(z.name, z.thermostats.length);
    }
    return true;
  }

  /**
   * A thermostat that is new in Homey (not there the last time HeatSmart looked) in a room HeatSmart does not control yet makes
   * that room one, with the usual calendar, the heating type the thermostat suggests, and the room's window contacts and motion
   * sensors, the same as "Add room" does. Thermostats that were already there when HeatSmart first looked are left alone: a room
   * left out on purpose is not taken over. Only after the setup has been done.
   */
  private newRooms(all: DeviceInfo[], configured: Set<string>, taken: Set<string>, sensors: DeviceInfo[]): ZoneConfig[] {
    const own = (dev: DeviceInfo) => isHeatSmartDevice(dev.driverId, dev.capabilities);
    const thermostats = all.filter((dev) => !own(dev) && isThermostatCandidate(dev.class, dev.capabilities));
    const firstLook = this.d.runtime.knownThermostats === null;
    const known = new Set(this.d.runtime.knownThermostats ?? []);
    this.d.runtime.knownThermostats = thermostats.map((dev) => dev.id);
    if (firstLook || !this.d.getConfig().onboarded) return [];
    const byZone = new Map<string, DeviceInfo[]>();
    for (const dev of thermostats) {
      if (known.has(dev.id) || taken.has(dev.id) || configured.has(dev.zoneId)) continue;
      byZone.set(dev.zoneId, [...(byZone.get(dev.zoneId) ?? []), dev]);
    }
    const names = new Map(this.d.gateway.getZones().map((zn) => [zn.id, zn.name]));
    const out: ZoneConfig[] = [];
    for (const [zoneId, devs] of byZone) {
      const name = names.get(zoneId);
      if (!name) continue;
      // every thermostat in the room comes along, also ones that were there before
      const inRoom = thermostats.filter((dev) => dev.zoneId === zoneId && !taken.has(dev.id));
      const here = sensors.filter((dev) => dev.zoneId === zoneId);
      const contacts: ContactRef[] = here
        .filter((dev) => dev.capabilities.includes('alarm_contact'))
        .map((dev) => ({ deviceId: dev.id, kind: suggestContactKind(dev.name) ?? 'window' }))
        .filter((c) => c.kind !== 'interiorDoor');
      out.push({
        ...defaultZone(zoneId, name, suggestHeatingType(devs[0].capabilities, devs[0].class)),
        thermostats: inRoom.map((dev) => ({ deviceId: dev.id, enabled: true })),
        contacts,
        motionDeviceIds: here.filter((dev) => dev.capabilities.includes('alarm_motion')).map((dev) => dev.id),
      });
      for (const dev of inRoom) taken.add(dev.id);
    }
    return out;
  }

  /**
   * A room is only let go when its zone is gone from Homey. A room that has lost its thermostat is kept (with a warning) until a
   * new one is placed in it: removing the old thermostat before adding the new one must not throw away the room's settings.
   * Nothing is touched when Homey's zone list could not be read.
   */
  pruneGoneZones(): void {
    const homeyZones = this.d.gateway.getZones();
    if (homeyZones.length === 0) return;
    const config = this.d.getConfig();
    const exists = new Set(homeyZones.map((z) => z.id));
    const kept = config.zones.filter((z) => exists.has(z.id));
    if (kept.length === config.zones.length) return;
    const gone = config.zones.filter((z) => !kept.includes(z));
    for (const z of gone) this.d.log(`[director] ${z.name}: the zone is gone from Homey, so the room is removed`);
    this.d.onZonesDropped(gone.map((z) => z.id));
    this.d.setConfig({ ...config, zones: kept });
  }
}
