/**
 * What the sun does to a room, for the graph "Sun heating": the room model replayed on the real outdoor temperature and the real
 * sunlight of the last days, once with the sun term the room has learned and once without it, against the temperature that was
 * measured. If the line with the sun follows the measured one more closely than the line without it, the room has learned
 * something true about the sun. The bins answer the same question in another way: how many degrees per hour the room warmed
 * more than the model without the sun says it should, at each strength of sunlight, against what the learned term claims.
 */
export interface SunSample {
  t: number;
  temp: number;
  target: number;
  outdoor: number | null;
  heating: boolean | null;
  /** sunlight on the room's windows, W/m²; null when unknown */
  sun: number | null;
}

export interface SunModel {
  k: number;
  H: number;
  /** °C per hour per kW/m² of sunlight */
  S: number;
}

export interface SunBin {
  /** the middle of the bin, kW/m² */
  sunKw: number;
  /** the extra warming that was measured, °C per hour */
  observed: number;
  /** what the learned sun term says it should be, °C per hour */
  predicted: number;
  /** half-hour windows in the bin */
  n: number;
}

export interface SunReport {
  /** [ms, °C] */
  measured: Array<[number, number]>;
  withSun: Array<[number, number]>;
  withoutSun: Array<[number, number]>;
  /** [ms, kW/m²] */
  sun: Array<[number, number]>;
  maeWithSun: number | null;
  maeWithoutSun: number | null;
  bins: SunBin[];
  /** hours of the period with sunlight on the windows (more than 0.1 kW/m²) */
  sunnyHours: number;
  /** is there any sunlight data in the period at all */
  hasSun: boolean;
}

const HOUR = 3600000;
/** The replay starts again from the measured temperature this often, so one error does not carry through the whole period. */
const REANCHOR_MS = 3 * HOUR;
const BIN_KW = 0.1;
const MIN_PER_BIN = 3;

/** The same rule as the graphs: the thermostat's own signal, or (without one) the room is clearly below its target. */
export function isHeatingSample(r: Pick<SunSample, 'heating' | 'target' | 'temp'>): boolean {
  return r.heating === true || (r.heating === null && r.target - r.temp >= 0.3);
}

function replay(rows: SunSample[], m: SunModel, useSun: boolean): { pts: Array<[number, number]>; mae: number | null } {
  const pts: Array<[number, number]> = [];
  let err = 0;
  let n = 0;
  let T = 0;
  let anchor = -Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.t - anchor >= REANCHOR_MS) {
      T = r.temp;
      anchor = r.t;
    }
    pts.push([r.t, Math.round(T * 100) / 100]);
    if (anchor !== r.t) {
      err += Math.abs(T - r.temp);
      n++;
    }
    const next = rows[i + 1];
    if (!next) break;
    const dtH = Math.min(15, (next.t - r.t) / 60000) / 60;
    const u = isHeatingSample(r) ? 1 : 0;
    const out = r.outdoor === null ? 5 : r.outdoor;
    const sunKw = useSun && r.sun !== null ? r.sun / 1000 : 0;
    T += (m.H * u - m.k * (T - out) + m.S * sunKw) * dtH;
  }
  return { pts, mae: n ? err / n : null };
}

/** Half-hour windows: the warming that was measured beyond what the model without the sun explains, by strength of sunlight. */
function bins(rows: SunSample[], m: SunModel): SunBin[] {
  const acc = new Map<number, { sum: number; n: number }>();
  for (let i = 0; i < rows.length - 1; ) {
    let j = i + 1;
    while (j < rows.length && rows[j].t - rows[i].t < 30 * 60000) j++;
    if (j >= rows.length || rows[j].t - rows[i].t > 40 * 60000) {
      i++;
      continue;
    }
    let ok = true;
    let u = 0;
    let gap = 0;
    let sun = 0;
    for (let q = i; q < j; q++) {
      const r = rows[q];
      if (r.outdoor === null || r.sun === null || rows[q + 1].t - r.t > 22 * 60000) {
        ok = false;
        break;
      }
      u += isHeatingSample(r) ? 1 : 0;
      gap += r.temp - r.outdoor;
      sun += r.sun / 1000;
    }
    if (!ok) {
      i++;
      continue;
    }
    const cnt = j - i;
    const dtH = (rows[j].t - rows[i].t) / HOUR;
    const observed = (rows[j].temp - rows[i].temp) / dtH;
    const withoutSun = m.H * (u / cnt) - m.k * (gap / cnt);
    const key = Math.floor(sun / cnt / BIN_KW);
    const b = acc.get(key) ?? { sum: 0, n: 0 };
    b.sum += observed - withoutSun;
    b.n++;
    acc.set(key, b);
    i = j;
  }
  return [...acc.entries()]
    .filter(([, b]) => b.n >= MIN_PER_BIN)
    .sort((a, b) => a[0] - b[0])
    .map(([key, b]) => {
      const sunKw = Math.round((key + 0.5) * BIN_KW * 100) / 100;
      return { sunKw, observed: Math.round((b.sum / b.n) * 100) / 100, predicted: Math.round(m.S * sunKw * 100) / 100, n: b.n };
    });
}

export function sunReport(rows: SunSample[], model: SunModel): SunReport {
  const withSun = replay(rows, model, true);
  const without = replay(rows, model, false);
  const sunny = rows.filter((r) => r.sun !== null && r.sun / 1000 > 0.1).length;
  const spanH = rows.length > 1 ? (rows[rows.length - 1].t - rows[0].t) / HOUR : 0;
  return {
    measured: rows.map((r) => [r.t, r.temp]),
    withSun: withSun.pts,
    withoutSun: without.pts,
    sun: rows.filter((r) => r.sun !== null).map((r) => [r.t, Math.round((r.sun as number)) / 1000]),
    maeWithSun: withSun.mae === null ? null : Math.round(withSun.mae * 100) / 100,
    maeWithoutSun: without.mae === null ? null : Math.round(without.mae * 100) / 100,
    bins: bins(rows, model),
    sunnyHours: rows.length > 1 ? Math.round((sunny * (spanH / (rows.length - 1)) * 10)) / 10 : 0,
    hasSun: rows.some((r) => r.sun !== null),
  };
}
