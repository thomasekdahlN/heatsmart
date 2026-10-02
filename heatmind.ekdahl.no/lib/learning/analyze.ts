import { coastHoursFromK, heatUpHoursFrom, RoomModel } from './model';

/**
 * Thermal learning from logged samples.
 * Row = [minutes since epoch, room temp ×10, wanted temp ×2, outdoor ×10 or null, heat code]
 * heat code: 0 not heating, 1 heating, 2 excluded (window open etc.), 3 no heating signal (inferred from wanted temperature)
 */
export type Row = [number, number, number, number | null, number];

export interface Fit {
  k: number;
  H: number;
  coastHours: number;
  heatUpHours: number | null;
  /** 30-minute windows without / with heating that the fit is based on */
  idleSamples: number;
  heatSamples: number;
  /** enough of both kinds of data for the result to replace the preset */
  usable: boolean;
}

const WINDOW_MIN = 30;
const MAX_WINDOW_MIN = 40;
const HALF_LIFE_MIN = 7 * 24 * 60; // newer data counts more, so the model follows the seasons
const PRIOR_WEIGHT = 30;
const MIN_PER_KIND = 40;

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
 *   ΔT/Δt = H · (share of the window the room was heating) − k · (T − Tout)
 * T is the actual indoor temperature, Tout the outdoor temperature and the wanted temperature decides whether the room is
 * heating when no heating signal exists. Recent data weighs more; the preset acts as a prior until there is enough data.
 */
export function fitModel(rows: Row[], prior: RoomModel, nowMin: number): Fit {
  let s_uu = 0, s_ux = 0, s_xx = 0, s_uy = 0, s_xy = 0;
  let idle = 0;
  let heat = 0;
  const n = rows.length;
  for (let i = 0; i < n - 1; i += 2) {
    const r0 = rows[i];
    let j = i + 1;
    while (j < n && rows[j][0] - r0[0] < WINDOW_MIN) j++;
    if (j >= n || rows[j][0] - r0[0] > MAX_WINDOW_MIN) continue;
    let ok = true;
    let uSum = 0;
    let xSum = 0;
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
      cnt++;
    }
    if (!ok || cnt === 0) continue;
    const dtH = (rows[j][0] - r0[0]) / 60;
    const y = (rows[j][1] - r0[1]) / 10 / dtH;
    const u = uSum / cnt;
    const x = xSum / cnt;
    const w = Math.pow(0.5, Math.max(0, nowMin - r0[0]) / HALF_LIFE_MIN);
    s_uu += w * u * u;
    s_ux += w * u * x;
    s_xx += w * x * x;
    s_uy += w * u * y;
    s_xy += w * x * y;
    if (u <= 0.2) idle++;
    if (u >= 0.8) heat++;
  }
  // ridge towards the prior: H is of order 0.5 with u ≈ 0.5, k·x² of order 400 with x ≈ 20 °C
  const lamH = PRIOR_WEIGHT * 0.5;
  const lamK = PRIOR_WEIGHT * 400;
  const a00 = s_uu + lamH;
  const a01 = s_ux;
  const a11 = s_xx + lamK;
  const b0 = s_uy + lamH * prior.H;
  const b1 = s_xy + lamK * prior.k;
  const det = a00 * a11 - a01 * a01;
  let H = prior.H;
  let k = prior.k;
  if (Math.abs(det) > 1e-9) {
    H = (b0 * a11 - b1 * a01) / det;
    k = (a00 * b1 - a01 * b0) / det;
  }
  k = Math.min(0.5, Math.max(0.002, k));
  H = Math.min(6, Math.max(0.05, H));
  if (H <= 20 * k * 1.05) H = Math.max(H, 20 * k * 1.05 + 0.02); // a room that could never warm up is not believable
  const model = { k, H };
  return {
    k,
    H,
    coastHours: Math.min(72, Math.max(0.5, coastHoursFromK(k))),
    heatUpHours: heatUpHoursFrom(model),
    idleSamples: idle,
    heatSamples: heat,
    usable: idle >= MIN_PER_KIND && heat >= MIN_PER_KIND,
  };
}
