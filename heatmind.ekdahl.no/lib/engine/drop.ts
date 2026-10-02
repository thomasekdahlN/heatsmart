export interface DropOptions {
  outdoor: number | null;
  /** when Heatmind last lowered this room's target (a falling room after that is expected) */
  targetLoweredAt: number | null;
}

interface Sample {
  t: number;
  v: number;
}

const MIN = 60000;
const WINDOW_MS = 15 * MIN;
const MIN_DROP_C = 0.5;
const MIN_OUTDOOR_GAP = 5;
const SETTLE_MS = 30 * MIN;
const MAX_ACTIVE_MS = 30 * MIN;
const COOLDOWN_MS = 30 * MIN;

function median3(xs: number[]): number {
  const last = xs.slice(-3).sort((a, b) => a - b);
  return last[Math.floor(last.length / 2)];
}

/**
 * Fallback open-window detection for rooms without a contact sensor: a quick room-temperature drop
 * while it is much colder outside. Clears when the temperature recovers or after 30 minutes.
 */
export class DropDetector {
  private samples: Sample[] = [];
  private activeSince: number | null = null;
  private minSince = Infinity;
  private cooldownUntil = 0;

  push(now: number, temp: number): void {
    this.samples.push({ t: now, v: temp });
    this.samples = this.samples.filter((s) => now - s.t <= WINDOW_MS + MIN);
  }

  reset(): void {
    this.activeSince = null;
    this.minSince = Infinity;
    this.samples = [];
  }

  update(now: number, opt: DropOptions): { active: boolean; since: number | null } {
    if (this.samples.length < 2) return { active: this.activeSince !== null, since: this.activeSince };
    const recent = this.samples.filter((s) => now - s.t <= WINDOW_MS);
    const cur = median3(recent.map((s) => s.v));

    if (this.activeSince !== null) {
      this.minSince = Math.min(this.minSince, cur);
      const recovered = cur >= this.minSince + 0.2;
      if (recovered || now - this.activeSince >= MAX_ACTIVE_MS) {
        this.activeSince = null;
        this.minSince = Infinity;
        this.cooldownUntil = now + COOLDOWN_MS;
        this.samples = this.samples.slice(-3);
      }
      return { active: this.activeSince !== null, since: this.activeSince };
    }

    if (now < this.cooldownUntil) return { active: false, since: null };
    if (opt.targetLoweredAt !== null && now - opt.targetLoweredAt < SETTLE_MS) return { active: false, since: null };
    if (opt.outdoor === null || cur - opt.outdoor < MIN_OUTDOOR_GAP) return { active: false, since: null };
    const older = recent.filter((s) => now - s.t >= 2 * MIN).map((s) => s.v);
    if (!older.length) return { active: false, since: null };
    const ref = Math.max(...older);
    if (ref - cur >= MIN_DROP_C) {
      this.activeSince = now;
      this.minSince = cur;
    }
    return { active: this.activeSince !== null, since: this.activeSince };
  }
}
