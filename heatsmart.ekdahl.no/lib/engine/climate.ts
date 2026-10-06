import { CurvePoint } from '../types';

/** Piecewise-linear lookup; clamps outside the first/last point. */
export function curveOffset(curve: CurvePoint[], t: number): number {
  if (!curve.length) return 0;
  const pts = [...curve].sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].offset;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].offset;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].t) {
      const a = pts[i - 1];
      const b = pts[i];
      const f = (t - a.t) / (b.t - a.t || 1);
      return a.offset + f * (b.offset - a.offset);
    }
  }
  return 0;
}

/** Slow seasonal shift from the 7-day outdoor mean: 0 at <= 8 °C, -1.5 at >= 16 °C. */
export function seasonOffset(avg7: number | null): number {
  if (avg7 === null) return 0;
  if (avg7 <= 8) return 0;
  if (avg7 >= 16) return -1.5;
  return -1.5 * ((avg7 - 8) / 8);
}

/** Morning relaxation on warm forecast days: 0 below 12 °C, -1 at >= 18 °C; only before 14:00. */
export function warmDayRelax(forecastMax: number | null, localHour: number): number {
  if (forecastMax === null || localHour >= 14) return 0;
  const f = Math.min(1, Math.max(0, (forecastMax - 12) / 6));
  return f === 0 ? 0 : -f;
}
