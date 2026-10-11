/** The timers the app hands in: Homey-managed ones, so they stop with the app (tests pass the real ones). */
export interface Timers {
  setTimeout(fn: () => void, ms: number): any;
  clearTimeout(h: any): void;
  setInterval(fn: () => void, ms: number): any;
  clearInterval(h: any): void;
}

/** Gives up on a promise that takes too long (the call itself may go on in the background). */
export function withTimeout<T>(timers: Pick<Timers, 'setTimeout' | 'clearTimeout'>, p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = timers.setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), ms);
    p.then(
      (v) => {
        timers.clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        timers.clearTimeout(timer);
        reject(err);
      },
    );
  });
}
