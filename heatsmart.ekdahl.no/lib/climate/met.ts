import https from 'https';

export interface MetForecast {
  /** air temperature at the time of the fetch (the entry closest to it), °C */
  currentTemp: number | null;
  /** highest forecast air temperature in the 10 hours after the fetch */
  maxNext10h: number | null;
  fetchedAt: number;
  /** the hourly forecast itself, so the temperature can be read for any time until the next fetch */
  series?: Array<{ t: number; v: number }>;
}

/** Who is asking the free weather and price services: they want a name and where to reach it. */
export const USER_AGENT = 'no.ekdahl.heatsmart https://github.com/thomasekdahlN/homey-heatsmart';

/** The forecast air temperature at a time (straight line between the hours); null outside the forecast. */
export function forecastTempAt(f: MetForecast, ms: number): number | null {
  const s = f.series;
  if (!s || s.length === 0) return f.currentTemp;
  if (ms <= s[0].t) return ms >= s[0].t - 3600000 ? s[0].v : null;
  for (let i = 1; i < s.length; i++) {
    if (ms <= s[i].t) {
      const a = s[i - 1];
      const b = s[i];
      return a.v + ((ms - a.t) / (b.t - a.t || 1)) * (b.v - a.v);
    }
  }
  return null;
}

/** The highest forecast temperature in the `hours` after `ms`; null when the forecast does not reach that far. */
export function forecastMaxFrom(f: MetForecast, ms: number, hours = 10): number | null {
  const s = (f.series ?? []).filter((x) => x.t >= ms - 3600000 && x.t <= ms + hours * 3600000);
  return s.length ? Math.max(...s.map((x) => x.v)) : null;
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
  const closest = temps.reduce((a, b) => (Math.abs(b.t - nowMs) < Math.abs(a.t - nowMs) ? b : a));
  return {
    currentTemp: closest.v,
    maxNext10h: upcoming.length ? Math.max(...upcoming.map((x) => x.v)) : null,
    fetchedAt: nowMs,
    series: temps.filter((x) => x.t <= nowMs + 48 * 3600000).sort((a, b) => a.t - b.t),
  };
}

export type JsonFetcher = (url: string, headers: Record<string, string>) => Promise<any>;

/** The answers of these services are small; anything bigger is not what was asked for. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export const httpsJson: JsonFetcher = (url, headers) => get(url, headers, 0);

function get(url: string, headers: Record<string, string>, redirects: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 15000 }, (res) => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) return reject(new Error('too many redirects'));
        let next: URL;
        try {
          next = new URL(res.headers.location, url);
        } catch {
          return reject(new Error('bad redirect'));
        }
        if (next.protocol !== 'https:') return reject(new Error('redirect to a page that is not https'));
        get(next.toString(), headers, redirects + 1).then(resolve, reject);
        return;
      }
      if (!status || status >= 400) {
        res.resume();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      let body = '';
      // a connection that drops in the middle of the answer ends neither with 'end' nor with an error on the request
      res.on('aborted', () => reject(new Error('connection closed before the answer was complete')));
      res.on('error', reject);
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        body += c;
        if (body.length > MAX_BODY_BYTES) req.destroy(new Error('answer too large'));
      });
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
}
