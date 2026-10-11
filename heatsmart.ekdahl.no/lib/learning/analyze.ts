import { coastHoursFromK, heatUpHoursFrom, RoomModel } from './model';

/**
 * Thermal learning from logged samples.
 * Row = [minutes since epoch, room temp ×10, wanted temp ×2, outdoor ×10 or null, heat code, sunlight on the windows in W/m² or null]
 * heat code: 0 not heating, 1 heating, 2 excluded (window open etc.), 3 no heating signal (inferred from wanted temperature)
 */
export type Row = [number, number, number, number | null, number, (number | null)?];

export interface Fit {
  k: number;
  H: number;
  coastHours: number;
  heatUpHours: number | null;
  /** °C per hour per kW/m² of sunlight on the windows; 0 until there is enough sunny data */
  S: number;
  /** sunny 30-minute windows the sun term is based on */
  sunSamples: number;
  /** 30-minute windows without / with heating that the fit is based on */
  idleSamples: number;
  heatSamples: number;
  /** how many days the samples span, first to last */
  spanDays: number;
  /** on how many different days those windows (and the sunny ones) lie */
  idleDays: number;
  heatDays: number;
  sunDays: number;
  /** enough of both kinds of data for the result to replace the preset */
  usable: boolean;
}

const WINDOW_MIN = 30;
const MAX_WINDOW_MIN = 40;
// the fit looks at a sliding month; newer data counts more (half-life two weeks: the oldest day still counts about a fifth of the newest)
const HALF_LIFE_MIN = 14 * 24 * 60;
// The windows do not overlap, so the prior weighs a third of what it did when they did. "Enough data" is both a number of windows
// and a spread over time: a few hours of heating and of idling can lie on one single day, and one day (its weather, who was home)
// says too little about how the room behaves. The preset stays in use until the room has shown both kinds of behaviour on several days.
const PRIOR_WEIGHT = 10;
/**
 * The model is only trusted after a month of data: the samples have to span 28 days (the sliding window holds 30), with 96
 * separate half-hours (48 hours) of heating and of idling, on at least 10 different days each. A week of a room's behaviour is
 * one week's weather and one week's habits.
 */
export const MIN_SPAN_DAYS = 28;
const MIN_PER_KIND = 96;
const MIN_DAYS_PER_KIND = 10;
/**
 * The sun term is more demanding: 120 sunny half-hours (60 hours) on at least 14 different days, because weather and season differ
 * so much. In a dark winter that may never be reached; the sun is then simply left out, as it is for a room without a direction.
 */
const MIN_SUNNY_WINDOWS = 120;
const MIN_SUN_DAYS = 14;
const MAX_S = 8;

/** Solves the 3×3 system a·x = b (Gaussian elimination); null if it is singular. */
function solve3(a: number[][], b: number[]): number[] | null {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = c + 1; r < 3; r++) {
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let v = m[r][3];
    for (let k = r + 1; k < 3; k++) v -= m[r][k] * x[k];
    x[r] = v / m[r][r];
  }
  return x;
}

/** Is the room heating in this sample? true/false, or null if it cannot be told. */
function heatingOf(row: Row): number | null {
  const code = row[4];
  if (code === 1) return 1;
  if (code === 0) return 0;
  if (code === 3) {
    const t = row[1] / 10;
    const wanted = row[2] / 2;
    if (wanted - t >= 0.3) return 1; // clearly below the wanted temperature: the thermostat heats
    if (t - wanted >= 0.1) return 0; // above it: it does not
  }
  return null;
}

/**
 * Weighted, regularised least squares on 30-minute windows:
 *   ΔT/Δt = H · (share of the window the room was heating) − k · (T − Tout) + S · (sunlight on the windows, kW/m²)
 * T is the actual indoor temperature, Tout the outdoor temperature and the wanted temperature decides whether the room is
 * heating when no heating signal exists. Recent data weighs more; the preset acts as a prior until there is enough data.
 */
export function fitModel(rows: Row[], prior: RoomModel, nowMin: number): Fit {
  let s_uu = 0, s_ux = 0, s_xx = 0, s_uy = 0, s_xy = 0;
  let s_uz = 0, s_xz = 0, s_zz = 0, s_zy = 0;
  let idle = 0;
  let heat = 0;
  let sunny = 0;
  const idleDays = new Set<number>();
  const heatDays = new Set<number>();
  const sunDays = new Set<number>();
  const n = rows.length;
  // consecutive windows do not overlap: an overlapping window would count the same samples again and make the fit look surer
  // than it is (and "enough data" come too early); a stretch that cannot be used is stepped over one sample at a time
  for (let i = 0; i < n - 1; ) {
    const r0 = rows[i];
    let j = i + 1;
    while (j < n && rows[j][0] - r0[0] < WINDOW_MIN) j++;
    if (j >= n || rows[j][0] - r0[0] > MAX_WINDOW_MIN) {
      i++;
      continue;
    }
    let ok = true;
    let uSum = 0;
    let xSum = 0;
    let zSum = 0;
    let cnt = 0;
    for (let q = i; q < j; q++) {
      const u = heatingOf(rows[q]);
      const out = rows[q][3];
      if (u === null || out === null || rows[q + 1][0] - rows[q][0] > 12) {
        ok = false;
        break;
      }
      uSum += u;
      xSum += -(rows[q][1] / 10 - out / 10);
      zSum += (rows[q][5] ?? 0) / 1000;
      cnt++;
    }
    if (!ok || cnt === 0) {
      i++;
      continue;
    }
    i = j;
    const dtH = (rows[j][0] - r0[0]) / 60;
    const y = (rows[j][1] - r0[1]) / 10 / dtH;
    const u = uSum / cnt;
    const x = xSum / cnt;
    const z = zSum / cnt;
    const w = Math.pow(0.5, Math.max(0, nowMin - r0[0]) / HALF_LIFE_MIN);
    s_uu += w * u * u;
    s_ux += w * u * x;
    s_xx += w * x * x;
    s_uy += w * u * y;
    s_xy += w * x * y;
    s_uz += w * u * z;
    s_xz += w * x * z;
    s_zz += w * z * z;
    s_zy += w * z * y;
    const day = Math.floor(r0[0] / 1440);
    if (z > 0.1) {
      sunny++;
      sunDays.add(day);
    }
    if (u <= 0.2) {
      idle++;
      idleDays.add(day);
    }
    if (u >= 0.8) {
      heat++;
      heatDays.add(day);
    }
  }
  // ridge towards the prior: H is of order 0.5 with u ≈ 0.5, k·x² of order 400 with x ≈ 20 °C
  const lamH = PRIOR_WEIGHT * 0.5;
  const lamK = PRIOR_WEIGHT * 400;
  const lamS = PRIOR_WEIGHT * 0.05; // the sun term is 0 until the data says otherwise
  let H = prior.H;
  let k = prior.k;
  let S = 0;
  const sol = solve3(
    [
      [s_uu + lamH, s_ux, s_uz],
      [s_ux, s_xx + lamK, s_xz],
      [s_uz, s_xz, s_zz + lamS],
    ],
    [s_uy + lamH * prior.H, s_xy + lamK * prior.k, s_zy],
  );
  if (sol) {
    H = sol[0];
    k = sol[1];
    S = sol[2];
  }
  S = sunny >= MIN_SUNNY_WINDOWS && sunDays.size >= MIN_SUN_DAYS ? Math.min(MAX_S, Math.max(0, S)) : 0;
  k = Math.min(0.5, Math.max(0.002, k));
  H = Math.min(6, Math.max(0.05, H));
  if (H <= 20 * k * 1.05) H = Math.max(H, 20 * k * 1.05 + 0.02); // a room that could never warm up is not believable
  const model = { k, H };
  return {
    k,
    H,
    coastHours: Math.min(72, Math.max(0.5, coastHoursFromK(k))),
    heatUpHours: heatUpHoursFrom(model),
    S,
    sunSamples: sunny,
    idleSamples: idle,
    heatSamples: heat,
    spanDays: n > 1 ? (rows[n - 1][0] - rows[0][0]) / 1440 : 0,
    idleDays: idleDays.size,
    heatDays: heatDays.size,
    sunDays: sunDays.size,
    usable: n > 1 && (rows[n - 1][0] - rows[0][0]) / 1440 >= MIN_SPAN_DAYS && idle >= MIN_PER_KIND && heat >= MIN_PER_KIND && idleDays.size >= MIN_DAYS_PER_KIND && heatDays.size >= MIN_DAYS_PER_KIND,
  };
}
