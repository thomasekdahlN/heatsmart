export interface LogEntry {
  t: number;
  /** machine-readable kind: zone, house, person, system */
  kind: string;
  text: string;
}

const MAX_ENTRIES = 300;
const MAX_AGE_MS = 14 * 86400000;

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** The timers the log saves with: the app passes the ones Homey manages, so they stop with the app. */
export interface LogTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Small persisted decision log (14 days, 300 entries). */
export class EventLog {
  private entries: LogEntry[] = [];
  private timer: unknown = null;

  constructor(
    private readonly store: Store,
    private readonly key: string,
    private readonly now: () => number = Date.now,
    private readonly timers: LogTimers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  ) {
    const raw = store.get(key);
    if (Array.isArray(raw)) this.entries = raw.filter((e) => e && typeof e.t === 'number' && typeof e.text === 'string');
  }

  add(kind: string, text: string): void {
    this.entries.push({ t: this.now(), kind, text });
    const cutoff = this.now() - MAX_AGE_MS;
    this.entries = this.entries.filter((e) => e.t >= cutoff).slice(-MAX_ENTRIES);
    this.scheduleSave();
  }

  list(limit = 100): LogEntry[] {
    return this.entries.slice(-limit).reverse();
  }

  flush(): void {
    if (this.timer) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.store.set(this.key, this.entries);
  }

  private scheduleSave(): void {
    if (this.timer) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null; // it has fired: nothing to cancel
      this.flush();
    }, 5000);
  }
}
