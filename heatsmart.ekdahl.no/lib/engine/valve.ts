import { HeatingType } from '../types';
import { thermalSeed } from './thermal';
import { kFromCoastHours } from '../learning/model';

/**
 * A valve that sticks in a water-heated room (floor heating or radiators): the thermostat has switched the heat off, but the
 * valve lets water through, so the room stays too warm and does not let the heat go (stuck open); or the thermostat asks for
 * heat and the room does not warm (stuck closed). Electric heating and heat pumps have no such valve.
 *
 * The check works on the room's 10-minute samples. When the thermostat has said "off" long enough for the floor to have given
 * off what it held (3 hours for a floor in concrete, 1.5 for a light floor, 1 for radiators), the room has to cool the way a
 * room of its kind does with the heat off: −k·(room − outdoor), plus what the sun gives. What it warms more than that, over
 * the last 3 hours, is heat that comes from somewhere: as a share of what the room gets at full heat (H) that is how open the
 * valve is. Half open or more, while the room is a degree or more above what it should be, is a stuck valve.
 *
 * k is the heating type's own (how fast such a room loses heat), not the learned one: a valve that has been stuck for weeks
 * makes the learned k too small (the room "never cools"), and that would hide the very thing this looks for.
 */

/** One sample (every 10 minutes), as LearningService.recent gives it. */
export interface ValveSample {
  t: number;
  temp: number;
  target: number;
  outdoor: number | null;
  /** the thermostat's heating signal; null when not known or the sample was left out (an open window) */
  heating: boolean | null;
  /** sunlight on the room's windows, W/m² */
  sun: number | null;
}

export type ValveKind = 'open' | 'closed';

export interface ValveFinding {
  kind: ValveKind;
  /** °C above (open) or below (closed) the wanted temperature now */
  gapC: number;
  /** hours the heat has been off (open) or on (closed) */
  hours: number;
  /** how the room has changed over the last 3 hours, °C/h */
  slope: number;
  /** what a room of its kind would do, °C/h */
  expected: number;
  /** the heat the room gets beyond what the thermostat asks, as a share of full heat (open), or what it gets (closed) */
  share: number;
}

/** Hours after the heat is switched off before the room must cool: the floor gives off what it holds first. */
export function valveSettleHours(type: HeatingType): number | null {
  if (type === 'hydronic') return 3;
  if (type === 'hydronicLight') return 1.5;
  if (type === 'radiator') return 1;
  return null; // no valve: electric heating, heat pumps, a fireplace
}

/** The window the warming is measured over. */
export const VALVE_WINDOW_H = 3;
/** Stuck open: at least this far above the wanted temperature now, and half of it the whole window. */
export const VALVE_OPEN_OVER_C = 1;
/** Stuck closed: at least this far below the wanted temperature now. */
export const VALVE_CLOSED_UNDER_C = 0.5;
/** Stuck open: the heat the room gets with the heat off, as a share of full heat. */
export const VALVE_OPEN_SHARE = 0.5;
/** Stuck closed: the room gets less than this share of full heat with the heat on. */
export const VALVE_CLOSED_SHARE = 0.1;
/** The sun is not let in: above this (W/m² on the windows, on average) the room may warm from the sun. */
const VALVE_MAX_SUN = 100;
/** A sensor that jumps this much from one sample to the next is not trusted for the window. */
const MAX_JUMP_C = 1;

/**
 * Looks at the room's last samples and says whether its valve looks stuck now; null when it does not, or when the data cannot
 * tell (no heating signal, a gap, a sensor that jumps, sun, the wanted temperature changed, no outdoor temperature).
 * `H` is the room's warming at full heat from its model (learned or the heating type's starting values).
 */
export function checkValve(type: HeatingType, H: number, S: number, samples: ValveSample[], now: number): ValveFinding | null {
  const settle = valveSettleHours(type);
  if (settle === null || H <= 0) return null;
  const k = kFromCoastHours(thermalSeed(type).coastHours);
  const spanMs = (settle + VALVE_WINDOW_H) * 3600000;
  const from = now - spanMs;
  const all = samples.filter((s) => s.t >= from - 10 * 60000 && s.t <= now);
  if (!all.length || all[0].t > from + 15 * 60000 || now - all[all.length - 1].t > 20 * 60000) return null;
  // whole and believable: no gap over 25 minutes (one sample missing), no jump, a room temperature that is a room temperature
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    if (s.temp < 5 || s.temp > 35) return null;
    if (i > 0 && (s.t - all[i - 1].t > 25 * 60000 || Math.abs(s.temp - all[i - 1].temp) > MAX_JUMP_C)) return null;
  }
  const heat = all[all.length - 1].heating;
  if (heat === null || all.some((s) => s.heating !== heat)) return null; // the heat has to have been off (or on) all along
  const win = all.filter((s) => s.t >= now - VALVE_WINDOW_H * 3600000);
  if (win.length < 9) return null; // half of the 18 samples of 3 hours
  const targets = win.map((s) => s.target);
  if (Math.max(...targets) - Math.min(...targets) > 0.5) return null;
  if (win.some((s) => s.outdoor === null)) return null;
  const sun = win.reduce((a, s) => a + (s.sun ?? 0), 0) / win.length;
  if (sun > VALVE_MAX_SUN) return null;

  // the warming over the window (least squares, so one odd sample does not decide it)
  const t0 = win[0].t;
  const xs = win.map((s) => (s.t - t0) / 3600000);
  const ys = win.map((s) => s.temp);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  const tout = win.reduce((a, s) => a + (s.outdoor as number), 0) / win.length;
  const expected = -k * (my - tout) + (S * sun) / 1000;
  const share = (slope - expected) / H;
  const last = win[win.length - 1];
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const hours = r2((now - all[0].t) / 3600000);

  if (!heat) {
    const gap = last.temp - last.target;
    if (gap < VALVE_OPEN_OVER_C || win.some((s) => s.temp - s.target < VALVE_OPEN_OVER_C / 2)) return null;
    if (share < VALVE_OPEN_SHARE) return null;
    return { kind: 'open', gapC: r2(gap), hours, slope: r2(slope), expected: r2(expected), share: r2(share) };
  }
  const gap = last.target - last.temp;
  if (gap < VALVE_CLOSED_UNDER_C || win.some((s) => s.target - s.temp < VALVE_CLOSED_UNDER_C / 2)) return null;
  if (share >= VALVE_CLOSED_SHARE) return null;
  return { kind: 'closed', gapC: r2(gap), hours, slope: r2(slope), expected: r2(expected), share: r2(Math.max(0, share)) };
}

/** A finding has to hold this long before it is told (rounds a few minutes apart), and be gone this long before it is let go. */
export const VALVE_CONFIRM_MS = 60 * 60000;
export const VALVE_CLEAR_MS = 2 * 3600000;

/** What is remembered per room between rounds. */
export interface ValveState {
  kind: ValveKind | null;
  /** when the current finding was first seen */
  since: number | null;
  /** when it was last seen */
  lastSeen: number | null;
  /** the finding is told (warning, notification, flow) */
  alerted: boolean;
  last: ValveFinding | null;
}

export function newValveState(): ValveState {
  return { kind: null, since: null, lastSeen: null, alerted: false, last: null };
}

/**
 * Steps a room's valve state with this round's finding. Returns 'started' the round the finding is told, 'ended' the round it
 * is let go, otherwise null.
 */
export function stepValve(st: ValveState, finding: ValveFinding | null, now: number): 'started' | 'ended' | null {
  if (finding) {
    if (st.kind !== finding.kind) {
      const wasAlerted = st.alerted;
      Object.assign(st, { kind: finding.kind, since: now, lastSeen: now, alerted: false, last: finding });
      if (wasAlerted) return 'ended';
    }
    st.lastSeen = now;
    st.last = finding;
    if (!st.alerted && now - (st.since as number) >= VALVE_CONFIRM_MS) {
      st.alerted = true;
      return 'started';
    }
    return null;
  }
  if (st.kind !== null && now - (st.lastSeen as number) >= (st.alerted ? VALVE_CLEAR_MS : 15 * 60000)) {
    const wasAlerted = st.alerted;
    Object.assign(st, newValveState());
    return wasAlerted ? 'ended' : null;
  }
  return null;
}
