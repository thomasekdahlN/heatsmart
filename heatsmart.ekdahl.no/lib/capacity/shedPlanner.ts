import { HeatingType, Mode, ThermalPreset, ZoneShedConfig } from '../types';

export interface ShedZoneInfo {
  id: string;
  /** a hot water heater is switched off instead of lowering a setpoint */
  kind?: 'room' | 'heater';
  name: string;
  heatingType: HeatingType;
  preset: ThermalPreset;
  /** what the zone mode says (before shed) */
  mode: Mode;
  /** target before shed */
  unshedTarget: number;
  minTemp: number;
  roomTemp: number | null;
  shed: ZoneShedConfig;
  estKw: number;
  /** minutes from lowering the setpoint until the power really drops (water floors: the heat pump follows later) */
  lagMin: number;
  /** manual, boost and window rooms are never shed */
  protectedRoom: boolean;
  /** low-mass room with someone present right now */
  occupiedMicro: boolean;
}

export interface ActiveShed {
  since: number;
  dropC: number;
  estKw: number;
}

export interface PlanInput {
  now: number;
  currentKw: number;
  accumulatedKwh: number;
  remainingH: number;
  projectedKw: number;
  /** projected mean above this starts shedding */
  allowedKw: number;
  /** projected mean below this allows restoring */
  restoreKw: number;
  zones: ShedZoneInfo[];
  active: Map<string, ActiveShed>;
  cooldownUntil: Map<string, number>;
  lastShedAt: number;
  lastRestoreAt: number;
}

export interface PlanResult {
  add: string[];
  restore: string[];
  release: Array<{ id: string; reason: 'maxTime' | 'maxDrop'; cooldownMin: number }>;
  insufficient: boolean;
  requiredCutKw: number;
  sheddableKw: number;
}

/** Default lag by heating type: electric reacts in minutes, water floors need the heat pump to follow. */
export function defaultLagMinutes(heatingType: HeatingType, preset: ThermalPreset): number {
  if (heatingType === 'electric') return 2;
  if (heatingType === 'hydronic') return preset === 'high' ? 30 : preset === 'medium' ? 20 : 10;
  return 5;
}

/**
 * Average fraction of a room's power reduction that shows up over the `remainingH` left in the hour,
 * when the reduction ramps in linearly over `lagH`.
 */
export function rampAverage(lagH: number, remainingH: number): number {
  if (remainingH <= 0) return 0;
  if (lagH <= 0) return 1;
  return remainingH >= lagH ? 1 - lagH / (2 * remainingH) : remainingH / (2 * lagH);
}

const ESCALATE_MS = 45000;
const RESTORE_STEP_MS = 90000;
const MAX_ADD_PER_TICK = 3;

/** Lower = shed earlier. Combines comfort cost with how many kW the room frees. */
export function comfortCost(z: ShedZoneInfo): number {
  if (z.shed.priority !== null) return z.shed.priority;
  if (z.kind === 'heater') return 0.75; // right after the rooms nobody is in (0.5): hot water keeps for hours, a room someone uses does not
  if (z.mode === 'away' || z.mode === 'holiday') return 0.5;
  if (z.occupiedMicro) return 5;
  return z.preset === 'high' ? 1 : z.preset === 'medium' ? 2 : 3;
}

/**
 * Order to switch loads off: by comfort cost first (rooms nobody is in, then the hot water tank, then high, medium and low
 * thermal storage, rooms with someone in them last); among equals the one that frees the most power goes first.
 * Loads come back in exactly the opposite order.
 */
export function shedOrder(a: { cost: number; kw: number }, b: { cost: number; kw: number }): number {
  return a.cost - b.cost || b.kw - a.kw;
}

function eligible(z: ShedZoneInfo, plan: PlanInput): boolean {
  if (!z.shed.enabled || z.protectedRoom) return false;
  if (plan.active.has(z.id)) return false;
  if ((plan.cooldownUntil.get(z.id) ?? 0) > plan.now) return false;
  if (z.unshedTarget - z.minTemp < 0.5) return false; // nothing to gain
  return z.estKw > 0;
}

export function planShed(p: PlanInput): PlanResult {
  const res: PlanResult = { add: [], restore: [], release: [], insufficient: false, requiredCutKw: 0, sheddableKw: 0 };
  const byId = new Map(p.zones.map((z) => [z.id, z]));

  // 1. limits on shed rooms
  const released = new Set<string>();
  for (const [id, a] of p.active) {
    const z = byId.get(id);
    if (!z) {
      res.release.push({ id, reason: 'maxTime', cooldownMin: 5 });
      released.add(id);
      continue;
    }
    if (p.now - a.since >= z.shed.maxMinutes * 60000) {
      res.release.push({ id, reason: 'maxTime', cooldownMin: 60 });
      released.add(id);
    } else if (z.roomTemp !== null && z.roomTemp < z.unshedTarget - a.dropC - 0.4) {
      res.release.push({ id, reason: 'maxDrop', cooldownMin: 45 });
      released.add(id);
    }
  }

  // what a candidate can still contribute this hour, given its lag
  const eff = (z: ShedZoneInfo) => z.estKw * rampAverage(z.lagMin / 60, p.remainingH);
  const candidates = p.zones
    .filter((z) => eligible(z, p) && !released.has(z.id) && eff(z) > 0.05)
    .sort((a, b) => shedOrder({ cost: comfortCost(a), kw: eff(a) }, { cost: comfortCost(b), kw: eff(b) }));
  res.sheddableKw = candidates.reduce((s, z) => s + eff(z), 0);

  // power reductions already started but not yet visible in the measured power (the heat pump follows later)
  let pending = 0;
  for (const [id, a] of p.active) {
    const z = byId.get(id);
    if (!z || released.has(id)) continue;
    const lagMs = Math.max(1, z.lagMin * 60000);
    const done = Math.min(1, (p.now - a.since) / lagMs);
    const left = (lagMs * (1 - done)) / 3600000;
    pending += a.estKw * (1 - done) * rampAverage(left, p.remainingH);
  }

  const over = p.projectedKw > p.allowedKw;
  if (over) {
    const allowedNow = p.remainingH > 0.02 ? (p.allowedKw - p.accumulatedKwh) / p.remainingH : -1;
    res.requiredCutKw = Math.max(0, p.currentKw - Math.max(0, allowedNow));
    const stillNeeded = Math.max(0, res.requiredCutKw - pending);
    const readyToEscalate = p.now - p.lastShedAt >= ESCALATE_MS || p.lastShedAt === 0;
    if (readyToEscalate) {
      let freed = 0;
      for (const z of candidates) {
        if (res.add.length >= MAX_ADD_PER_TICK || freed >= stillNeeded) break;
        res.add.push(z.id);
        freed += eff(z);
      }
    }
    res.insufficient = res.sheddableKw < stillNeeded;
    return res;
  }

  // 2. restore one room at a time, highest comfort cost first, only if the hour stays below the limit
  if (p.projectedKw <= p.restoreKw && p.now - p.lastRestoreAt >= RESTORE_STEP_MS && p.now - p.lastShedAt >= RESTORE_STEP_MS * 1.5) {
    const shedZones = [...p.active.entries()]
      .filter(([id]) => !released.has(id))
      .map(([id, a]) => ({ id, a, z: byId.get(id) }))
      .filter((x): x is { id: string; a: ActiveShed; z: ShedZoneInfo } => !!x.z)
      .sort((a, b) => shedOrder({ cost: comfortCost(b.z), kw: b.a.estKw }, { cost: comfortCost(a.z), kw: a.a.estKw }));
    const next = shedZones[0];
    if (next && p.projectedKw + next.a.estKw * p.remainingH <= p.allowedKw * 0.95) res.restore.push(next.id);
  }
  return res;
}
