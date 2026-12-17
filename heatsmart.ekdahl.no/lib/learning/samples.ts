/**
 * One sample (every 10 minutes; every 5 before 2.4.0): [minutes since epoch, room temp ×10, wanted temp ×2, outdoor ×10 or null, heat code, sunlight on the
 * windows in W/m² or null, the room's heating power in W (average since the last sample) or null]. Heat code: 0 not heating,
 * 1 heating, 2 left out of the learning (window open etc.), 3 no signal. The power is there from 2.5.0, for rooms with a meter.
 */
export type Row = [number, number, number, number | null, number, (number | null)?, (number | null)?];

/**
 * The saved form: each column as the base64 of its little-endian bytes. A month of a room is about 180 kB instead of 290 kB of
 * JSON arrays, and writing or reading it makes one string per column instead of an array per sample.
 */
export interface SavedSamples {
  n: number;
  t: string;
  temp: string;
  wanted: string;
  outdoor: string;
  code: string;
  sun: string;
  /** from 2.5.0; data saved before has none, and its samples then have no power */
  power?: string;
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Stands for null in the 16-bit columns (no real value comes near it). */
const NONE = -32768;
const clamp16 = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v)));

/**
 * A room's samples in typed columns: about 16 bytes a sample instead of the ~100 of an array per sample.
 * Twelve rooms keep 100 000 samples, and on a Homey with 40 apps the 12 MB saved (and the garbage of copying them every hour)
 * is the difference between HeatSmart being the app Homey stops when it runs out of memory, or not.
 * Samples are kept in time order; the oldest leave from the front.
 */
export class Samples {
  private t: Int32Array;
  private temps: Int16Array;
  private wanted: Int16Array;
  private outdoor: Int16Array;
  private codes: Int8Array;
  private suns: Int16Array;
  private powers: Int16Array;
  private n = 0;

  constructor(capacity = 64) {
    this.t = new Int32Array(capacity);
    this.temps = new Int16Array(capacity);
    this.wanted = new Int16Array(capacity);
    this.outdoor = new Int16Array(capacity);
    this.codes = new Int8Array(capacity);
    this.suns = new Int16Array(capacity);
    this.powers = new Int16Array(capacity);
  }

  /** From the saved form (or a test's rows); anything that is not a sample is skipped. */
  static from(rows: unknown): Samples {
    const list = Array.isArray(rows) ? rows : [];
    const s = new Samples(Math.max(64, list.length + 300)); // room for a day more before it has to grow
    for (const r of list) {
      if (!Array.isArray(r) || typeof r[0] !== 'number' || typeof r[1] !== 'number' || typeof r[2] !== 'number' || typeof r[4] !== 'number') continue;
      s.push([r[0], r[1], r[2], typeof r[3] === 'number' ? r[3] : null, r[4], typeof r[5] === 'number' ? r[5] : null, typeof r[6] === 'number' ? r[6] : null]);
    }
    return s;
  }

  /** From the base64 columns (see SavedSamples); null when they do not fit together, so the caller can fall back. */
  static fromSaved(saved: unknown): Samples | null {
    const o = saved as Partial<SavedSamples> | null;
    if (!LITTLE_ENDIAN || !o || typeof o !== 'object' || typeof o.n !== 'number' || !Number.isInteger(o.n) || o.n < 0) return null;
    const n = o.n;
    const bytes = (b64: unknown, size: number): Buffer | null => {
      if (typeof b64 !== 'string') return null;
      const b = Buffer.from(b64, 'base64');
      return b.length === n * size ? b : null;
    };
    const cols = [bytes(o.t, 4), bytes(o.temp, 2), bytes(o.wanted, 2), bytes(o.outdoor, 2), bytes(o.code, 1), bytes(o.sun, 2)];
    if (cols.some((c) => c === null)) return null;
    const power = o.power === undefined ? undefined : bytes(o.power, 2);
    if (power === null) return null;
    const s = new Samples(Math.max(64, n + 300));
    const [t, temp, wanted, outdoor, code, sun] = cols as Buffer[];
    // copied byte for byte: a Buffer's bytes need not sit where a typed array of wider numbers may start
    new Uint8Array(s.t.buffer).set(t);
    new Uint8Array(s.temps.buffer).set(temp);
    new Uint8Array(s.wanted.buffer).set(wanted);
    new Uint8Array(s.outdoor.buffer).set(outdoor);
    new Uint8Array(s.codes.buffer).set(code);
    new Uint8Array(s.suns.buffer).set(sun);
    if (power) new Uint8Array(s.powers.buffer).set(power);
    else s.powers.fill(NONE, 0, n);
    s.n = n;
    for (let i = 1; i < n; i++) if (s.t[i] < s.t[i - 1]) return null; // not in time order: not ours
    return s;
  }

  /** The saved form (see SavedSamples); null on a big-endian machine, where the rows are saved as arrays instead. */
  toSaved(): SavedSamples | null {
    if (!LITTLE_ENDIAN) return null;
    const b64 = (a: Int32Array | Int16Array | Int8Array) => Buffer.from(a.buffer, a.byteOffset, this.n * a.BYTES_PER_ELEMENT).toString('base64');
    const saved: SavedSamples = { n: this.n, t: b64(this.t), temp: b64(this.temps), wanted: b64(this.wanted), outdoor: b64(this.outdoor), code: b64(this.codes), sun: b64(this.suns) };
    // most rooms have no meter: their power column is left out of the file
    for (let i = 0; i < this.n; i++) {
      if (this.powers[i] !== NONE) {
        saved.power = b64(this.powers);
        break;
      }
    }
    return saved;
  }

  get length(): number {
    return this.n;
  }

  push(r: Row): void {
    if (this.n === this.t.length) this.grow(this.n * 2);
    const i = this.n++;
    this.t[i] = r[0];
    this.temps[i] = clamp16(r[1]);
    this.wanted[i] = clamp16(r[2]);
    this.outdoor[i] = r[3] === null ? NONE : clamp16(r[3]);
    this.codes[i] = r[4];
    this.suns[i] = r[5] == null ? NONE : clamp16(r[5]);
    this.powers[i] = r[6] == null ? NONE : Math.max(0, clamp16(r[6]));
  }

  minute(i: number): number {
    return this.t[i];
  }
  temp10(i: number): number {
    return this.temps[i];
  }
  wanted2(i: number): number {
    return this.wanted[i];
  }
  outdoor10(i: number): number | null {
    const v = this.outdoor[i];
    return v === NONE ? null : v;
  }
  code(i: number): number {
    return this.codes[i];
  }
  /** W/m² */
  sun(i: number): number | null {
    const v = this.suns[i];
    return v === NONE ? null : v;
  }
  /** the room's heating power, W; null when the room has no meter (or the sample is from before 2.5.0) */
  power(i: number): number | null {
    const v = this.powers[i];
    return v === NONE ? null : v;
  }

  row(i: number): Row {
    return [this.t[i], this.temps[i], this.wanted[i], this.outdoor10(i), this.codes[i], this.sun(i), this.power(i)];
  }

  /** The number of samples from the start that are older than `minute` (samples are in time order). */
  countBefore(minute: number): number {
    let lo = 0;
    let hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid] < minute) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Takes the `count` oldest samples out and returns them. */
  dropFirst(count: number): Row[] {
    const k = Math.max(0, Math.min(this.n, count));
    const out: Row[] = [];
    for (let i = 0; i < k; i++) out.push(this.row(i));
    if (k > 0) {
      for (const col of [this.t, this.temps, this.wanted, this.outdoor, this.codes, this.suns, this.powers]) col.copyWithin(0, k, this.n);
      this.n -= k;
    }
    return out;
  }

  /** The saved form, `[[...],[...]]`, written straight to a string (no array per sample on the way). */
  json(): string {
    const parts: string[] = new Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const o = this.outdoor10(i);
      const s = this.sun(i);
      const w = this.power(i);
      parts[i] = `[${this.t[i]},${this.temps[i]},${this.wanted[i]},${o === null ? 'null' : o},${this.codes[i]},${s === null ? 'null' : s}${w === null ? '' : `,${w}`}]`;
    }
    return `[${parts.join(',')}]`;
  }

  private grow(capacity: number): void {
    const copy = <T extends Int32Array | Int16Array | Int8Array>(a: T, make: (n: number) => T): T => {
      const b = make(capacity);
      b.set(a.subarray(0, this.n));
      return b;
    };
    this.t = copy(this.t, (c) => new Int32Array(c));
    this.temps = copy(this.temps, (c) => new Int16Array(c));
    this.wanted = copy(this.wanted, (c) => new Int16Array(c));
    this.outdoor = copy(this.outdoor, (c) => new Int16Array(c));
    this.codes = copy(this.codes, (c) => new Int8Array(c));
    this.suns = copy(this.suns, (c) => new Int16Array(c));
    this.powers = copy(this.powers, (c) => new Int16Array(c));
  }
}
