import { describe, expect, it } from 'vitest';
import { defaultZone } from '../lib/config';
import { RoomPower } from '../lib/director/roomPower';
import { ZoneConfig } from '../lib/types';
import { FakeGateway } from './helpers/fakeGateway';

const MIN = 60000;

function room(over: Partial<ZoneConfig> = {}): ZoneConfig {
  return { ...defaultZone('tv', 'TV room', 'airToAir'), thermostats: [{ deviceId: 'hp', enabled: true }], ...over };
}

describe('the power of a room\'s heating', () => {
  it('reads the chosen meter and averages it over the rounds between two samples', () => {
    const gw = new FakeGateway();
    gw.addThermostat('hp', 'root');
    gw.addDevice({ id: 'shelly', values: { measure_power: 400 } });
    const p = new RoomPower(gw);
    const z = room({ powerDeviceId: 'shelly' });
    expect(p.source(z)).toBe('meter');
    p.add(z, 0);
    gw.devices.get('shelly')!.values.measure_power = 1200;
    p.add(z, MIN);
    expect(p.peek('tv')).toBe(800);
    expect(p.take('tv')).toBe(800);
    expect(p.take('tv')).toBeNull(); // taken: the next sample starts afresh
  });

  it('a meter that only counts kWh is read as its increase over half an hour or more', () => {
    const gw = new FakeGateway();
    gw.addThermostat('hp', 'root');
    gw.addDevice({ id: 'pump', values: { meter_power: 100 } });
    const p = new RoomPower(gw);
    const z = room({ powerDeviceId: 'pump' });
    expect(p.read(z, 0)).toBeNull();
    gw.devices.get('pump')!.values.meter_power = 100.3;
    expect(p.read(z, 20 * MIN)).toBeNull(); // not half an hour yet
    gw.devices.get('pump')!.values.meter_power = 100.5;
    expect(p.read(z, 30 * MIN)).toBeCloseTo(1000, 0); // 0.5 kWh in half an hour
    gw.devices.get('pump')!.values.meter_power = 0.1; // the count was reset
    expect(p.read(z, 31 * MIN)).toBeNull();
  });

  it('falls back to thermostats that measure their own power, and leaves water-heated rooms out', () => {
    const gw = new FakeGateway();
    gw.addThermostat('hp', 'root', 20, 21, ['measure_power']);
    gw.devices.get('hp')!.values.measure_power = 650;
    gw.addDevice({ id: 'shelly', values: { measure_power: 400 } });
    const p = new RoomPower(gw);
    expect(p.source(room())).toBe('thermostat');
    expect(p.read(room(), 0)).toBe(650);
    // a water-heated room draws its power at the heat pump or boiler, not in the room
    const water = room({ heatingType: 'hydronic', powerDeviceId: 'shelly' });
    expect(p.source(water)).toBeNull();
    expect(p.read(water, 0)).toBeNull();
    // a meter that is gone or does not answer gives nothing
    gw.devices.get('shelly')!.available = false;
    expect(p.read(room({ powerDeviceId: 'shelly' }), 0)).toBeNull();
  });
});
