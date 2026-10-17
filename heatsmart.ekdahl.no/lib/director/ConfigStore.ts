import { Config } from '../types';

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/**
 * The one owner of the settings. The settings page, the flows (the monthly power limit), the device reconciler (rooms that
 * follow Homey) and the removal of a room device all change them through here, and every change is saved at once.
 */
export class ConfigStore {
  constructor(private readonly store: Store, private readonly key: string, private current: Config) {}

  get(): Config {
    return this.current;
  }

  set(next: Config): void {
    this.current = next;
    this.store.set(this.key, next);
  }

  update(change: (c: Config) => Config): Config {
    this.set(change(this.current));
    return this.current;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const hasIds = (a: unknown[]): a is Array<{ id: string }> => a.every((x) => isObject(x) && typeof x.id === 'string');

/**
 * A three-way merge of the settings: `base` is what the settings page was given, `mine` what it sends back, `current` what the
 * app holds now. What the page changed is taken from the page; everything else stays as the app has it, so a power limit set by a
 * flow, or a room the app added, while the page was open is not undone by saving. Rooms, people and water heaters are merged one by one (by id).
 */
export function mergeConfig(base: unknown, mine: unknown, current: unknown): unknown {
  if (sameJson(mine, base)) return current; // the page did not touch this
  if (sameJson(current, base)) return mine; // only the page did
  if (isObject(base) && isObject(mine) && isObject(current)) {
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(current)])) {
      if (!(key in mine)) continue; // the page left it out: not its to decide
      out[key] = key in current ? mergeConfig(base[key], mine[key], current[key]) : mine[key];
    }
    return out;
  }
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(current) && hasIds(base) && hasIds(mine) && hasIds(current)) {
    const was = new Map(base.map((x) => [x.id, x]));
    const now = new Map(current.map((x) => [x.id, x]));
    const out: unknown[] = [];
    for (const m of mine) out.push(now.has(m.id) && was.has(m.id) ? mergeConfig(was.get(m.id), m, now.get(m.id)) : m);
    // added by the app while the page was open (not in what the page was given), and not removed by the page
    for (const c of current) if (!was.has(c.id) && !mine.some((m) => m.id === c.id)) out.push(c);
    return out;
  }
  return mine; // both changed it and it cannot be merged: the page's value wins
}
