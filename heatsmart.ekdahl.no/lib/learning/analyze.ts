import { coastHoursFromK, heatUpHoursFrom, RoomModel } from './model';
import { Row, Samples } from './samples';

/** Thermal learning from logged samples (see Row in samples.ts). */
export type { Row } from './samples';

/** Sunlight on a room's windows at a time (kW/m², by minutes since epoch) to use instead of the one stored with the sample; null keeps that one. */
export type SunAt = (minute: number) => number | null;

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
  /**
   * how well the model fitted without the last week tells that week's warming (°C/h, root mean square), and how well the preset
   * does; null when there was too little data to check
   */
  fitError: number | null;
  presetError: number | null;
  /** the fit ran into the limits of a believable room (a sensor that does not see the heating, or noise) */
  atLimit: boolean;
  /**
   * the room's full heating power (W) as its meter showed it: the share of it in each sample is how much the room heated.
   * null when the room has no meter, or too few samples with power to tell
   */
  fullPowerW: number | null;
  /** there is enough data (a month, both kinds, enough days); `usable` also needs the check */
  enough: boolean;
  /** enough of both kinds of data, and a check on the last week that it beats the preset, for the result to replace the preset */
  usable: boolean;
}

const WINDOW_MIN = 30;
/** A half-hour with a gap longer than this between two samples (one 10-minute sample late, not one missing) is not used. */
const MAX_SAMPLE_GAP_MIN = 22;
const MAX_WINDOW_MIN = 40;
// the fit looks at a sliding month; newer data counts more (half-life two weeks: the oldest day still counts about a fifth of the newest)
const HALF_LIFE_MIN = 14 * 24 * 60;
// The windows do not overlap, so the prior weighs a third of what it did when they did. "Enough data" is both a number of windows
// and a spread over time: a few hours of heating and of idling can lie on one single day, and one day (its weather, who was home)
// says too little about how the room behaves. The preset stays in use until the room has shown both kinds of behaviour on several days.
const PRIOR_WEIGHT = 10;
/**
 * The model is only trusted after a month of data: the samples have to span 28 days (the sliding window holds 30), with 96
 * separate half-hours (48 hours) of heating (heat on at least half of the half-hour) and of idling, on at least 10 different
 * days each. A week of a room's behaviour is one week's weather and one week's habits.
 */
export const MIN_SPAN_DAYS = 28;
/**
 * The model is fitted on the last 30 days (a sliding month), also when more days of samples are kept: the extra days are for
 * looking back at what a room did (a stuck valve), not for the model, which follows the season.
 */
export const FIT_DAYS = 30;
const MIN_PER_KIND = 96;
const MIN_DAYS_PER_KIND = 10;
/**
 * The sun term is more demanding: 120 sunny half-hours (60 hours) on at least 14 different days, because weather and season differ
 * so much. In a dark winter that may never be reached; the sun is then simply left out, as it is for a room without a direction.
 */
const MIN_SUNNY_WINDOWS = 120;
const MIN_SUN_DAYS = 14;
const MAX_S = 8;
/** A half-hour counts as heating when the heat is on at least half of it. */
const HEAT_SHARE = 0.5;
/** The limits of a believable room. */
const K_MIN = 0.002;
const K_MAX = 0.5;
const H_MIN = 0.05;
const H_MAX = 6;
/** The last week is kept back to check the fit; it needs 2 days of usable half-hours to say anything. */
const HOLDOUT_DAYS = 7;
const MIN_HOLDOUT_WINDOWS = 96;
/** The learned model may be at most 10 % worse than the preset on that week (the preset can be right by chance). */
const HOLDOUT_TOLERANCE = 1.1;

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

/**
 * A room's full heating power from its meter. A heat pump that turns itself down as the room nears its temperature draws a
 * fraction of it, and that fraction is how much it heated (not "on"). Most of the time it runs below full power, so the full
 * power is what it reaches on a day it has to work (warming up in the morning): the upper quartile of the highest 10-minute
 * average of each day. One odd reading (a start-up burst) is one day's highest and does not move it.
 */
const POWER_MIN_W = 50;
const POWER_MIN_SAMPLES = 36; // six hours of heating
const POWER_MIN_DAYS = 3;
const POWER_FULL_QUANTILE = 0.75;
export function fullPowerOf(rows: Samples, from = 0): number | null {
  const dayMax = new Map<number, number>();
  let n = 0;
  for (let i = from; i < rows.length; i++) {
    const p = rows.power(i);
    if (p === null || p < POWER_MIN_W || rows.code(i) === 2) continue;
    n++;
    const day = Math.floor(rows.minute(i) / 1440);
    if (p > (dayMax.get(day) ?? 0)) dayMax.set(day, p);
  }
  if (n < POWER_MIN_SAMPLES || dayMax.size < POWER_MIN_DAYS) return null;
  const maxes = [...dayMax.values()].sort((a, b) => a - b);
  const full = maxes[Math.min(maxes.length - 1, Math.floor(maxes.length * POWER_FULL_QUANTILE))];
  return full >= 2 * POWER_MIN_W ? full : null;
}

/** Is the room heating in this sample? 0–1 (a share of full power when the room has a meter), or null if it cannot be told. */
function heatingOf(rows: Samples, i: number, fullW: number | null = null): number | null {
  const code = rows.code(i);
  if (code === 2) return null;
  const p = fullW === null ? null : rows.power(i);
  if (p !== null && fullW !== null) return p < 0.05 * fullW ? 0 : Math.min(1, p / fullW);
  if (code === 1) return 1;
  if (code === 0) return 0;
  if (code === 3) {
    const t = rows.temp10(i) / 10;
    const wanted = rows.wanted2(i) / 2;
    if (wanted - t >= 0.3) return 1; // clearly below the wanted temperature: the thermostat heats
    if (t - wanted >= 0.1) return 0; // above it: it does not
  }
  return null;
}

/** One 30-minute window: the share of it with heat on, −(T − Tout), sunlight (kW/m²), the warming (°C/h), its weight and day. */
interface Win {
  u: number;
  x: number;
  z: number;
  y: number;
  w: number;
  t: number;
  day: number;
}

/** The windows of a series of samples; consecutive windows do not overlap. */
function windowsOf(rows: Samples, nowMin: number, sunAt?: SunAt, from = 0, fullW: number | null = null): Win[] {
  const out: Win[] = [];
  const n = rows.length;
  const sunOf = (q: number): number => {
    const v = sunAt?.(rows.minute(q));
    return v != null ? v : (rows.sun(q) ?? 0) / 1000;
  };
  // consecutive windows do not overlap: an overlapping window would count the same samples again and make the fit look surer
  // than it is (and "enough data" come too early); a stretch that cannot be used is stepped over one sample at a time
  for (let i = from; i < n - 1; ) {
    const t0 = rows.minute(i);
    const temp0 = rows.temp10(i);
    let j = i + 1;
    while (j < n && rows.minute(j) - t0 < WINDOW_MIN) j++;
    if (j >= n || rows.minute(j) - t0 > MAX_WINDOW_MIN) {
      i++;
      continue;
    }
    let ok = true;
    let uSum = 0;
    let xSum = 0;
    let zSum = 0;
    let cnt = 0;
    for (let q = i; q < j; q++) {
      const u = heatingOf(rows, q, fullW);
      const out = rows.outdoor10(q);
      if (u === null || out === null || rows.minute(q + 1) - rows.minute(q) > MAX_SAMPLE_GAP_MIN) {
        ok = false;
        break;
      }
      uSum += u;
      xSum += -(rows.temp10(q) / 10 - out / 10);
      zSum += sunOf(q);
      cnt++;
    }
    if (!ok || cnt === 0) {
      i++;
      continue;
    }
    i = j;
    const dtH = (rows.minute(j) - t0) / 60;
    out.push({
      u: uSum / cnt,
      x: xSum / cnt,
      z: zSum / cnt,
      y: (rows.temp10(j) - temp0) / 10 / dtH,
      w: Math.pow(0.5, Math.max(0, nowMin - t0) / HALF_LIFE_MIN),
      t: t0,
      day: Math.floor(t0 / 1440),
    });
  }
  return out;
}

/** The regularised least squares on a set of windows, with the limits a believable room keeps to; S is not yet gated. */
function solveWindows(wins: Win[], prior: RoomModel): { H: number; k: number; S: number; atLimit: boolean } {
  let s_uu = 0, s_ux = 0, s_xx = 0, s_uy = 0, s_xy = 0;
  let s_uz = 0, s_xz = 0, s_zz = 0, s_zy = 0;
  for (const { u, x, z, y, w } of wins) {
    s_uu += w * u * u;
    s_ux += w * u * x;
    s_xx += w * x * x;
    s_uy += w * u * y;
    s_xy += w * x * y;
    s_uz += w * u * z;
    s_xz += w * x * z;
    s_zz += w * z * z;
    s_zy += w * z * y;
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
  // a fit that runs into the limits is not a room but noise or a sensor that does not see the heating
  const atLimit = !sol || k <= K_MIN || k >= K_MAX || H <= H_MIN || H >= H_MAX;
  k = Math.min(K_MAX, Math.max(K_MIN, k));
  H = Math.min(H_MAX, Math.max(H_MIN, H));
  if (H <= 20 * k * 1.05) H = Math.max(H, 20 * k * 1.05 + 0.02); // a room that could never warm up is not believable
  return { H, k, S: Math.min(MAX_S, Math.max(0, S)), atLimit };
}

/** Root mean square error (°C/h) of a model's warming over windows. */
function rmsError(wins: Win[], m: { H: number; k: number; S: number }): number {
  let e = 0;
  for (const v of wins) e += (v.y - (m.H * v.u + m.k * v.x + m.S * v.z)) ** 2;
  return Math.sqrt(e / wins.length);
}

/**
 * Weighted, regularised least squares on 30-minute windows:
 *   ΔT/Δt = H · (share of the window the room was heating) − k · (T − Tout) + S · (sunlight on the windows, kW/m²)
 * T is the actual indoor temperature, Tout the outdoor temperature. With a meter the share is the power over the room's full
 * power; otherwise the thermostat says on or off, and without that the wanted temperature decides whether the room is heating. Recent data weighs more; the preset acts as a prior until there is enough data.
 *
 * Before the result replaces the preset it is checked on data it has not seen: the model is fitted again without the last
 * week, and that fit has to tell the last week's warming and cooling at least about as well as the preset does.
 */
export function fitModel(samples: Row[] | Samples, prior: RoomModel, nowMin: number, sunAt?: SunAt): Fit {
  const rows = samples instanceof Samples ? samples : Samples.from(samples);
  const from = rows.countBefore(nowMin - FIT_DAYS * 1440);
  const fullW = fullPowerOf(rows, from);
  const wins = windowsOf(rows, nowMin, sunAt, from, fullW);
  const idleDays = new Set<number>();
  const heatDays = new Set<number>();
  const sunDays = new Set<number>();
  let idle = 0;
  let heat = 0;
  let sunny = 0;
  for (const v of wins) {
    if (v.z > 0.1) {
      sunny++;
      sunDays.add(v.day);
    }
    if (v.u <= 0.2) {
      idle++;
      idleDays.add(v.day);
    }
    // a quick room (a panel heater) reaches its target in minutes and then switches on and off, so a half-hour with the heat
    // on most of the time is heating; asking for 80 % left such rooms on the preset for good
    if (v.u >= HEAT_SHARE) {
      heat++;
      heatDays.add(v.day);
    }
  }
  const sunOk = sunny >= MIN_SUNNY_WINDOWS && sunDays.size >= MIN_SUN_DAYS;
  const all = solveWindows(wins, prior);
  const S = sunOk ? all.S : 0;
  const { H, k } = all;
  const n = rows.length;
  const spanDays = n - from > 1 ? (rows.minute(n - 1) - rows.minute(from)) / 1440 : 0;
  const enough = n - from > 1 && spanDays >= MIN_SPAN_DAYS && idle >= MIN_PER_KIND && heat >= MIN_PER_KIND && idleDays.size >= MIN_DAYS_PER_KIND && heatDays.size >= MIN_DAYS_PER_KIND;

  // the check on the last week
  let fitError: number | null = null;
  let presetError: number | null = null;
  let checked = true;
  if (enough) {
    const cut = rows.minute(n - 1) - HOLDOUT_DAYS * 1440;
    const train = wins.filter((v) => v.t < cut);
    const test = wins.filter((v) => v.t >= cut);
    if (test.length >= MIN_HOLDOUT_WINDOWS && train.length >= MIN_PER_KIND) {
      const early = solveWindows(train, prior);
      fitError = rmsError(test, { H: early.H, k: early.k, S: sunOk ? early.S : 0 });
      presetError = rmsError(test, { H: prior.H, k: prior.k, S: 0 });
      checked = fitError <= presetError * HOLDOUT_TOLERANCE;
    }
  }
  return {
    k,
    H,
    coastHours: Math.min(72, Math.max(0.5, coastHoursFromK(k))),
    heatUpHours: heatUpHoursFrom({ k, H }),
    S,
    sunSamples: sunny,
    idleSamples: idle,
    heatSamples: heat,
    spanDays,
    idleDays: idleDays.size,
    heatDays: heatDays.size,
    sunDays: sunDays.size,
    fitError: fitError === null ? null : Math.round(fitError * 1000) / 1000,
    presetError: presetError === null ? null : Math.round(presetError * 1000) / 1000,
    atLimit: all.atLimit,
    fullPowerW: fullW,
    enough,
    usable: enough && checked && !all.atLimit,
  };
}
