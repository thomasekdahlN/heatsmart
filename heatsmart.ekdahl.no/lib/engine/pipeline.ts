import {
  CalcStep,
  Config,
  Decision,
  HouseState,
  Mode,
  OverrideMode,
  PriceLevel,
  OverrideTarget,
  PersonState,
  PreheatHold,
  Reason,
  ZoneConfig,
  ZoneState,
} from '../types';
import { dateKey, formatWhen, localParts } from '../time';
import { DayCalendars, homeSetpointAt } from './setpoints';
import { curveOffset, seasonOffset } from './climate';
import { maxSetbackC, preheatLeadMs, preheatModelHours, ThermalParams, zoneThermal } from './thermal';
import { STORES_HEAT_COAST_HOURS } from '../heatingTypes';
import { freeRunPeak, SolarFn } from '../learning/model';
import { mostPresent } from '../presence/PresenceModel';

export interface EvalContext {
  now: number;
  tz: string;
  zone: ZoneConfig;
  /** absoluteMinTemp: the house's lowest temperature (°C), above every room's own minimum; missing = only the room's */
  config: Pick<Config, 'windows' | 'climate'> & Partial<Pick<Config, 'absoluteMinTemp'>>;
  house: HouseState;
  persons: PersonState[];
  /** personId → next expected arrival (ms) */
  nextArrivals: Record<string, number | null>;
  /** one-off arrival from a flow action */
  arrivalOverride: number | null;
  motion: { active: boolean; lastAt: number | null };
  roomTemp: number | null;
  roomTempAgeHours: number | null;
  outdoor: { temp: number | null; avg7: number | null; stale: boolean };
  windowActive: boolean;
  windowSince: number | null;
  /** how the open window was detected; defaults to a contact sensor */
  windowKind?: 'contact' | 'drop';
  /** for a detected drop: how far the temperature fell (°C) and over how many minutes */
  windowDrop?: { dropC: number; minutes: number } | null;
  modeOverride: OverrideMode | null;
  manualTarget: OverrideTarget | null;
  warnings: Reason[];
  /** effective heat-up/coast hours (learned, or the starting values of the heating type); optional for tests */
  thermal?: ThermalParams;
  /** dates the house uses another day's calendar (local date → weekday); missing = the normal week */
  dayCalendars?: DayCalendars | null;
  /** sunlight on this room's windows (kW/m²) from the forecast; null/missing when the room has no direction or there is no forecast */
  solarKw?: SolarFn | null;
  /** spot-price situation; null when price shifting is off */
  price?: { level: PriceLevel | null; nokPerKwh: number | null; coastMinutes: number; maxOverheatC: number; coastDropC: number } | null;
  /** an arrival date holds the room at Holiday until then (ms of the arrival); null/missing when not */
  arrivalHold?: number | null;
  /** the preheat that started earlier and is kept until its time (from the last decision); null/missing when none */
  preheatHold?: PreheatHold | null;
  /** active capacity shed for this room */
  shed?: { dropC: number; projectedKw: number; limitKw: number } | null;
  /** how much the sun lowered the target in the last decision (°C), so a sun drop that has started is not let go at once */
  sunDropBefore?: number | null;
  /** the room's valve is being exercised (engine/valveExercise.ts): this temperature until then; null/missing when not */
  valveExercise?: { target: number; until: number; days: number } | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const STALE_TEMP_HOURS = 8;
/** A started preheat is always kept in its last hour, even when the room is warm already. */
const HOLD_UNTIL_LAST_MS = 3600000;
/** A started preheat is let go only when the room model says it need not start for more than this yet (no on and off). */
const HOLD_SLACK_MS = 3600000;
/**
 * How far ahead the sun is looked at: 3 hours, longer for a room that keeps its heat (half its hours to lose 2 °C, at most 8):
 * a water floor in concrete has to stop heating hours before the sun comes, or the floor's stored heat and the sun add up.
 */
function sunHorizonHours(coastHours: number): number {
  return Math.min(8, Math.max(3, coastHours / 2));
}
/** A sun drop starts at 0.3 °C and, once started, is kept down to 0.1 °C, so the target does not flip at the edge. */
const SUN_DROP_START = 0.3;
const SUN_DROP_KEEP = 0.1;

function resolveZoneMode(ctx: EvalContext): { mode: Mode; reasons: Reason[] } {
  const { zone, house, persons, now, tz } = ctx;
  const rule = zone.rule;
  const hhmm = (ms: number) => (ms > 0 ? formatWhen(ms, ctx.now, tz) : '–');
  const fallback = (): { mode: Mode; reasons: Reason[] } => ({
    mode: house.mode,
    reasons: [{ code: 'rule.house', params: { mode: house.mode, since: hhmm(house.since), source: house.source } }],
  });

  if (rule.type === 'people') {
    const selected = persons.filter((p) => rule.personIds.includes(p.id));
    if (selected.length === 0) return fallback();
    const home = selected.filter((p) => p.state === 'home');
    if (home.length > 0) return { mode: 'home', reasons: [{ code: 'rule.people.home', params: { names: home.map((p) => p.name).join(', ') } }] };
    // not met: Away, or Holiday when all of them have been away long enough for that
    const present = mostPresent(selected.map((p) => p.state));
    const mode: Mode = present === 'home' ? 'away' : present;
    // only who decides it is named: of those in the mode the room follows, the one(s) who left last. Someone who has been
    // away for days does not change anything when the last one leaves, and naming them only clutters the text.
    const inMode = selected.filter((p) => p.state === mode);
    const deciders = inMode.length ? inMode : selected;
    const last = Math.max(...deciders.map((p) => p.since));
    const named = deciders.filter((p) => last - p.since <= 5 * 60000);
    return { mode, reasons: [{ code: 'rule.people.notHome', params: { names: named.map((p) => p.name).join(', '), mode } }] };
  }
  if (rule.type === 'minPeople') {
    const count = persons.filter((p) => p.state === 'home').length;
    if (count >= rule.min) return { mode: 'home', reasons: [{ code: 'rule.minPeople.ok', params: { count, min: rule.min } }] };
    const mode: Mode = house.mode === 'home' ? 'away' : house.mode;
    return { mode, reasons: [{ code: 'rule.minPeople.low', params: { count, min: rule.min, mode } }] };
  }
  if (rule.type === 'micro') {
    // Home mode only while there is motion (plus the hold time); otherwise Away. Motion never overrides the house:
    // when nobody is home it is a false trigger (pet, sun, flaky sensor), so the room follows the house.
    if (house.mode === 'holiday') return { mode: 'holiday', reasons: [{ code: 'rule.micro.holiday' }] };
    if (house.mode === 'away' || house.mode === 'trip') return { mode: house.mode, reasons: [{ code: 'rule.micro.nobody' }] };
    const minAgo = ctx.motion.lastAt === null ? null : Math.max(0, Math.round((now - ctx.motion.lastAt) / 60000));
    const hold = rule.holdMinutes;
    if (ctx.motion.active) return { mode: 'home', reasons: [{ code: 'rule.micro.active' }] };
    if (minAgo !== null && now - (ctx.motion.lastAt as number) <= hold * 60000) {
      return { mode: 'home', reasons: [{ code: 'rule.micro.recent', params: { min: minAgo, hold } }] };
    }
    return { mode: 'away', reasons: [{ code: minAgo === null ? 'rule.micro.never' : 'rule.micro.idle', params: { min: minAgo ?? 0, hold } }] };
  }
  return fallback();
}

function relevantArrival(ctx: EvalContext, onHoliday = false): number | null {
  if (ctx.arrivalOverride !== null && ctx.arrivalOverride > ctx.now) return ctx.arrivalOverride;
  const rule = ctx.zone.rule;
  // Holiday is one fixed temperature. A room that follows the house is not warmed by somebody's weekly plan then (on a family
  // holiday the plan of a child who lives at two homes says nothing); only an arrival that has been given warms it. A room
  // set to its own people still is: the child's own room is warm when the child comes back after a week away.
  if (onHoliday && rule.type !== 'people') return null;
  let ids: string[];
  if (rule.type === 'house') ids = ctx.persons.filter((p) => p.countsForHouse).map((p) => p.id);
  else if (rule.type === 'people') ids = rule.personIds;
  else return null;
  const arrivals = ids.map((id) => ctx.nextArrivals[id]).filter((v): v is number => typeof v === 'number' && v > ctx.now);
  return arrivals.length ? Math.min(...arrivals) : null;
}

/** The pure decision pipeline: inputs → target temperature, state and reasons. */
export function evaluateZone(ctx: EvalContext): Decision {
  const { now, tz } = ctx;
  // The house's lowest temperature overrides everything that is worked out below: it raises the room's own minimum (and its
  // maximum, if that is lower still), so no away level, open window, power guard, price or sun takes the room under it.
  const houseMin = ctx.config.absoluteMinTemp ?? 0;
  const zone = houseMin > ctx.zone.minTemp ? { ...ctx.zone, minTemp: houseMin, maxTemp: Math.max(ctx.zone.maxTemp, houseMin) } : ctx.zone;
  const nowParts = localParts(now, tz);
  const hour = nowParts.hour;
  // the Home calendar of an instant: the weekday's, or the one of the day the house was told to use on that date
  const days = ctx.dayCalendars ?? null;
  const homeAt = (at: number) => homeSetpointAt(zone, at, tz, days);
  // Away and Trip are degrees below the Home calendar of that hour; Holiday is one fixed temperature
  const sp = (mode: Mode, at = now) => (mode === 'holiday' ? zone.setpoints.holiday : homeAt(at) + (mode === 'home' ? 0 : zone.setpoints[mode]));
  const warnings: Reason[] = [...ctx.warnings];
  if (ctx.roomTempAgeHours !== null && ctx.roomTempAgeHours > STALE_TEMP_HOURS) {
    warnings.push({ code: 'warn.tempStale', params: { hours: Math.round(ctx.roomTempAgeHours) } });
  }

  // 1-2. presence resolution
  const resolved = resolveZoneMode(ctx);
  // an arrival date has been given: the room is at Holiday until then and says so, instead of who is away
  const held = ctx.arrivalHold != null && ctx.arrivalHold > now && resolved.mode === 'holiday';
  const reasons: Reason[] = held ? [{ code: 'rule.arrival', params: { time: formatWhen(ctx.arrivalHold as number, now, tz) } }] : [...resolved.reasons];
  let zoneMode = resolved.mode;
  let headline = 0;
  let state: ZoneState = zoneMode;

  // chip override on the room
  let boost = false;
  let always = false;
  const chipActive = !!ctx.modeOverride && ctx.modeOverride.until > now;
  // Always on is a room's rule ("When should this room be heated?"): the Home table of the day and nothing else, whoever is
  // home. No smartness at all: no preheating, no weather offset, no sun, no price shifting, no open-window rule and no power
  // guard (the room is not a load the guard may lower). What is left is the user's own: a temperature set by hand and the
  // room's minimum and maximum. A mode chosen on the room (Home, Away, Holiday, Boost) still wins for its hours, as it does
  // over every rule. The presence reasons are not shown.
  if (zone.rule.type === 'always' && !chipActive) {
    always = true;
    zoneMode = 'home';
    state = 'always';
    reasons.length = 0;
    reasons.push({ code: 'rule.always' });
    headline = 0;
  } else if (ctx.modeOverride && chipActive) {
    if (ctx.modeOverride.mode === 'boost') {
      boost = true;
      zoneMode = 'home';
      state = 'boost';
      reasons.push({ code: 'override.boost', params: { until: formatWhen(ctx.modeOverride.until, ctx.now, tz) } });
    } else {
      zoneMode = ctx.modeOverride.mode;
      state = zoneMode;
      reasons.push({ code: 'override.mode', params: { mode: zoneMode, until: formatWhen(ctx.modeOverride.until, ctx.now, tz) } });
    }
    headline = reasons.length - 1;
  }

  // base setpoint: the Home calendar of the hour, lowered by the away level. The short level is also limited by how fast the
  // room can come back: when nobody has said when they are home again there is no preheat, and a room that is set back
  // further than it can recover within a few hours is cold when people walk in (a water floor most of all).
  const steps: CalcStep[] = [];
  const homeNow = sp('home');
  // the weather offset of the moment: used in step 4, and in everything that looks ahead to a Home temperature (how deep the
  // room may be set back, when a preheat must start, whether it is done), because the room is heated to Home plus the offset
  const outdoorForWeather = ctx.outdoor.stale ? null : ctx.outdoor.temp;
  let weatherOffset = 0;
  if (outdoorForWeather !== null) {
    weatherOffset = curveOffset(ctx.config.climate.curve, outdoorForWeather);
    if (ctx.config.climate.seasonEnabled) weatherOffset += seasonOffset(ctx.outdoor.avg7);
    weatherOffset = Math.max(-3, Math.min(1.5, weatherOffset));
  }

  // Holiday is a fixed temperature, not a setback: over a long stay away the room is held still instead of following the
  // calendar up and down each day, and the arrival date (or the first person home) brings it back up
  const holiday = !boost && !always && zoneMode === 'holiday';
  let setback = !boost && !always && (zoneMode === 'away' || zoneMode === 'trip') ? Math.abs(zone.setpoints[zoneMode]) : 0;
  let limitedFrom: number | null = null;
  if (zoneMode === 'away' && setback > 0 && !chipActive && relevantArrival(ctx) === null) {
    const room = maxSetbackC(zone, homeNow + weatherOffset, ctx.outdoor.stale ? null : ctx.outdoor.temp, ctx.thermal);
    if (setback > room) {
      limitedFrom = setback;
      setback = room;
    }
  }
  let target = boost ? homeNow + 1 : holiday ? zone.setpoints.holiday : homeNow - setback;
  reasons.push({ code: 'base', params: { target: r1(target), hour, mode: zoneMode } });
  // today follows another day's calendar (a holiday at home on a weekday): said, unless the room is at its fixed Holiday temperature
  const swappedDay = days?.[dateKey(nowParts)];
  if (swappedDay !== undefined && swappedDay !== nowParts.weekday && !holiday) reasons.push({ code: 'calendar.day', params: { day: swappedDay } });
  if (holiday) {
    steps.push({ kind: 'set', value: r1(target), code: 'base', params: { mode: 'holiday', hour } });
  } else if (boost) {
    steps.push({ kind: 'set', value: r1(homeNow), code: 'base', params: { mode: 'home', hour } });
    steps.push({ kind: 'add', value: 1, code: 'boost' });
  } else if (setback > 0.05) {
    steps.push({ kind: 'set', value: r1(homeNow), code: 'base', params: { mode: 'home', hour } });
    const idle = resolved.reasons[0]?.code === 'rule.micro.idle' || resolved.reasons[0]?.code === 'rule.micro.never';
    steps.push({ kind: 'add', value: r1(-setback), code: idle ? 'setback.nomotion' : 'setback', params: { mode: zoneMode } });
    if (limitedFrom !== null) reasons.push({ code: 'setback.limited', params: { mode: zoneMode, wanted: r1(limitedFrom), offset: r1(setback) } });
  } else {
    // the plan is named after what decided it: "Motion plan" instead of "Home plan" for a motion room, so the
    // reason for the plan need not be repeated
    const cause = resolved.reasons[0]?.code;
    const code = always ? 'base.always' : cause === 'rule.micro.active' || cause === 'rule.micro.recent' ? 'base.motion' : cause === 'rule.micro.idle' || cause === 'rule.micro.never' ? 'base.nomotion' : 'base';
    steps.push({ kind: 'set', value: r1(target), code, params: { mode: zoneMode, hour } });
  }

  // what a preheat aims at: the wanted Home temperature with the weather offset (step 4 adds it to a preheating room), within
  // the room's minimum and maximum
  const aimOf = (wanted: number) => Math.min(zone.maxTemp, Math.max(zone.minTemp, wanted + weatherOffset));
  const sun = ctx.solarKw ? { solar: ctx.solarKw, nowMs: now } : undefined;
  const outdoorNow = ctx.outdoor.stale ? null : ctx.outdoor.temp;
  // A preheat that has started is kept until its time (see PreheatHold), so it does not switch off and on as the lead time
  // shrinks. But each round it is worked out again from the room's temperature now, and it is let go when the room is ahead:
  // when the room model says the preheat need not start for more than an hour yet. That covers a room that is warm long
  // before its time (it would sit at the comfort temperature for hours) and a preheat that started too early (a colder room
  // in the night, a bigger step, the outdoor temperature missing for a while), which would otherwise heat for hours until
  // its time. The room coasts and the preheat starts again when the model says. In the last hour it is always kept, so the
  // room does not dip just before the time.
  const aheadOfTime = (wanted: number, until: number) =>
    ctx.roomTemp !== null && until - now > HOLD_UNTIL_LAST_MS && now < until - preheatLeadMs(zone, ctx.roomTemp, aimOf(wanted), outdoorNow, ctx.thermal, sun) - HOLD_SLACK_MS;
  // a new preheat records where it starts and what the model says it takes, so the room can learn how right that was; a
  // preheat that is kept carries what it started with
  const newHold = (kind: PreheatHold['kind'], until: number, wanted: number, current: number): PreheatHold => {
    const before = ctx.preheatHold;
    const same = before && before.kind === kind && before.until === until && Math.abs(before.wanted - r1(wanted)) < 0.05 && before.startedAt !== undefined;
    const aim = r1(aimOf(wanted));
    if (same) return { ...before, kind, until, wanted: r1(wanted), aim };
    return { kind, until, wanted: r1(wanted), startedAt: now, fromTemp: current, modelHours: Math.round(preheatModelHours(zone, current, aim, outdoorNow, ctx.thermal, sun) * 100) / 100, aim };
  };

  // 3. preheat
  let hold: PreheatHold | null = null;
  if (!chipActive && zoneMode !== 'home') {
    const arrival = relevantArrival(ctx, zoneMode === 'holiday');
    if (arrival !== null) {
      const homeTarget = sp('home', arrival); // the table that applies on the arrival day
      const current = ctx.roomTemp ?? target;
      const lead = preheatLeadMs(zone, current, aimOf(homeTarget), outdoorNow, ctx.thermal, sun);
      // once started, the preheat is kept until the arrival: the lead time shrinks as the room warms, and a room that warms
      // faster than the model says would otherwise switch off and on again
      const kept = ctx.preheatHold?.kind === 'arrival' && ctx.preheatHold.until === arrival && Math.abs(ctx.preheatHold.wanted - homeTarget) < 0.05 && !aheadOfTime(homeTarget, arrival);
      if ((lead > 0 && now >= arrival - lead) || kept) {
        hold = newHold('arrival', arrival, homeTarget, current);
        target = homeTarget;
        steps.push({ kind: 'set', value: r1(target), code: 'preheat', params: { time: formatWhen(arrival, ctx.now, tz) } });
        state = 'preheat';
        reasons.push({ code: 'preheat', params: { time: formatWhen(arrival, ctx.now, tz) } });
        headline = reasons.length - 1;
      } else if (lead > 0) {
        // the room waits for its time: say when that is (to the nearest five minutes), so a room that does nothing is not a mystery
        const from = Math.round((arrival - lead) / 300000) * 300000;
        reasons.push({ code: 'preheat.waiting', params: { from: formatWhen(from, ctx.now, tz), time: formatWhen(arrival, ctx.now, tz) } });
      }
    }
  }

  // 3b. the table is a time to BE warm, not a time to start heating: when a later hour of the Home table asks for a
  // higher temperature, start early enough (room model) for the room to reach it at that hour
  if (zoneMode === 'home' && !boost && !always && state !== 'preheat') {
    const startOfHour = now - (localParts(now, tz).minute * 60000 + (now % 60000));
    const current = ctx.roomTemp ?? target;
    let best: { at: number; wanted: number } | null = null;
    for (let i = 1; i <= 12; i++) {
      const boundary = startOfHour + i * 3600000;
      const wanted = homeAt(boundary);
      if (wanted <= target + 0.2 || (best && wanted <= best.wanted)) continue;
      const lead = preheatLeadMs(zone, current, aimOf(wanted), outdoorNow, ctx.thermal, sun);
      if (lead > 0 && now >= boundary - lead) best = { at: boundary, wanted };
    }
    // a preheat that has started is kept until the table steps up (see PreheatHold), as long as the table still asks for it
    // and the room is not warm long before that
    const kept = ctx.preheatHold;
    if (!best && kept && kept.kind === 'plan' && kept.until > now && kept.wanted > target + 0.2 && homeAt(kept.until) >= kept.wanted - 0.05 && !aheadOfTime(kept.wanted, kept.until)) {
      best = { at: kept.until, wanted: kept.wanted };
    }
    if (best) {
      hold = newHold('plan', best.at, best.wanted, current);
      target = best.wanted;
      state = 'preheat';
      const time = formatWhen(best.at, ctx.now, tz);
      steps.push({ kind: 'set', value: r1(target), code: 'preheat.plan', params: { time } });
      reasons.push({ code: 'preheat.plan', params: { time } });
      headline = reasons.length - 1;
    }
  }

  // 4. weather compensation (only for Home and preheating: not for the away levels, boost, always on)
  if ((state === 'home' || state === 'preheat') && !boost && !always) {
    const outdoor = outdoorForWeather;
    const offset = weatherOffset;
    if (outdoor !== null) {
      if (Math.abs(offset) >= 0.1) {
        target += offset;
        steps.push({ kind: 'add', value: r1(offset), code: offset > 0 ? 'weather.cold' : 'weather.mild', params: { temp: r1(outdoor) } });
        reasons.push({ code: 'weather.offset', params: { temp: r1(outdoor), offset: r1(offset) } });
      }
    }
  }

  // 4a. the sun: when the forecast and what the room has learned say sunshine will lift it above the target within a few
  // hours, the heat is not needed now, so the target is lowered by that much (at most 1 °C) and the sun does the work
  let sunDrop = 0;
  if (ctx.solarKw && ctx.thermal && ctx.thermal.S > 0 && ctx.roomTemp !== null && state === 'home' && !boost) {
    const tout = ctx.outdoor.stale ? 5 : ctx.outdoor.temp ?? 5;
    const horizon = sunHorizonHours(ctx.thermal.coastHours);
    const peak = freeRunPeak(ctx.thermal, ctx.roomTemp, tout, now, horizon, ctx.solarKw);
    // only what the sun adds counts: a room that is already warm (in the evening, after the sun has set) peaks at its own
    // temperature without any sun, and that is not "sun on the way"
    const sunLift = peak - freeRunPeak(ctx.thermal, ctx.roomTemp, tout, now, horizon, () => 0);
    const drop = Math.min(1, Math.round((peak - target - 0.2) * 10) / 10, Math.round(sunLift * 10) / 10, Math.max(0, target - zone.minTemp));
    if (drop >= ((ctx.sunDropBefore ?? 0) > 0 ? SUN_DROP_KEEP : SUN_DROP_START)) {
      sunDrop = drop;
      target -= drop;
      steps.push({ kind: 'add', value: r1(-drop), code: 'sun', params: { peak: r1(peak) } });
      reasons.push({ code: 'sun.coast', params: { peak: r1(peak), drop: r1(drop) } });
      headline = reasons.length - 1;
    }
  }

  // 4b. price shifting, automatic for rooms that keep their heat (8 h or more to lose 2 °C, learned or the starting value
  // of the heating type): store heat when power is cheap and coast when it is expensive (home/preheat rooms only). It is
  // always explained as the reason for the change.
  const coastHours = (ctx.thermal ?? zoneThermal(zone)).coastHours;
  if (ctx.price && !always && coastHours >= STORES_HEAT_COAST_HOURS && ctx.price.level && (state === 'home' || state === 'preheat')) {
    if (ctx.price.level === 'cheap' && ctx.price.maxOverheatC > 0) {
      const room = Math.max(0, zone.maxTemp - target);
      const add = Math.min(ctx.price.maxOverheatC, room);
      if (add >= 0.1) {
        target += add;
        steps.push({ kind: 'add', value: r1(add), code: 'price.cheap', params: { price: ctx.price.nokPerKwh === null ? '–' : r1(ctx.price.nokPerKwh) } });
        reasons.push({ code: 'price.cheap', params: { price: ctx.price.nokPerKwh === null ? '–' : r1(ctx.price.nokPerKwh), offset: r1(add) } });
        headline = reasons.length - 1;
      }
    } else if (ctx.price.level === 'expensive' && ctx.price.coastDropC > 0 && coastHours >= 4) {
      const warmEnough = ctx.roomTemp === null || ctx.roomTemp >= target - 0.3;
      const maxCoastMin = Math.min(180, coastHours * 0.4 * 60);
      if (warmEnough && ctx.price.coastMinutes < maxCoastMin) {
        const drop = Math.min(ctx.price.coastDropC, Math.max(0, target - zone.minTemp));
        if (drop >= 0.1) {
          target -= drop;
          steps.push({ kind: 'add', value: r1(-drop), code: 'price.expensive', params: { price: ctx.price.nokPerKwh === null ? '–' : r1(ctx.price.nokPerKwh) } });
          reasons.push({ code: 'price.expensive', params: { price: ctx.price.nokPerKwh === null ? '–' : r1(ctx.price.nokPerKwh), offset: r1(-drop) } });
          headline = reasons.length - 1;
        }
      }
    }
  }

  // 6. window (not for Always on, and not on Holiday: Holiday is the Holiday temperature all the time)
  if (ctx.windowActive && !always && !holiday) {
    const dropParams: Record<string, number> = ctx.windowKind === 'drop' && ctx.windowDrop ? { drop: ctx.windowDrop.dropC, min: ctx.windowDrop.minutes } : {};
    const ws = zone.windowSetpoint ?? ctx.config.windows.setpoint;
    if (target > ws) {
      target = ws;
      steps.push({ kind: 'set', value: r1(ws), code: ctx.windowKind === 'drop' ? 'window.drop' : 'window.open', params: { ...dropParams, since: ctx.windowSince ? formatWhen(ctx.windowSince, ctx.now, tz) : '–' } });
    }
    state = 'window';
    reasons.push({ code: ctx.windowKind === 'drop' ? 'window.drop' : 'window.open', params: { since: ctx.windowSince ? formatWhen(ctx.windowSince, ctx.now, tz) : '–', target: r1(target), ...dropParams } });
    headline = reasons.length - 1;
  }

  // 6b. capacity shed: bounded drop to stay under the monthly limit (never for an open window, Holiday, boost, Always on or a
  // temperature set by hand, which wins over it anyway)
  const unshedTarget = target;
  const manualActive = !!ctx.manualTarget && ctx.manualTarget.until > now && !holiday;
  const shedExempt = state === 'window' || state === 'holiday' || boost || always || manualActive;
  if (ctx.shed && !shedExempt) {
    const lowered = Math.max(zone.minTemp, target - ctx.shed.dropC);
    if (lowered < target - 0.05) {
      target = lowered;
      steps.push({ kind: 'add', value: r1(lowered - unshedTarget), code: 'shed' });
      state = 'shed';
      reasons.push({ code: 'shed.capacity', params: { kw: r1(ctx.shed.projectedKw), limit: r1(ctx.shed.limitKw), drop: r1(unshedTarget - lowered) } });
      headline = reasons.length - 1;
    }
  }

  // 7. manual target beats everything but the clamp; not on Holiday, which holds the Holiday temperature whatever is turned
  if (ctx.manualTarget && ctx.manualTarget.until > now && !holiday) {
    target = ctx.manualTarget.target;
    steps.push({ kind: 'set', value: r1(target), code: 'manual' });
    state = 'manual';
    reasons.push({ code: 'manual.target', params: { target: r1(target), until: formatWhen(ctx.manualTarget.until, ctx.now, tz) } });
    headline = reasons.length - 1;
  }

  // 8. clamp (the house's lowest temperature when that is above the room's own minimum)
  if (target < zone.minTemp) {
    target = zone.minTemp;
    const code = zone.minTemp > ctx.zone.minTemp ? 'clamp.houseMin' : 'clamp.min';
    steps.push({ kind: 'set', value: r1(target), code });
    reasons.push({ code, params: { min: zone.minTemp } });
  } else if (target > zone.maxTemp) {
    target = zone.maxTemp;
    steps.push({ kind: 'set', value: r1(target), code: 'clamp.max' });
    reasons.push({ code: 'clamp.max', params: { max: zone.maxTemp } });
  }

  // 9. valve exercise: a water-heated room whose heat has not been on for days gets its valve opened for a few minutes, above
  // the room maximum on purpose (the room does not get there in 15 minutes); never against an open window or a hand-set value.
  // It runs on Holiday too: a summer holiday is when a valve stands still longest
  const ex = ctx.valveExercise;
  if (ex && ex.until > now && state !== 'window' && state !== 'manual' && target < ex.target) {
    target = ex.target;
    steps.push({ kind: 'set', value: r1(target), code: 'valveExercise' });
    reasons.push({ code: 'valve.exercise', params: { days: ex.days, until: formatWhen(ex.until, now, tz) } });
    headline = reasons.length - 1;
  }

  // an open window or a temperature set by hand ends the preheat; the power limit only pauses it
  const keep = hold !== null && state !== 'window' && state !== 'manual' ? hold : null;
  return { target: r1(target), steps, state, zoneMode, reasons, warnings, unshedTarget: r1(Math.min(zone.maxTemp, Math.max(zone.minTemp, unshedTarget))), headline, preheatHold: keep, shedExempt, sunDrop };
}
