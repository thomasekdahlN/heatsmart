import { detectFamily, isHeatSmartDevice, isThermostatCandidate, suggestContactKind, suggestHeatingType } from '../adapters/thermostat';
import { DeviceGateway, DeviceInfo } from '../gateway/DeviceGateway';
import { motionStuckSince } from './sensors';

/** What the settings page can offer the user to pick from. */
export function discover(gw: DeviceGateway, configuredZoneIds: ReadonlySet<string>, now: number) {
  const zones = gw.getZones();
  const devices = gw.getDevices().filter((d) => !isHeatSmartDevice(d.driverId, d.capabilities)); // never offer HeatSmart's own devices
  const byZoneTree = (zoneId: string) => {
    const tree = new Set(gw.zoneTree(zoneId));
    return devices.filter((d) => tree.has(d.zoneId));
  };
  const seenOf = (d: DeviceInfo) => {
    const times = Object.values(d.updated);
    return times.length ? Math.max(...times) : null;
  };
  // the room a device is in, by its own name only (no floor or parent zones in front)
  const roomOf = (zoneId: string) => gw.zonePath(zoneId).split(' > ').pop() ?? '';
  const brief = (d: DeviceInfo) => ({ id: d.id, name: d.name, zone: roomOf(d.zoneId), seen: seenOf(d), available: d.available });
  const thermostatZones = zones
    .map((z) => {
      const inZone = byZoneTree(z.id);
      return {
        id: z.id,
        name: z.name,
        configured: configuredZoneIds.has(z.id),
        thermostats: inZone
          .filter((d) => d.zoneId === z.id && isThermostatCandidate(d.class, d.capabilities, true))
          .map((d) => ({ ...brief(d), family: detectFamily(d.capabilities), suggestedType: suggestHeatingType(d.capabilities, d.class) })),
      };
    })
    .filter((z) => z.thermostats.length > 0);
  const zoneDevices: Record<string, unknown> = {};
  for (const z of zones) {
    const inZone = byZoneTree(z.id);
    zoneDevices[z.id] = {
      contacts: inZone
        .filter((d) => d.capabilities.includes('alarm_contact'))
        .map((d) => ({ ...brief(d), suggestedKind: suggestContactKind(d.name), open: d.values.alarm_contact === true })),
      motion: inZone.filter((d) => d.capabilities.includes('alarm_motion')).map((d) => ({ ...brief(d), stuckSince: motionStuckSince(d, now) })),
      tempSensors: inZone.filter((d) => d.capabilities.includes('measure_temperature') && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
    };
  }
  return {
    zones: thermostatZones,
    zoneDevices,
    users: gw.getUsers().map((u) => ({ id: u.id, name: u.name })),
    presenceDevices: devices.filter((d) => typeof d.values.presence === 'boolean').map(brief),
    switches: devices.filter((d) => d.capabilities.includes('onoff') && d.class !== 'light' && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
    powerDevices: devices.filter((d) => d.capabilities.includes('measure_power') && d.class !== 'evcharger').map(brief),
    // a meter of a room's heating may only count kWh (many heat pump apps)
    energyDevices: devices.filter((d) => (d.capabilities.includes('measure_power') || d.capabilities.includes('meter_power')) && d.class !== 'evcharger').map(brief),
    outdoorCandidates: devices.filter((d) => d.capabilities.includes('measure_temperature') && !isThermostatCandidate(d.class, d.capabilities)).map(brief),
  };
}
