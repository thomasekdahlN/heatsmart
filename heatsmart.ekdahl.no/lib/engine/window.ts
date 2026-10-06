export interface WindowRuntime {
  /** ms since raw state became open, null if not open */
  openSince: number | null;
  /** ms since raw state became closed (while active), null otherwise */
  closedSince: number | null;
  active: boolean;
  /** when the window effect started (for display) */
  activeSince: number | null;
}

export function newWindowRuntime(): WindowRuntime {
  return { openSince: null, closedSince: null, active: false, activeSince: null };
}

/**
 * Debounced open/closed tracking. Returns the next runtime and, if a transition is pending,
 * the ms until it would fire (so callers can schedule a follow-up evaluation).
 */
export function updateWindow(
  rt: WindowRuntime,
  rawOpen: boolean,
  now: number,
  openDelayMs: number,
  closeDelayMs: number,
): { rt: WindowRuntime; pendingMs: number | null } {
  const next: WindowRuntime = { ...rt };
  let pending: number | null = null;
  if (rawOpen) {
    next.closedSince = null;
    if (next.openSince === null) next.openSince = now;
    if (!next.active) {
      const wait = next.openSince + openDelayMs - now;
      if (wait <= 0) {
        next.active = true;
        next.activeSince = next.openSince;
      } else pending = wait;
    }
  } else {
    next.openSince = null;
    if (next.active) {
      if (next.closedSince === null) next.closedSince = now;
      const wait = next.closedSince + closeDelayMs - now;
      if (wait <= 0) {
        next.active = false;
        next.activeSince = null;
        next.closedSince = null;
      } else pending = wait;
    }
  }
  return { rt: next, pendingMs: pending };
}

