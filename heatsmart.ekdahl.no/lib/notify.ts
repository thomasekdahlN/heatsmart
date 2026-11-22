import { t } from './i18n';
import { localParts } from './time';
import { Lang, NotificationSettings } from './types';

/** A thing that is wrong now: `device` = a thermostat that does not answer or a sensor that looks stuck, `window` = a window or door open for hours. */
export interface Problem {
  key: string;
  kind: 'device' | 'window';
  text: string;
}

export interface NotifierDeps {
  send: (text: string) => void;
  getSettings: () => NotificationSettings;
  getLang: () => Lang;
  getTimezone: () => string;
}

/** A thermostat that is unavailable for a minute or two is no news; it has to stay that way this long. */
export const DEVICE_GRACE_MS = 15 * 60000;
/** The same problem is not reported again within this time, however often it comes and goes. */
export const REPEAT_MS = 12 * 3600000;
/** The power guard is reported on the day it has lowered rooms this many times. */
export const SHED_TIMES = 3;

/**
 * Decides what is worth a message in the Homey timeline: a problem that lasts (once, not every minute), the power guard
 * stepping in again and again, and the first room that starts to preheat for an arrival that was given. It also says whether
 * there is a device problem, which is the alarm of the house device.
 */
export class Notifier {
  private seen = new Map<string, number>();
  private lastSent = new Map<string, number>();
  private shedDay = '';
  private shedTimes = 0;
  private preheatFor: number | null = null;

  constructor(private readonly d: NotifierDeps) {}

  /** The problems that exist right now (called every round). */
  problems(list: Problem[], now: number): void {
    const keys = new Set(list.map((p) => p.key));
    for (const k of [...this.seen.keys()]) if (!keys.has(k)) this.seen.delete(k);
    const cfg = this.d.getSettings();
    for (const p of list) {
      if (!this.seen.has(p.key)) this.seen.set(p.key, now);
      const since = this.seen.get(p.key) as number;
      if (p.kind === 'device' && now - since < DEVICE_GRACE_MS) continue;
      if (!(p.kind === 'device' ? cfg.devices : cfg.windows)) continue;
      const last = this.lastSent.get(p.key);
      if (last !== undefined && now - last < REPEAT_MS) continue;
      this.lastSent.set(p.key, now);
      this.d.send(p.text);
    }
    for (const k of [...this.lastSent.keys()]) if (now - (this.lastSent.get(k) as number) >= REPEAT_MS && !keys.has(k)) this.lastSent.delete(k);
  }

  /** True while a thermostat or a sensor has been out of order for longer than the grace time. */
  deviceProblem(list: Problem[], now: number): boolean {
    return list.some((p) => p.kind === 'device' && now - (this.seen.get(p.key) ?? now) >= DEVICE_GRACE_MS);
  }

  /** The power guard has begun to lower rooms. */
  shedStarted(projectedKw: number, limitKw: number, now: number): void {
    const p = localParts(now, this.d.getTimezone());
    const day = `${p.year}-${p.month}-${p.day}`;
    if (day !== this.shedDay) {
      this.shedDay = day;
      this.shedTimes = 0;
    }
    this.shedTimes++;
    if (this.shedTimes !== SHED_TIMES || !this.d.getSettings().shed) return;
    this.d.send(t(this.d.getLang(), 'notify.shed', { n: this.shedTimes, projected: Math.round(projectedKw * 10) / 10, limit: Math.round(limitKw * 10) / 10 }));
  }

  /** A room has begun to preheat; only the first one for an expected arrival is reported. */
  preheatStarted(zone: string, time: string, expectedArrival: number | null): void {
    if (expectedArrival === null || this.preheatFor === expectedArrival) return;
    this.preheatFor = expectedArrival;
    if (!this.d.getSettings().preheat) return;
    this.d.send(t(this.d.getLang(), 'notify.preheat', { zone, time }));
  }
}
