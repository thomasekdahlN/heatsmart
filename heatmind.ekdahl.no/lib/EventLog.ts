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

/** Small persisted decision log (14 days, 300 entries). */
export class EventLog {
  private entries: LogEntry[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly store: Store, private readonly key: string, private readonly now: () => number = Date.now) {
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
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.store.set(this.key, this.entries);
  }

  private scheduleSave(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 5000);
    (this.timer as any).unref?.();
  }
}
