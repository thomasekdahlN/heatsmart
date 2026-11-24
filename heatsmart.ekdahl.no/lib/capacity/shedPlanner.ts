import { heatingProfile, storageComfortCost } from '../heatingTypes';
import { HeatingType, Mode, ZoneShedConfig } from '../types';

export interface ShedZoneInfo {
  id: string;
  /** a hot water heater is switched off instead of lowering a setpoint */
  kind?: 'room' | 'heater';
  name: string;
  heatingType: HeatingType;
  /** hours the room takes to lose 2 °C (learned, or the starting value of its heating type) */
  coastHours: number;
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
  /** the room temperature when it was lowered: how far it may fall is measured from here when the room was below its target */
  startTemp?: number | null;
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
  /** rooms brought back lately (`since` = when), whose power may not show on the meter yet */
  restoring?: Map<string, ActiveShed>;
  cooldownUntil: Map<string, number>;
  lastShedAt: number;
  lastRestoreAt: number;
}

export interface PlanResult {
  add: string[];
  restore: string[];
  release: Array<{ id: string; reason: 'maxTime' | 'maxDrop' | 'protected'; cooldownMin: number }>;
  insufficient: boolean;
  requiredCutKw: number;
  sheddableKw: number;
  /** power (kW) still coming back from rooms restored lately, at full strength: not on the meter yet */
  pendingUpKw: number;
}

/** Default lag by heating type: electric heating reacts in minutes, water floors and radiators need the heat pump to follow. */
export function defaultLagMinutes(heatingType: HeatingType): number {
  return heatingProfile(heatingType).lagMinutes;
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
  if (z.mode !== 'home') return 0.5;
  if (z.occupiedMicro) return 5;
  return storageComfortCost(z.coastHours);
}

/**
 * Order to switch loads off: by comfort cost first (rooms nobody is in, then the hot water tank, then rooms by how long
 * they keep their heat, longest first, rooms with someone in them last); among equals the one that frees the most power goes first.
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
  const res: PlanResult = { add: [], restore: [], release: [], insufficient: false, requiredCutKw: 0, sheddableKw: 0, pendingUpKw: 0 };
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
    // a room that is no longer lowered by its decision (it went to Holiday, a window opened, someone set a temperature by
    // hand): the guard lets go of it at once, or it would count power as freed that is not
    const from = Math.min(z.unshedTarget, a.startTemp ?? z.unshedTarget);
    if (z.kind !== 'heater' && z.protectedRoom) {
      res.release.push({ id, reason: 'protected', cooldownMin: 5 });
      released.add(id);
    } else if (p.now - a.since >= z.shed.maxMinutes * 60000) {
      res.release.push({ id, reason: 'maxTime', cooldownMin: 60 });
      released.add(id);
    } else if (z.roomTemp !== null && z.roomTemp < from - a.dropC - 0.4) {
      // fallen further than allowed: measured from the target, or from where the room was when it was lowered if it was
      // below its target then (a room that is still warming up is not let go at once)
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

  // power changes already started but not yet visible in the measured power (the heat pump follows later): what is still
  // to come of a change, as an average over the rest of the hour
  const stillToCome = (zoneId: string, a: ActiveShed): number => {
    const z = byId.get(zoneId);
    if (!z) return 0;
    const lagMs = Math.max(1, z.lagMin * 60000);
    const done = Math.min(1, (p.now - a.since) / lagMs);
    const left = (lagMs * (1 - done)) / 3600000;
    return a.estKw * (1 - done) * rampAverage(left, p.remainingH);
  };
  // reductions of the rooms that are lowered
  let pending = 0;
  for (const [id, a] of p.active) if (!released.has(id)) pending += stillToCome(id, a);
  // and power coming back from rooms that were restored: a water floor draws its power again only once the heat pump
  // follows, so the meter does not show it yet. Without this every room would come back within minutes and the hour run
  // over half an hour later.
  let pendingUp = 0;
  // the same, at full strength: what the power will be once it has all come back (for the next hour)
  let pendingUpFull = 0;
  for (const [id, a] of p.restoring ?? []) {
    const z = byId.get(id);
    if (!z || p.active.has(id)) continue;
    pendingUp += stillToCome(id, a);
    pendingUpFull += a.estKw * (1 - Math.min(1, (p.now - a.since) / Math.max(1, z.lagMin * 60000)));
  }
  res.pendingUpKw = pendingUpFull;

  // the hour as it will end once the power that is on its way back shows
  const projected = p.projectedKw + pendingUp * p.remainingH;
  const over = projected > p.allowedKw;
  if (over) {
    const allowedNow = p.remainingH > 0.02 ? (p.allowedKw - p.accumulatedKwh) / p.remainingH : -1;
    res.requiredCutKw = Math.max(0, p.currentKw + pendingUp - Math.max(0, allowedNow));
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

  // 2. restore one room at a time, highest comfort cost first, only if the hour stays below the limit, counting the power
  // that rooms restored earlier have not drawn yet. And only if the power stays below the limit once everything that is
  // coming back draws in full: a water floor brought back late in the hour barely counts in this hour, but draws all of it
  // in the next, which would then start over the limit and lower the rooms again.
  if (projected <= p.restoreKw && p.now - p.lastRestoreAt >= RESTORE_STEP_MS && p.now - p.lastShedAt >= RESTORE_STEP_MS * 1.5) {
    const shedZones = [...p.active.entries()]
      .filter(([id]) => !released.has(id))
      .map(([id, a]) => ({ id, a, z: byId.get(id) }))
      .filter((x): x is { id: string; a: ActiveShed; z: ShedZoneInfo } => !!x.z)
      .sort((a, b) => shedOrder({ cost: comfortCost(b.z), kw: b.a.estKw }, { cost: comfortCost(a.z), kw: a.a.estKw }));
    const next = shedZones[0];
    const fitsThisHour = !!next && projected + next.a.estKw * p.remainingH <= p.allowedKw * 0.95;
    const fitsAfter = !!next && p.currentKw + pendingUpFull + next.a.estKw <= p.allowedKw * 0.95;
    if (next && fitsThisHour && fitsAfter) res.restore.push(next.id);
  }
  return res;
}
