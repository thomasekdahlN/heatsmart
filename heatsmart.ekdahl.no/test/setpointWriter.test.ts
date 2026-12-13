import { describe, expect, it } from 'vitest';
import { SetpointWriter, SetpointWriterRuntime, WriteEvent } from '../lib/SetpointWriter';
import { ZoneConfig } from '../lib/types';
import { FakeGateway } from './helpers/fakeGateway';

function setup(target = 20) {
  const gw = new FakeGateway();
  gw.addZone('z', 'Room');
  gw.addThermostat('t1', 'z', target);
  let now = 1_000_000_000;
  const rt: SetpointWriterRuntime = { originals: {}, lastWrite: {} };
  const writer = new SetpointWriter(gw, rt, () => {}, () => now);
  const zone = { id: 'z', thermostats: [{ deviceId: 't1', enabled: true }] } as unknown as ZoneConfig;
  return { gw, writer, zone, advance: (ms: number) => (now += ms) };
}

describe('SetpointWriter write economy', () => {
  it('does not flip around a rounding edge: 20.3 vs 20.0 is left alone, 20.4 is written', async () => {
    const { gw, writer, zone } = setup(20);
    await writer.apply(zone, 20.3, false);
    expect(gw.writes).toHaveLength(0);
    await writer.apply(zone, 20.4, false);
    expect(gw.writes).toEqual([{ deviceId: 't1', capabilityId: 'target_temperature', value: 20.5 }]);
  });

  it('holds back a small drift within 30 minutes of the last write, then writes it', async () => {
    const { gw, writer, zone, advance } = setup(20);
    await writer.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(10 * 60000);
    const held = await writer.apply(zone, 21.5, false);
    expect(held.skipped[0].reason).toBe('rate-limited');
    advance(21 * 60000);
    await writer.apply(zone, 21.5, false);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 21.5]);
  });

  it('lets a change of a degree or more through at once', async () => {
    const { gw, writer, zone, advance } = setup(20);
    await writer.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(60000);
    await writer.apply(zone, 19, false);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 19]);
  });

  it('does not repeat a value the thermostat did not take, until two hours have passed', async () => {
    const { gw, writer, zone, advance } = setup(20);
    const stuck = () => (gw.devices.get('t1')!.values.target_temperature = 20); // it keeps reporting 20 (e.g. whole degrees only)
    await writer.apply(zone, 21.5, true);
    stuck();
    advance(45 * 60000);
    await writer.apply(zone, 21.5, false);
    expect(gw.writes).toHaveLength(1);
    advance(80 * 60000);
    await writer.apply(zone, 21.5, false);
    expect(gw.writes).toHaveLength(2);
  });

  it('urgent writes still go straight through', async () => {
    const { gw, writer, zone, advance } = setup(20);
    await writer.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(60000);
    await writer.apply(zone, 21.5, true);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 21.5]);
  });

  it('knows the late report of an earlier write as its own echo, but not a value it never wrote', async () => {
    const { gw, writer, zone, advance } = setup(20);
    await writer.apply(zone, 19, true);
    gw.devices.get('t1')!.values.target_temperature = 19;
    advance(2 * 60000);
    await writer.apply(zone, 21, true); // the plan changed before the thermostat had reported the first write
    expect(writer.isEcho('t1', 21)).toBe(true);
    expect(writer.isEcho('t1', 19)).toBe(true); // the late report of the first one is not somebody turning the dial
    expect(writer.isEcho('t1', 23)).toBe(false);
    advance(6 * 60000);
    expect(writer.isEcho('t1', 19)).toBe(false); // long after, the same value is a real change
  });

  it('a write that timed out but reached the thermostat is ours when it reports it later, not a change outside HeatSmart', async () => {
    const { gw, writer, zone, advance } = setup(19);
    gw.failWrites = true; // the command times out, but a Z-Wave thermostat may get it when it wakes up
    const r = await writer.apply(zone, 21, true);
    expect(r.skipped[0].reason).toBe('error');
    advance(40 * 60000);
    expect(writer.isEcho('t1', 21)).toBe(true);
    expect(writer.isEcho('t1', 23)).toBe(false); // a value it never sent is still a real change
    advance(21 * 60000);
    expect(writer.isEcho('t1', 21)).toBe(false); // after an hour the same value is a real change
  });

  it('takes a report of the value it held before our write for a thermostat that did not keep it, for 20 minutes', async () => {
    const { gw, writer, zone, advance } = setup(18);
    await writer.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(7 * 60000);
    expect(writer.isRevert('t1', 18)).toBe(true);
    expect(writer.isRevert('t1', 23)).toBe(false); // a value it never held is somebody turning the dial
    // the write is repeated although the same value was written a moment ago (the 2 hour wait does not apply)
    gw.devices.get('t1')!.values.target_temperature = 18;
    advance(3 * 60000);
    await writer.apply(zone, 21, false);
    expect(gw.writes.map((w) => w.value)).toEqual([21, 21]);
  });

  it('a report long after the write, or one that is not a real change, is not a revert', async () => {
    const { gw, writer, zone, advance } = setup(18);
    await writer.apply(zone, 21, true);
    gw.devices.get('t1')!.values.target_temperature = 21;
    advance(25 * 60000);
    expect(writer.isRevert('t1', 18)).toBe(false);
    const small = setup(20);
    await small.writer.apply(small.zone, 20.5, true);
    expect(small.writer.isRevert('t1', 20)).toBe(false); // half a degree is a rounding, not a plan
  });

  it('gives up after three reverts in an hour', async () => {
    const { gw, writer, zone, advance } = setup(18);
    for (let i = 0; i < 3; i++) {
      await writer.apply(zone, 21, true);
      advance(60000);
      expect(writer.isRevert('t1', 18)).toBe(true);
      gw.devices.get('t1')!.values.target_temperature = 18;
    }
    await writer.apply(zone, 21, true);
    advance(60000);
    expect(writer.isRevert('t1', 18)).toBe(false);
  });
});

describe('SetpointWriter log', () => {
  it('names the room with the thermostat, since several often share a default name', async () => {
    const gw = new FakeGateway();
    gw.addZone('homey-a', 'Wohnzimmer');
    gw.addZone('homey-b', 'Bad');
    gw.addThermostat('a', 'homey-a', 18);
    gw.addThermostat('b', 'homey-b', 18);
    for (const id of ['a', 'b']) gw.devices.get(id)!.name = 'Eve Thermo 20EBP1701';
    const lines: string[] = [];
    const writer = new SetpointWriter(gw, { originals: {}, lastWrite: {} }, (m) => lines.push(m), () => 1_000_000_000);
    gw.failWrites = true;
    await writer.apply({ id: 'room', name: 'Stue', thermostats: [{ deviceId: 'a', enabled: true }] } as unknown as ZoneConfig, 21, true);
    gw.failWrites = false;
    await writer.apply({ id: 'room2', name: 'Bad', thermostats: [{ deviceId: 'b', enabled: true }] } as unknown as ZoneConfig, 22, true);
    writer.isRevert('b', 18);
    expect(lines).toEqual([
      '[setpoint] write to Eve Thermo 20EBP1701 (Stue) failed: write failed',
      '[setpoint] Eve Thermo 20EBP1701 (Bad) went back to 18 after we set 22: not a change by hand, writing again',
    ]);
  });
});

describe('SetpointWriter: a thermostat that does not answer', () => {
  it('tells once when writes start failing, counts the tries, and tells when it answers again', async () => {
    const gw = new FakeGateway();
    gw.addZone('z', 'Room');
    gw.addThermostat('t1', 'z', 20);
    let now = 1_000_000_000;
    const events: WriteEvent[] = [];
    const writer = new SetpointWriter(gw, { originals: {}, lastWrite: {} }, () => {}, () => now, (e) => events.push(e));
    const zone = { id: 'z', thermostats: [{ deviceId: 't1', enabled: true }] } as unknown as ZoneConfig;
    gw.failWrites = true;
    await writer.apply(zone, 22, true);
    now += 60000;
    await writer.apply(zone, 22, true); // within the retry wait: not tried
    now += 5 * 60000;
    await writer.apply(zone, 22, true);
    expect(events.map((e) => e.kind)).toEqual(['failed']);
    expect(writer.troubleOf('t1')).toMatchObject({ tries: 2, error: 'write failed' });
    expect(writer.failuresLastDay('t1')).toBe(2);
    gw.failWrites = false;
    now += 5 * 60000;
    await writer.apply(zone, 22, true);
    expect(events.map((e) => e.kind)).toEqual(['failed', 'answered']);
    expect(events[1]).toMatchObject({ tries: 2 });
    expect(writer.troubleOf('t1')).toBeNull();
    expect(writer.failuresLastDay('t1')).toBe(2);
    now += 25 * 3600000;
    expect(writer.failuresLastDay('t1')).toBe(0);
  });

  it('a write that timed out but arrived all the same ends the problem', async () => {
    const gw = new FakeGateway();
    gw.addZone('z', 'Room');
    gw.addThermostat('t1', 'z', 20);
    let now = 1_000_000_000;
    const events: WriteEvent[] = [];
    const writer = new SetpointWriter(gw, { originals: {}, lastWrite: {} }, () => {}, () => now, (e) => events.push(e));
    const zone = { id: 'z', thermostats: [{ deviceId: 't1', enabled: true }] } as unknown as ZoneConfig;
    gw.failWrites = true;
    await writer.apply(zone, 22, true);
    gw.devices.get('t1')!.values.target_temperature = 22; // the thermostat got it when it woke up
    now += 60000;
    await writer.apply(zone, 22, true);
    expect(events.map((e) => e.kind)).toEqual(['failed', 'answered']);
  });
});
