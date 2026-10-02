import https from 'https';

export interface MetForecast {
  /** air temperature of the first entry, °C */
  currentTemp: number | null;
  /** highest forecast air temperature in the next 10 hours */
  maxNext10h: number | null;
  fetchedAt: number;
}

/** Parses MET Locationforecast 2.0 "compact" JSON. */
export function parseMetForecast(json: any, nowMs: number): MetForecast | null {
  const series = json?.properties?.timeseries;
  if (!Array.isArray(series) || series.length === 0) return null;
  const temps: Array<{ t: number; v: number }> = [];
  for (const e of series) {
    const v = e?.data?.instant?.details?.air_temperature;
    const t = Date.parse(e?.time);
    if (typeof v === 'number' && Number.isFinite(t)) temps.push({ t, v });
  }
  if (!temps.length) return null;
  const upcoming = temps.filter((x) => x.t >= nowMs - 3600000 && x.t <= nowMs + 10 * 3600000);
  return {
    currentTemp: temps[0].v,
    maxNext10h: upcoming.length ? Math.max(...upcoming.map((x) => x.v)) : null,
    fetchedAt: nowMs,
  };
}

export type JsonFetcher = (url: string, headers: Record<string, string>) => Promise<any>;

export const httpsJson: JsonFetcher = (url, headers) =>
  new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 15000 }, (res) => {
      if (!res.statusCode || res.statusCode >= 400) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
