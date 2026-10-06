export interface FinishedHour {
  /** hour index = floor(ms / 3600000) */
  hour: number;
  meanKw: number;
  coveredMs: number;
}

export interface AccumulatorState {
  hour: number;
  energyKwh: number;
  coveredMs: number;
  lastPowerKw: number | null;
  lastAt: number;
}

const HOUR_MS = 3600000;
/** A power reading is held for at most this long when no new reading arrives. */
const MAX_HOLD_MS = 10 * 60000;

/**
 * Integrates power over clock hours (the capacity tariff is based on the hourly mean).
 * Whole-hour UTC offsets mean UTC hour boundaries equal local ones.
 */
export class HourAccumulator {
  private s: AccumulatorState;

  constructor(state?: AccumulatorState | null) {
    this.s = state && Number.isFinite(state.hour) ? { ...state } : { hour: -1, energyKwh: 0, coveredMs: 0, lastPowerKw: null, lastAt: 0 };
  }

  state(): AccumulatorState {
    return { ...this.s };
  }

  /** Advances time to `now` with the last known power, then records a new reading (if given). */
  push(now: number, powerW: number | null): FinishedHour[] {
    const finished = this.advance(now);
    if (powerW !== null && Number.isFinite(powerW)) this.s.lastPowerKw = Math.max(0, powerW) / 1000;
    return finished;
  }

  /** Integrates up to `now`, returning any hours that ended on the way. */
  advance(now: number): FinishedHour[] {
    const finished: FinishedHour[] = [];
    const s = this.s;
    if (s.hour < 0) {
      s.hour = Math.floor(now / HOUR_MS);
      s.lastAt = now;
      return finished;
    }
    if (now < s.lastAt) {
      s.lastAt = now;
      return finished;
    }
    let from = s.lastAt;
    // limit how long an old reading is assumed to continue
    const holdUntil = from + MAX_HOLD_MS;
    while (from < now) {
      const hourEnd = (s.hour + 1) * HOUR_MS;
      const to = Math.min(now, hourEnd);
      if (s.lastPowerKw !== null && from < holdUntil) {
        const covered = Math.min(to, holdUntil) - from;
        if (covered > 0) {
          s.energyKwh += (s.lastPowerKw * covered) / HOUR_MS;
          s.coveredMs += covered;
        }
      }
      from = to;
      if (to >= hourEnd) {
        if (s.coveredMs > 0) finished.push({ hour: s.hour, meanKw: (s.energyKwh * HOUR_MS) / s.coveredMs, coveredMs: s.coveredMs });
        s.hour += 1;
        s.energyKwh = 0;
        s.coveredMs = 0;
      }
    }
    s.lastAt = now;
    return finished;
  }

  currentKw(): number | null {
    return this.s.lastPowerKw;
  }

  hourStartMs(): number {
    return this.s.hour * HOUR_MS;
  }

  /** kWh consumed so far in the current hour. */
  energySoFarKwh(): number {
    return this.s.energyKwh;
  }

  /** Expected mean kW for the whole current hour if the current power continues. */
  projectedMeanKw(now: number): number | null {
    if (this.s.lastPowerKw === null || this.s.hour < 0) return null;
    const remaining = Math.max(0, (this.s.hour + 1) * HOUR_MS - now) / HOUR_MS;
    const missing = Math.max(0, (now - this.s.hour * HOUR_MS - this.s.coveredMs) / HOUR_MS); // time without data, assume current power
    return this.s.energyKwh + this.s.lastPowerKw * (remaining + missing);
  }

  remainingHours(now: number): number {
    return Math.max(0, (this.s.hour + 1) * HOUR_MS - now) / HOUR_MS;
  }
}
