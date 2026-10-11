import { DeviceGateway } from '../gateway/DeviceGateway';
import { ClimateConfig } from '../types';
import { forecastMaxFrom, forecastTempAt, JsonFetcher, MetForecast, parseMetForecast, USER_AGENT } from './met';

export interface OutdoorState {
  temp: number | null;
  source: 'sensor' | 'forecast' | 'none';
  /** the temperature cannot be used (a sensor is configured, its data is old, and there is no forecast to fall back on) */
  stale: boolean;
  /** the configured sensor's data is old or unavailable, whether or not the forecast has taken over */
  sensorStale: boolean;
  avg7: number | null;
}

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

const SENSOR_MAX_AGE_MS = 3 * 3600000;
const FORECAST_REFRESH_MS = 60 * 60000;
const SMOOTH_TAU_MS = 30 * 60000;
const HISTORY_HOURS = 24 * 7;

/** Outdoor temperature (sensor with staleness fallback to MET), smoothing, 7-day mean and forecast. */
export class ClimateService {
  private smoothed: number | null = null;
  private smoothedAt = 0;
  private history: Array<{ h: number; t: number }> = [];
  private forecast: MetForecast | null = null;
  private forecastTriedAt = 0;
  private outdoor: OutdoorState = { temp: null, source: 'none', stale: false, sensorStale: false, avg7: null };

  constructor(
    private readonly deps: {
      gateway: DeviceGateway;
      getConfig: () => ClimateConfig;
      getLocation: () => { lat: number; lon: number } | null;
      fetchJson: JsonFetcher;
      store: Store;
      storeKey: string;
      now?: () => number;
      log: (msg: string) => void;
    },
  ) {
    const raw = deps.store.get(deps.storeKey) as any;
    if (raw && Array.isArray(raw.history)) this.history = raw.history.filter((x: any) => Number.isFinite(x?.h) && Number.isFinite(x?.t));
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  async update(): Promise<void> {
    const cfg = this.deps.getConfig();
    const now = this.now();
    const sensorTemp = this.readSensor(cfg, now);
    if (cfg.useForecast && (this.forecast === null || now - this.forecastTriedAt > FORECAST_REFRESH_MS)) await this.refreshForecast();

    let raw: number | null = null;
    let source: OutdoorState['source'] = 'none';
    if (sensorTemp.value !== null) {
      raw = sensorTemp.value;
      source = 'sensor';
    } else if (cfg.useForecast && this.forecast && now - this.forecast.fetchedAt < 4 * 3600000) {
      // the forecast for this hour, not the temperature at the time it was fetched
      raw = forecastTempAt(this.forecast, now);
      if (raw !== null) source = 'forecast';
    }

    if (raw !== null) {
      const dt = Math.max(0, now - this.smoothedAt);
      if (this.smoothed === null || dt > 6 * 3600000) this.smoothed = raw;
      else this.smoothed += (raw - this.smoothed) * (1 - Math.exp(-dt / SMOOTH_TAU_MS));
      this.smoothedAt = now;
      this.recordHour(now, this.smoothed);
    }
    this.outdoor = {
      temp: raw === null ? null : Math.round((this.smoothed ?? raw) * 10) / 10,
      source,
      // an old sensor is covered by the forecast: only when there is nothing to use is the outdoor temperature unusable
      stale: sensorTemp.stale && source !== 'forecast',
      sensorStale: sensorTemp.stale,
      avg7: this.avg7(now),
    };
  }

  private readSensor(cfg: ClimateConfig, now: number): { value: number | null; stale: boolean } {
    if (!cfg.outdoorDeviceId) return { value: null, stale: false };
    const dev = this.deps.gateway.getDevice(cfg.outdoorDeviceId);
    const v = dev?.values.measure_temperature;
    const updated = dev?.updated.measure_temperature;
    if (!dev || !dev.available || typeof v !== 'number') return { value: null, stale: true };
    if (updated !== undefined && now - updated > SENSOR_MAX_AGE_MS) return { value: null, stale: true };
    return { value: v, stale: false };
  }

  private recordHour(now: number, temp: number): void {
    const h = Math.floor(now / 3600000);
    const last = this.history[this.history.length - 1];
    if (last && last.h === h) return;
    this.history.push({ h, t: Math.round(temp * 10) / 10 });
    this.history = this.history.filter((x) => x.h > h - HISTORY_HOURS).slice(-HISTORY_HOURS);
    this.deps.store.set(this.deps.storeKey, { history: this.history });
  }

  /** Mean of the last 7 days; null until at least 24 hourly samples exist. */
  private avg7(now: number): number | null {
    const h = Math.floor(now / 3600000);
    const recent = this.history.filter((x) => x.h > h - HISTORY_HOURS);
    if (recent.length < 24) return null;
    return Math.round((recent.reduce((s, x) => s + x.t, 0) / recent.length) * 10) / 10;
  }

  private async refreshForecast(): Promise<void> {
    this.forecastTriedAt = this.now();
    const loc = this.deps.getLocation();
    if (!loc) return;
    try {
      // two decimals (about a kilometre) is plenty for a forecast and does not tell the service which house it is
      const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${loc.lat.toFixed(2)}&lon=${loc.lon.toFixed(2)}`;
      const json = await this.deps.fetchJson(url, { 'User-Agent': USER_AGENT, Accept: 'application/json' });
      const parsed = parseMetForecast(json, this.now());
      if (parsed) this.forecast = parsed;
    } catch (err) {
      this.deps.log(`[climate] forecast fetch failed: ${(err as Error).message}`);
    }
  }

  getOutdoor(): OutdoorState {
    return this.outdoor;
  }

  getForecastMax(): number | null {
    if (!this.forecast || this.now() - this.forecast.fetchedAt >= 6 * 3600000) return null;
    return this.forecast.series ? forecastMaxFrom(this.forecast, this.now()) : this.forecast.maxNext10h;
  }
}
