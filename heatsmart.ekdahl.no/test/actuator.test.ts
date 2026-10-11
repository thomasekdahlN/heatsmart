import { describe, expect, it } from 'vitest';
import { Actuator, ActuatorRuntime } from '../lib/Actuator';
import { ZoneConfig } from '../lib/types';
import { FakeGateway } from './helpers/fakeGateway';

function setup(target = 20) {
  const gw = new FakeGateway();
  gw.addZone('z', 'Room');
  gw.addThermostat('t1', 'z', target);
  let now = 1_000_000_000;
  const rt: ActuatorRuntime = { originals: {}, lastWrite: {} };
  const actuator = new Actuator(gw, rt, () => {}, () => now);
  const zone = { id: 'z', thermostats: [{ deviceId: 't1', enabled: true }] } as unknown as ZoneConfig;
  return { gw, actuator, zone, advance: (ms: number) => (now += ms) };
}

describe('Actuator write economy', () => {
  it('does not flip around a rounding edge: 20.3 vs 20.0 is left alone, 20.4 is written', async () => {
    const { gw, actuator, zone } = setup(20);
    await actuator.apply(zone, 20.3, false);
    expect(gw.writes).toHaveLength(0);
    await actuator.apply(zone, 20.4, false);
    expect(gw.writes).toEqual([{ deviceId: 't1', capabilityId: 'target_temperature', value: 20.5 }]);
  });

  it('holds back a small drift within 30 minutes of the last write, then writes it', async () => {
    const { gw, actuator, zone, advance } = setup(20);
    await actuator.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(10 * 60000);
    const held = await actuator.apply(zone, 21.5, false);
    expect(held.skipped[0].reason).toBe('rate-limited');
    advance(21 * 60000);
    await actuator.apply(zone, 21.5, false);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 21.5]);
  });

  it('lets a change of a degree or more through at once', async () => {
    const { gw, actuator, zone, advance } = setup(20);
    await actuator.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(60000);
    await actuator.apply(zone, 19, false);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 19]);
  });

  it('does not repeat a value the thermostat did not take, until two hours have passed', async () => {
    const { gw, actuator, zone, advance } = setup(20);
    const stuck = () => (gw.devices.get('t1')!.values.target_temperature = 20); // it keeps reporting 20 (e.g. whole degrees only)
    await actuator.apply(zone, 21.5, true);
    stuck();
    advance(45 * 60000);
    await actuator.apply(zone, 21.5, false);
    expect(gw.writes).toHaveLength(1);
    advance(80 * 60000);
    await actuator.apply(zone, 21.5, false);
    expect(gw.writes).toHaveLength(2);
  });

  it('urgent writes still go straight through', async () => {
    const { gw, actuator, zone, advance } = setup(20);
    await actuator.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(60000);
    await actuator.apply(zone, 21.5, true);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 21.5]);
  });

  it('knows the late report of an earlier write as its own echo, but not a value it never wrote', async () => {
    const { gw, actuator, zone, advance } = setup(20);
    await actuator.apply(zone, 19, true);
    gw.devices.get('t1')!.values.target_temperature = 19;
    advance(2 * 60000);
    await actuator.apply(zone, 21, true); // the plan changed before the thermostat had reported the first write
    expect(actuator.isEcho('t1', 21)).toBe(true);
    expect(actuator.isEcho('t1', 19)).toBe(true); // the late report of the first one is not somebody turning the dial
    expect(actuator.isEcho('t1', 23)).toBe(false);
    advance(6 * 60000);
    expect(actuator.isEcho('t1', 19)).toBe(false); // long after, the same value is a real change
  });
});
