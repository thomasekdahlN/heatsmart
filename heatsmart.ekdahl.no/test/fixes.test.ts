import { describe, expect, it } from 'vitest';
import { ClimateService } from '../lib/climate/ClimateService';
import { sanitizeConfig } from '../lib/config';
import { assertWritable } from '../lib/gateway/DeviceGateway';
import { fitModel, Row } from '../lib/learning/analyze';
import { seedModel } from '../lib/engine/thermal';
import { echoTolerance, SetpointWriter, SetpointWriterRuntime } from '../lib/SetpointWriter';
import { CapacityGuard } from '../lib/capacity/CapacityGuard';
import { defaultConfig, defaultZone } from '../lib/config';
import { FakeGateway } from './helpers/fakeGateway';
import { TZ } from './helpers/ctx';

const NOW = Date.UTC(2026, 0, 14, 11, 0);

describe('outdoor temperature when the sensor is old', () => {
  const forecast = {
    properties: {
      timeseries: Array.from({ length: 30 }, (_, i) => ({ time: new Date(NOW - 3600000 + i * 3600000).toISOString(), data: { instant: { details: { air_temperature: 3 } } } })),
    },
  };
  const make = (useForecast: boolean, sensorAgeMs: number) => {
    const gw = new FakeGateway();
    gw.addDevice({ id: 'out', capabilities: ['measure_temperature'], values: { measure_temperature: -5 }, updated: { measure_temperature: NOW - sensorAgeMs } });
    return new ClimateService({
      gateway: gw,
      getConfig: () => ({ outdoorDeviceId: 'out', useForecast, curve: [], seasonEnabled: false }),
      getLocation: () => ({ lat: 59, lon: 10 }),
      fetchJson: async () => forecast,
      store: { get: () => undefined, set: () => {} },
      storeKey: 'climate',
      now: () => NOW,
      log: () => {},
    });
  };

  it('is usable from the forecast when the sensor is old (the room decisions must not drop the outdoor temperature)', async () => {
    const c = make(true, 5 * 3600000);
    await c.update();
    expect(c.getOutdoor()).toMatchObject({ source: 'forecast', temp: 3, stale: false, sensorStale: true });
  });

  it('is unusable when the sensor is old and there is no forecast to take over', async () => {
    const c = make(false, 5 * 3600000);
    await c.update();
    expect(c.getOutdoor()).toMatchObject({ source: 'none', temp: null, stale: true, sensorStale: true });
  });

  it('uses a fresh sensor as before', async () => {
    const c = make(true, 60000);
    await c.update();
    expect(c.getOutdoor()).toMatchObject({ source: 'sensor', temp: -5, stale: false, sensorStale: false });
  });
});

describe('empty and missing numbers in the settings', () => {
  it('fall back to the default instead of becoming 0', () => {
    const c = sanitizeConfig({
      price: { type: 'fixed', fixedNokPerKwh: '', vatPct: null, otherChargesNok: '  ' },
      capacity: { bufferPct: '', limitsKw: Array(12).fill('') },
      presence: { awayDelayHours: '' },
      zones: [{ id: 'z', minTemp: '', maxTemp: null, thermostats: [{ deviceId: 'a' }], shed: { maxDropC: '' } }],
    });
    const d = defaultConfig();
    expect(c.price.fixedNokPerKwh).toBe(d.price.fixedNokPerKwh);
    expect(c.price.vatPct).toBe(d.price.vatPct);
    expect(c.capacity.bufferPct).toBe(d.capacity.bufferPct);
    expect(c.capacity.limitsKw).toEqual(d.capacity.limitsKw);
    expect(c.presence.awayDelayHours).toBe(d.presence.awayDelayHours);
    expect(c.zones[0].minTemp).toBe(10);
    expect(c.zones[0].maxTemp).toBe(26);
    expect(c.zones[0].shed.maxDropC).toBe(2);
  });

  it('keeps a real 0 where 0 is allowed', () => {
    const c = sanitizeConfig({ price: { type: 'fixed', fixedNokPerKwh: 0, otherChargesNok: 0, defaultsVersion: 2 }, capacity: { limitsKw: Array(12).fill(0), defaultsVersion: 3 } });
    expect(c.price.fixedNokPerKwh).toBe(0);
    expect(c.price.otherChargesNok).toBe(0);
    expect(c.capacity.limitsKw.every((v) => v === 0)).toBe(true);
    expect(sanitizeConfig({ price: { fixedNokPerKwh: '0.75' } }).price.fixedNokPerKwh).toBe(0.75);
  });
});

describe('what the gateway may write', () => {
  it('only the wanted temperature and a switch', () => {
    expect(() => assertWritable('target_temperature')).not.toThrow();
    expect(() => assertWritable('onoff')).not.toThrow();
    expect(() => assertWritable('locked')).toThrow();
    expect(() => assertWritable('windowcoverings_set')).toThrow();
  });
});

describe('tolerance for a thermostat that rounds', () => {
  it('is a little over half the step, never under 0.1', () => {
    expect(echoTolerance(0.5)).toBeCloseTo(0.26, 5);
    expect(echoTolerance(1)).toBeCloseTo(0.51, 5);
    expect(echoTolerance(0.1)).toBe(0.1);
    expect(echoTolerance(undefined)).toBeCloseTo(0.26, 5);
  });

  it('counts a report rounded to a whole degree as the echo of our own write when the step says so', () => {
    const gw = new FakeGateway();
    gw.addThermostat('t', 'root', 18, 20);
    const rt: SetpointWriterRuntime = { originals: {}, lastWrite: {} };
    let now = NOW;
    const w = new SetpointWriter(gw, rt, () => {}, () => now);
    const zone = { ...defaultZone('z', 'Z'), thermostats: [{ deviceId: 't', enabled: true }] };
    return w.apply(zone, 20.5, true).then(() => {
      expect(w.isEcho('t', 21, echoTolerance(1))).toBe(true);
      expect(w.isEcho('t', 21, echoTolerance(0.5))).toBe(false);
      now += 6 * 60000;
      expect(w.isEcho('t', 20.5, echoTolerance(0.5))).toBe(false); // too long ago
    });
  });
});

describe('handing thermostats back', () => {
  it('releaseDevices restores the original setpoint and forgets it, and ignores a device that is gone', async () => {
    const gw = new FakeGateway();
    gw.addThermostat('t1', 'root', 18, 20);
    gw.addThermostat('t2', 'root', 19, 20);
    const rt: SetpointWriterRuntime = { originals: {}, lastWrite: {} };
    const w = new SetpointWriter(gw, rt, () => {}, () => NOW);
    const zone = { ...defaultZone('z', 'Z'), thermostats: [{ deviceId: 't1', enabled: true }, { deviceId: 't2', enabled: true }] };
    await w.apply(zone, 21, true);
    expect(rt.originals).toEqual({ t1: 18, t2: 19 });
    gw.devices.delete('t2');
    await w.releaseDevices(['t1', 't2', 'unknown']);
    expect(gw.getDevice('t1')!.values.target_temperature).toBe(18);
    expect(rt.originals).toEqual({});
    expect(rt.lastWrite).toEqual({});
  });
});

describe('learning windows', () => {
  it('do not overlap: twelve hours of heating are about 24 half-hours, not three times that', () => {
    const t0 = Math.floor(Date.UTC(2026, 0, 1) / 60000);
    const rows: Row[] = Array.from({ length: 12 * 12 }, (_, i) => [t0 + i * 5, 200, 42, 0, 1, null]);
    const fit = fitModel(rows, seedModel('high', 'hydronic'), t0 + 12 * 60);
    expect(fit.heatSamples).toBeGreaterThanOrEqual(20);
    expect(fit.heatSamples).toBeLessThanOrEqual(24);
  });
});

describe('the power guard saves only what changed', () => {
  it('writes nothing again and again when there is no meter', () => {
    const cfg = defaultConfig();
    cfg.capacity.enabled = true;
    cfg.capacity.limitsKw = Array(12).fill(5);
    let now = NOW;
    let writes = 0;
    const store = { get: () => undefined, set: () => void writes++ };
    const guard = new CapacityGuard({
      getConfig: () => cfg,
      gateway: new FakeGateway(),
      getTimezone: () => TZ,
      now: () => now,
      store,
      storeKey: 'cap',
      log: () => {},
      getZones: () => [],
      onShedChange: () => {},
      emit: () => {},
    });
    for (let i = 0; i < 90; i++) {
      now += 10000;
      guard.tick();
    }
    expect(writes).toBeLessThanOrEqual(1);
  });
});
