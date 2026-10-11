export interface DropOptions {
  outdoor: number | null;
  /** when HeatSmart last lowered this room's target (a falling room after that is expected) */
  targetLoweredAt: number | null;
  /** when HeatSmart last raised this room's target: heating that just started can make a thermostat's reading jump */
  targetRaisedAt?: number | null;
  /**
   * How fast the room cools by itself right now (°C per hour): the room model's loss rate times the difference to
   * the outdoor temperature. A drop has to be much faster than this to count as an open window.
   */
  coolPerHour?: number;
}

export interface DropResult {
  active: boolean;
  since: number | null;
  /** how far the temperature fell (°C) and over how many minutes, while a window is assumed open */
  dropC: number | null;
  minutes: number | null;
}

interface Sample {
  t: number;
  v: number;
}

const MIN = 60000;
/** Look back this far for the temperature before the drop. */
const WINDOW_MS = 10 * MIN;
/** At least two degrees down within the window, and the last three readings must all be that far down. */
const MIN_DROP_C = 2;
/** Fall rate (°C per hour) that is never normal cooling, however cold it is outside. */
const MIN_RATE_PER_HOUR = 6;
/** The fall has to be this many times faster than the room cools by itself. */
const RATE_FACTOR = 6;
/** A room cannot lose this much in the look-back window, not even with a window wide open: it is a faulty reading. */
const MAX_PLAUSIBLE_DROP_C = 5;
const MIN_OUTDOOR_GAP = 8;
const SETTLE_MS = 45 * MIN;
/** After the target was raised the thermostat's reading can jump when the heat comes on: nothing is concluded for this long. */
const SETTLE_RAISED_MS = 30 * MIN;
const MAX_ACTIVE_MS = 30 * MIN;
const COOLDOWN_MS = 30 * MIN;
/** The window counts as closed when the temperature is back this far up from the lowest point. */
const RECOVER_C = 0.5;

function median3(xs: number[]): number {
  const last = xs.slice(-3).sort((a, b) => a - b);
  return last[Math.floor(last.length / 2)];
}

/**
 * Fallback open-window detection for rooms without a contact sensor: a temperature fall that is much faster than
 * the room's own cooling (from the room model), while it is much colder outside. It reports how big the fall was.
 * Clears when the temperature recovers or after 30 minutes.
 */
export class DropDetector {
  private samples: Sample[] = [];
  private activeSince: number | null = null;
  private minSince = Infinity;
  private refAtStart = 0;
  private dropMinutes = 0;
  private cooldownUntil = 0;

  push(now: number, temp: number): void {
    // one reading per minute is plenty (the page may tick more often)
    const last = this.samples[this.samples.length - 1];
    if (last && now - last.t < 20000) this.samples[this.samples.length - 1] = { t: now, v: temp };
    else this.samples.push({ t: now, v: temp });
    this.samples = this.samples.filter((s) => now - s.t <= WINDOW_MS + MIN);
  }

  reset(): void {
    this.activeSince = null;
    this.minSince = Infinity;
    this.samples = [];
  }

  private state(): DropResult {
    const active = this.activeSince !== null;
    return {
      active,
      since: this.activeSince,
      dropC: active ? Math.round((this.refAtStart - this.minSince) * 10) / 10 : null,
      minutes: active ? this.dropMinutes : null,
    };
  }

  update(now: number, opt: DropOptions): DropResult {
    if (this.samples.length < 2) return this.state();
    const recent = this.samples.filter((s) => now - s.t <= WINDOW_MS);
    const cur = median3(recent.map((s) => s.v));

    if (this.activeSince !== null) {
      this.minSince = Math.min(this.minSince, cur);
      const recovered = cur >= this.minSince + RECOVER_C;
      if (recovered || now - this.activeSince >= MAX_ACTIVE_MS) {
        this.activeSince = null;
        this.minSince = Infinity;
        this.cooldownUntil = now + COOLDOWN_MS;
        this.samples = this.samples.slice(-3);
      }
      return this.state();
    }

    if (now < this.cooldownUntil) return this.state();
    if (opt.targetLoweredAt !== null && now - opt.targetLoweredAt < SETTLE_MS) return this.state();
    if (opt.targetRaisedAt != null && now - opt.targetRaisedAt < SETTLE_RAISED_MS) return this.state();
    if (opt.outdoor === null || cur - opt.outdoor < MIN_OUTDOOR_GAP) return this.state();
    const older = recent.filter((s) => now - s.t >= 2 * MIN);
    if (!older.length) return this.state();
    const ref = older.reduce((a, b) => (b.v >= a.v ? b : a)); // the latest of the warmest readings
    const drop = Math.round((ref.v - cur) * 10) / 10;
    const minutes = Math.max(1, Math.round((now - ref.t) / MIN));
    const rate = (drop * 60) / minutes;
    const natural = Math.max(0, opt.coolPerHour ?? 0);
    if (drop > MAX_PLAUSIBLE_DROP_C) return this.state(); // 10 or 19 degrees in two minutes is the sensor, not a window
    // not one odd reading: the last three must all be well below the warm one
    const last3 = recent.slice(-3);
    if (last3.length < 3 || last3.some((s) => ref.v - s.v < MIN_DROP_C)) return this.state();
    if (drop >= MIN_DROP_C && rate >= Math.max(MIN_RATE_PER_HOUR, RATE_FACTOR * natural)) {
      this.activeSince = now;
      this.minSince = cur;
      this.refAtStart = ref.v;
      this.dropMinutes = minutes;
    }
    return this.state();
  }
}
