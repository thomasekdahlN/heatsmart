import { describe, expect, it } from 'vitest';
import { defaultCalendars, defaultSetpoints } from '../lib/config';
import { evaluateZone } from '../lib/engine/pipeline';
import { renderDecision, renderReason } from '../lib/Reasons';
import { formatWhen } from '../lib/time';
import { at, ctx, person, TZ } from './helpers/ctx';

const hours = (v: number) => v * 3600000;

describe('pipeline: base and presence', () => {
  it('uses the home setpoint when the house is home', () => {
    const d = evaluateZone(ctx());
    expect(d).toMatchObject({ target: 21, state: 'home' });
  });

  it('uses the night setpoint at night', () => {
    expect(evaluateZone(ctx({ now: at(2026, 1, 14, 2, 0) })).target).toBe(19);
  });

  it('follows the house into away and holiday', () => {
    expect(evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'persons' } }))).toMatchObject({ target: 20, state: 'away' });
    expect(evaluateZone(ctx({ house: { mode: 'holiday', since: 1, source: 'persons' } }))).toMatchObject({ target: 16, state: 'holiday' });
  });

  it('person-bound room is held at holiday while the child is away long enough', () => {
    const zone = { rule: { type: 'people' as const, personIds: ['kid'] } };
    const d = evaluateZone(ctx({ persons: [person('dad'), person('kid', 'holiday')] }, zone));
    expect(d).toMatchObject({ state: 'holiday', target: 16 });
    expect(d.reasons[0].code).toBe('rule.people.notHome');
  });

  it('a room for several people names only who made it change, not who has been away all along', () => {
    const zone = { rule: { type: 'people' as const, personIds: ['Thomas', 'Hanne'] } };
    const now = at(2026, 1, 14, 12, 0);
    const d = evaluateZone(ctx({ now, persons: [person('Thomas', 'away', now - 10 * 60000), person('Hanne', 'holiday', now - 3 * 86400000)] }, zone));
    expect(d.state).toBe('away');
    expect(d.reasons[0].params?.names).toBe('Thomas');
    const both = evaluateZone(ctx({ now, persons: [person('Thomas', 'away', now - 10 * 60000), person('Hanne', 'away', now - 5 * 3600000)] }, zone));
    expect(both.reasons[0].params?.names).toBe('Thomas'); // Hanne left hours ago; Thomas leaving is what changed it
  });

  it('person-bound room heats when the person is home even if others are not', () => {
    const zone = { rule: { type: 'people' as const, personIds: ['kid'] } };
    const d = evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'persons' }, persons: [person('dad', 'away'), person('kid')] }, zone));
    expect(d.state).toBe('home');
  });

  it('the people rule is Home when any of the chosen people is home, otherwise Away', () => {
    const zone = { rule: { type: 'people' as const, personIds: ['a', 'b'] } };
    expect(evaluateZone(ctx({ persons: [person('a'), person('b', 'away')] }, zone))).toMatchObject({ state: 'home' });
    expect(evaluateZone(ctx({ persons: [person('a', 'away'), person('b', 'away')] }, zone))).toMatchObject({ state: 'away' });
  });

  it('minPeople needs at least N home', () => {
    const zone = { rule: { type: 'minPeople' as const, min: 2 } };
    expect(evaluateZone(ctx({ persons: [person('a'), person('b', 'away')] }, zone))).toMatchObject({ state: 'away' });
    expect(evaluateZone(ctx({ persons: [person('a'), person('b')] }, zone))).toMatchObject({ state: 'home' });
  });

  it('says "at least N are home" for a room that needs several people, and how many are missing when it does not', () => {
    const zone = { rule: { type: 'minPeople' as const, min: 2 } };
    const ok = evaluateZone(ctx({ persons: [person('a'), person('b')] }, zone));
    expect(renderReason('no', ok.reasons[0])).toBe('Minst 2 er hjemme');
    expect(renderReason('en', ok.reasons[0])).toBe('At least 2 are home');
    const low = evaluateZone(ctx({ persons: [person('a'), person('b', 'away')] }, zone));
    expect(renderReason('no', low.reasons[0])).toBe('Bare 1 er hjemme, minst 2 trengs');
    expect(renderReason('en', low.reasons[0])).toBe('Only 1 home, at least 2 needed');
  });

  it('motion rule: Home only with motion, otherwise Away, Holiday when nobody has been home for long - and it says so', () => {
    const zone = { rule: { type: 'micro' as const, holdMinutes: 20 } }; // also a slow water-floor room
    const now = at(2026, 1, 14, 12);
    const live = evaluateZone(ctx({ motion: { active: true, lastAt: now } }, zone));
    expect(live).toMatchObject({ state: 'home' });
    expect(live.reasons[0].code).toBe('rule.micro.active');
    // the explanation is about motion only, never about who is home
    for (const d of [live, evaluateZone(ctx({ motion: { active: false, lastAt: null } }, zone))]) expect(d.reasons.map((r) => r.code)).not.toContain('rule.house');
    const recent = evaluateZone(ctx({ motion: { active: false, lastAt: now - 10 * 60000 } }, zone));
    expect(recent.state).toBe('home');
    expect(recent.reasons[0]).toMatchObject({ code: 'rule.micro.recent', params: { min: 10, hold: 20 } });
    const idle = evaluateZone(ctx({ motion: { active: false, lastAt: now - 30 * 60000 } }, zone));
    expect(idle.state).toBe('away');
    expect(idle.reasons[0]).toMatchObject({ code: 'rule.micro.idle', params: { min: 30 } });
    expect(evaluateZone(ctx({ motion: { active: false, lastAt: null } }, zone)).reasons[0].code).toBe('rule.micro.never');
    // the house being occupied does not matter, unless the room is told to follow it
    expect(evaluateZone(ctx({ house: { mode: 'home', since: 1, source: 'persons' }, motion: { active: false, lastAt: null } }, zone)).state).toBe('away');
    // motion never overrides an empty house: it is a false trigger and the room follows the house
    const empty = evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'persons' }, motion: { active: true, lastAt: now } }, zone));
    expect(empty).toMatchObject({ state: 'away', target: 20 });
    expect(empty.reasons[0].code).toBe('rule.micro.nobody');
    // holiday wins over motion
    const holiday = evaluateZone(ctx({ house: { mode: 'holiday', since: 1, source: 'persons' }, motion: { active: true, lastAt: now } }, zone));
    expect(holiday).toMatchObject({ state: 'holiday', target: 16 });
    expect(holiday.reasons[0].code).toBe('rule.micro.holiday');
  });
});

describe('pipeline: overrides', () => {
  const now = at(2026, 1, 14, 12);
  it('chip override replaces the zone mode', () => {
    const d = evaluateZone(ctx({ modeOverride: { mode: 'away', until: now + hours(1) } }));
    expect(d).toMatchObject({ state: 'away', target: 20 });
    expect(d.reasons[d.headline].code).toBe('override.mode');
  });
  it('expired override is ignored', () => {
    expect(evaluateZone(ctx({ modeOverride: { mode: 'away', until: now - 1 } })).state).toBe('home');
  });
  it('boost is home +1', () => {
    expect(evaluateZone(ctx({ modeOverride: { mode: 'boost', until: now + hours(1) } }))).toMatchObject({ state: 'boost', target: 22 });
  });
  it('manual target wins over window, but is clamped', () => {
    const d = evaluateZone(ctx({ windowActive: true, manualTarget: { target: 23, until: now + hours(1) } }));
    expect(d).toMatchObject({ state: 'manual', target: 23 });
    expect(evaluateZone(ctx({ manualTarget: { target: 40, until: now + hours(1) } })).target).toBe(26);
    expect(evaluateZone(ctx({ manualTarget: { target: 2, until: now + hours(1) } })).target).toBe(10);
  });
});

describe('pipeline: window', () => {
  it('open window lowers to the window setpoint', () => {
    const d = evaluateZone(ctx({ windowActive: true, windowSince: at(2026, 1, 14, 11, 50) }));
    expect(d).toMatchObject({ state: 'window', target: 12 });
  });
  it('room window setpoint overrides the global one', () => {
    expect(evaluateZone(ctx({ windowActive: true }, { windowSetpoint: 15 })).target).toBe(15);
  });
  it('window never raises the target', () => {
    const d = evaluateZone(ctx({ windowActive: true }, { windowSetpoint: 25 }));
    expect(d.target).toBeLessThan(25);
  });
  it('an open window does not move a room on Holiday: it stays at the Holiday temperature', () => {
    const d = evaluateZone(ctx({ windowActive: true, house: { mode: 'holiday', since: 1, source: 'persons' } }, { minTemp: 10 }));
    expect(d).toMatchObject({ state: 'holiday', target: 16 });
  });
});

describe('pipeline: weather', () => {
  const curve = [
    { t: -10, offset: 1 },
    { t: 0, offset: 0 },
    { t: 15, offset: -1.5 },
  ];
  it('applies the outdoor curve', () => {
    const c = ctx({ outdoor: { temp: 15, avg7: null, stale: false } });
    c.config = { ...c.config, climate: { ...c.config.climate, curve, seasonEnabled: false } };
    expect(evaluateZone(c).target).toBe(19.5);
  });
  it('explains the temperature as a sum: plan, weather, result', () => {
    const c = ctx({ outdoor: { temp: 6, avg7: null, stale: false } });
    c.config = { ...c.config, climate: { ...c.config.climate, curve, seasonEnabled: false } };
    const d = evaluateZone(c);
    expect(d.target).toBe(20.4);
    expect(d.steps).toEqual([
      { kind: 'set', value: 21, code: 'base', params: { mode: 'home', hour: 12 } },
      { kind: 'add', value: -0.6, code: 'weather.mild', params: { temp: 6 } },
    ]);
    expect(renderDecision('en', d).formula).toBe('Plan 21° − 0.6° (mild weather) = 20.4°C');
    expect(renderDecision('no', d).formula).toBe('Plan 21° − 0,6° (mildt vær) = 20,4°C');
    const lines = renderDecision('no', d).calc;
    expect(lines).toEqual(['Hjemme-plan kl. 12: 21°C', 'Mildt ute (6°C) senker: −0,6°', 'Resultat: 20,4°C']);
    // the plan and the weather are in the sum, not repeated among the reasons
    expect(renderDecision('no', d).full.join(' ')).not.toMatch(/Plan:|Ute /);
    // nothing added to the plan: no sum to show
    expect(renderDecision('no', evaluateZone(ctx())).formula).toBeNull();
  });
  it('ignores a stale outdoor sensor', () => {
    const c = ctx({ outdoor: { temp: 15, avg7: null, stale: true } });
    c.config = { ...c.config, climate: { ...c.config.climate, curve } };
    expect(evaluateZone(c).target).toBe(21);
  });
  it('does not touch the away levels', () => {
    for (const [mode, target] of [['away', 20], ['trip', 19], ['holiday', 16]] as const) {
      // a quick room, so the short level is not limited by how fast it gets back to Home plus the (cold) weather offset
      const c = ctx({ outdoor: { temp: 15, avg7: null, stale: false }, house: { mode, since: 1, source: 'persons' } }, { heatingType: 'panel' });
      c.config = { ...c.config, climate: { ...c.config.climate, curve } };
      expect(evaluateZone(c).target).toBe(target);
      c.outdoor = { temp: -15, avg7: null, stale: false };
      expect(evaluateZone(c).target).toBe(target);
    }
  });
});

describe('pipeline: preheat', () => {
  const now = at(2026, 1, 14, 12);
  const away = { mode: 'away' as const, since: 1, source: 'persons' as const };
  it('starts heating when the lead time is reached', () => {
    // hydronic/high: 5 h per 2 °C; 3 °C gap → 7.5 h + 15 min
    const arrival = now + hours(5);
    const d = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 18 }));
    expect(d).toMatchObject({ state: 'preheat', target: 21 });
  });
  it('waits when the arrival is far away', () => {
    const arrival = now + hours(30);
    const d = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 18 }));
    expect(d.state).toBe('away');
  });
  it('says when the preheat starts while the room waits, and not once it has started or when the room is warm already', () => {
    const arrival = now + hours(30);
    const waiting = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 18 }));
    const w = waiting.reasons.find((r) => r.code === 'preheat.waiting');
    expect(w).toBeTruthy();
    // the time it names is when the room does start: a quarter of an hour later it preheats, half an hour earlier it still waits
    const [hh, mm] = String(w?.params?.from).split(':').map(Number);
    const startMs = at(2026, 1, 15, hh, mm);
    const run = (nowMs: number) => evaluateZone(ctx({ now: nowMs, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 18 }));
    expect(run(startMs + 15 * 60000).state).toBe('preheat');
    expect(run(startMs - 30 * 60000).state).toBe('away');
    expect(w?.params?.time).toBe(formatWhen(arrival, now, TZ));
    expect(renderDecision('no', waiting).short).toMatch(/Forvarmer fra kl\. .* til ankomst kl\./);
    expect(renderDecision('en', waiting).full.join(' ')).toMatch(/Preheating starts at/);
    // started: the preheat reason replaces it
    const started = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: now + hours(5) }, roomTemp: 18 }));
    expect(started.reasons.some((r) => r.code === 'preheat.waiting')).toBe(false);
    // a room that is warm already has nothing to wait for
    const warm = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 21 }));
    expect(warm.reasons.some((r) => r.code === 'preheat.waiting')).toBe(false);
  });
  it('flow-provided arrival works without a schedule', () => {
    const d = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], arrivalOverride: now + hours(1), roomTemp: 17 }));
    expect(d.state).toBe('preheat');
  });
  it('person-bound rooms use their own persons only', () => {
    const zone = { rule: { type: 'people' as const, personIds: ['kid'] } };
    const c = ctx({ house: away, persons: [person('dad', 'away'), person('kid', 'holiday')], nextArrivals: { dad: now + hours(1), kid: now + hours(40) }, roomTemp: 18 }, zone);
    expect(evaluateZone(c).state).toBe('holiday');
  });
});

describe('pipeline: warnings', () => {
  it('flags a stale room temperature', () => {
    const d = evaluateZone(ctx({ roomTempAgeHours: 20 }));
    expect(d.warnings.map((w) => w.code)).toContain('warn.tempStale');
  });
});

describe('pipeline: the table is a time to be warm', () => {
  const wednesday = (h: number, mi = 0) => at(2026, 1, 14, h, mi);
  it('starts heating early so the room is at the wanted temperature when the table steps up', () => {
    // night 19 °C, 21 °C from 06:00: a cold room has to start well before 06:00
    const early = evaluateZone(ctx({ now: wednesday(4, 30), roomTemp: 18.5 }));
    expect(early).toMatchObject({ state: 'preheat', target: 21 });
    expect(early.reasons.some((r) => r.code === 'preheat.plan' && r.params?.time === '06:00')).toBe(true);
    expect(early.steps.map((s) => s.code)).toEqual(['base', 'preheat.plan']);
    expect(renderDecision('no', early).short).toContain('Forvarmer til komforttemperaturen kl. 06:00');
  });
  it('does not start earlier than needed, and not when the room is already warm', () => {
    expect(evaluateZone(ctx({ now: wednesday(0, 30), roomTemp: 19 }))).toMatchObject({ state: 'home', target: 19 });
    expect(evaluateZone(ctx({ now: wednesday(5, 30), roomTemp: 21 }))).toMatchObject({ state: 'home', target: 19 });
  });
  it('a slow room starts earlier than a fast one', () => {
    const slow = evaluateZone(ctx({ now: wednesday(2), roomTemp: 18 }, { heatingType: 'hydronic' }));
    const fast = evaluateZone(ctx({ now: wednesday(2), roomTemp: 18 }, { heatingType: 'electricLight' }));
    expect(slow.state).toBe('preheat');
    expect(fast.state).toBe('home');
  });
  it('leaves away, holiday and boost alone', () => {
    expect(evaluateZone(ctx({ now: wednesday(4, 30), roomTemp: 15, house: { mode: 'away', since: 1, source: 'persons' } })).state).toBe('away');
    expect(evaluateZone(ctx({ now: wednesday(4, 30), roomTemp: 15, modeOverride: { mode: 'boost', until: wednesday(8) } })).state).toBe('boost');
  });
});

describe('pipeline: a preheat that has started is kept until its time', () => {
  const wednesday = (h: number, mi = 0) => at(2026, 1, 14, h, mi);
  const away = { mode: 'away' as const, since: 1, source: 'persons' as const };

  it('does not switch off and on again when the room warms faster than the model says', () => {
    const started = evaluateZone(ctx({ now: wednesday(4, 30), roomTemp: 18.5 }));
    expect(started).toMatchObject({ state: 'preheat', target: 21 });
    expect(started.preheatHold).toMatchObject({ kind: 'plan', until: wednesday(6), wanted: 21, startedAt: wednesday(4, 30), fromTemp: 18.5, aim: 21 });
    expect(started.preheatHold?.modelHours).toBeGreaterThan(1);
    // an hour later the room is nearly there: without the hold the lead time is 0 and the target falls back to the night's 19
    const warm = { now: wednesday(5, 30), roomTemp: 20.9 };
    expect(evaluateZone(ctx(warm))).toMatchObject({ state: 'home', target: 19 });
    const kept = evaluateZone(ctx({ ...warm, preheatHold: started.preheatHold }));
    expect(kept).toMatchObject({ state: 'preheat', target: 21 });
    expect(kept.reasons.some((r) => r.code === 'preheat.plan' && r.params?.time === '06:00')).toBe(true);
    expect(kept.preheatHold).toEqual(started.preheatHold);
  });

  it('is let go when the room is warm more than an hour before its time, and starts again when it is needed', () => {
    const hold = { kind: 'plan' as const, until: wednesday(6), wanted: 21 };
    // warm at 03:00, three hours early (a room that warms much faster than its starting values say): let go, back to the night's 19
    const early = evaluateZone(ctx({ now: wednesday(3), roomTemp: 20.9, preheatHold: hold }));
    expect(early).toMatchObject({ state: 'home', target: 19, preheatHold: null });
    // not warm yet at 03:00: kept
    expect(evaluateZone(ctx({ now: wednesday(3), roomTemp: 19.5, preheatHold: hold }))).toMatchObject({ state: 'preheat', target: 21 });
    // the room has cooled to 18 by 04:30: the room model starts the preheat again for 06:00
    expect(evaluateZone(ctx({ now: wednesday(4, 30), roomTemp: 18.5 }))).toMatchObject({ state: 'preheat', target: 21 });
  });

  it('is let go when it started too early: worked out again from the room now, the start is hours away', () => {
    // started in the night for 06:00 (a colder room, a bigger step); at 01:00 the room is at 19.5 and needs far less than 5 hours
    const hold = { kind: 'plan' as const, until: wednesday(6), wanted: 21, startedAt: wednesday(0), fromTemp: 17, modelHours: 6, aim: 21 };
    const panel = { heatingType: 'panel' as const };
    const early = evaluateZone(ctx({ now: wednesday(1), roomTemp: 19.5, preheatHold: hold }, panel));
    expect(early).toMatchObject({ state: 'home', target: 19, preheatHold: null });
    // the same as a restart (no hold) works out
    expect(evaluateZone(ctx({ now: wednesday(1), roomTemp: 19.5 }, panel))).toMatchObject({ state: 'home', target: 19 });
    // a slow room that is behind is kept: the model says it needs all the time that is left
    const slow = evaluateZone(ctx({ now: wednesday(1), roomTemp: 18, preheatHold: hold }, { heatingType: 'hydronic' }));
    expect(slow).toMatchObject({ state: 'preheat', target: 21 });
    expect(slow.preheatHold).toMatchObject({ startedAt: wednesday(0), fromTemp: 17 });
  });

  it('is kept when the room is only a little ahead, so it does not switch off and on', () => {
    // electric floor: about 1.7 hours for 19.5 → 21; at 04:00 the start would be at about 04:20, less than an hour away
    const hold = { kind: 'plan' as const, until: wednesday(6), wanted: 21 };
    expect(evaluateZone(ctx({ now: wednesday(4), roomTemp: 19.5 }, { heatingType: 'electric' }))).toMatchObject({ state: 'home' });
    expect(evaluateZone(ctx({ now: wednesday(4), roomTemp: 19.5, preheatHold: hold }, { heatingType: 'electric' }))).toMatchObject({ state: 'preheat', target: 21 });
  });

  it('a preheat for an arrival that started too early is let go too, and kept in its last hour', () => {
    const arrival = wednesday(16);
    const base = { house: away, arrivalOverride: arrival };
    const hold = { kind: 'arrival' as const, until: arrival, wanted: 21 };
    expect(evaluateZone(ctx({ ...base, now: wednesday(8), roomTemp: 19.5, preheatHold: hold })).state).toBe('away');
    expect(evaluateZone(ctx({ ...base, now: wednesday(15, 30), roomTemp: 20.9, preheatHold: hold })).state).toBe('preheat');
  });

  it('says which rooms the power guard may not lower: Holiday, an open window, boost, Always on, a temperature set by hand', () => {
    const holiday = { mode: 'holiday' as const, since: 1, source: 'persons' as const };
    expect(evaluateZone(ctx({ now: wednesday(12), roomTemp: 20 })).shedExempt).toBe(false);
    expect(evaluateZone(ctx({ now: wednesday(12), roomTemp: 20, house: away })).shedExempt).toBe(false);
    const inHoliday = evaluateZone(ctx({ now: wednesday(12), roomTemp: 20, house: holiday, shed: { dropC: 2, projectedKw: 9, limitKw: 8 } }));
    expect(inHoliday.shedExempt).toBe(true);
    expect(inHoliday.state).toBe('holiday'); // not lowered
    expect(evaluateZone(ctx({ now: wednesday(12), roomTemp: 20, windowActive: true, windowSince: wednesday(11) })).shedExempt).toBe(true);
    expect(evaluateZone(ctx({ now: wednesday(12), roomTemp: 20, manualTarget: { target: 22, until: wednesday(15) } })).shedExempt).toBe(true);
  });

  it('is let go at the time, and when the table no longer steps up', () => {
    const hold = { kind: 'plan' as const, until: wednesday(6), wanted: 21 };
    expect(evaluateZone(ctx({ now: wednesday(6, 1), roomTemp: 21, preheatHold: hold })).preheatHold).toBeNull();
    expect(evaluateZone(ctx({ now: wednesday(5, 30), roomTemp: 20.9, preheatHold: { ...hold, wanted: 23 } }))).toMatchObject({ state: 'home', target: 19 });
  });

  it('is let go by an open window and a temperature set by hand, and kept through the power limit', () => {
    const hold = { kind: 'plan' as const, until: wednesday(6), wanted: 21 };
    const base = { now: wednesday(5, 30), roomTemp: 20.9, preheatHold: hold };
    expect(evaluateZone(ctx({ ...base, windowActive: true, windowSince: wednesday(5, 20) }))).toMatchObject({ state: 'window', preheatHold: null });
    expect(evaluateZone(ctx({ ...base, manualTarget: { target: 20, until: wednesday(9) } }))).toMatchObject({ state: 'manual', preheatHold: null });
    const shed = evaluateZone(ctx({ ...base, shed: { dropC: 1, projectedKw: 9, limitKw: 8 } }));
    expect(shed.state).toBe('shed');
    expect(shed.preheatHold).toMatchObject(hold);
  });

  it('keeps the preheat for an arrival until the arrival', () => {
    const arrival = wednesday(12) + hours(5);
    const started = evaluateZone(ctx({ house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 18 }));
    expect(started).toMatchObject({ state: 'preheat', target: 21, preheatHold: { kind: 'arrival', until: arrival, wanted: 21 } });
    // in the last hour the room is nearly there: without the hold the lead time is 0 and the room would go back to Away
    const later = { now: arrival - 50 * 60000, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 20.9 };
    expect(evaluateZone(ctx(later)).state).toBe('away');
    expect(evaluateZone(ctx({ ...later, preheatHold: started.preheatHold }))).toMatchObject({ state: 'preheat', target: 21 });
    // warm already two hours before the arrival: let go, the room coasts and the preheat starts again when it is needed
    const early = { ...later, now: arrival - hours(2), preheatHold: started.preheatHold };
    expect(evaluateZone(ctx(early))).toMatchObject({ state: 'away', preheatHold: null });
    // a different arrival time is a different plan
    expect(evaluateZone(ctx({ ...later, nextArrivals: { kid: arrival + hours(2) }, preheatHold: started.preheatHold })).state).toBe('away');
  });
});

describe('pipeline: the why list is compact', () => {
  const micro = { rule: { type: 'micro' as const, holdMinutes: 20 } };
  const now = at(2026, 1, 14, 12);
  it('names the plan after its cause instead of repeating the cause', () => {
    const home = evaluateZone(ctx());
    expect(renderDecision('no', home).full).toEqual([]); // "Hjemme-plan" says it, no "Noen er hjemme"
    expect(renderDecision('no', home).calc[0]).toBe('Hjemme-plan kl. 12: 21°C');
    const motion = evaluateZone(ctx({ motion: { active: true, lastAt: now } }, micro));
    expect(renderDecision('no', motion).calc[0]).toBe('Bevegelse-plan kl. 12: 21°C');
    expect(renderDecision('no', motion).full).toEqual([]); // no "Bevegelse i rommet" at the bottom
    expect(renderDecision('en', motion).calc[0]).toBe('Motion plan at 12:00: 21°C');
    const idle = evaluateZone(ctx({ motion: { active: false, lastAt: null } }, micro));
    expect(renderDecision('no', idle).calc.slice(0, 2)).toEqual(['Hjemme-plan kl. 12: 21°C', 'Borte, ingen bevegelse, senker: −1°']);
    expect(renderDecision('no', idle).calc[2]).toBe('Resultat: 20°C');
    expect(renderDecision('no', idle).full).toEqual([]);
  });
  it('keeps what the plan does not say: who, a manual house mode, a mode set on the room', () => {
    const people = { rule: { type: 'people' as const, personIds: ['kid'] } };
    expect(renderDecision('no', evaluateZone(ctx({ persons: [person('kid')] }, people))).full).toEqual(['kid er hjemme']);
    expect(renderDecision('no', evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'forced' } }))).full).toEqual(['Huset satt manuelt til Borte']);
    expect(renderDecision('no', evaluateZone(ctx({ modeOverride: { mode: 'away', until: now + 3600000 } }))).full.length).toBe(1);
    expect(renderDecision('no', evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'persons' }, motion: { active: true, lastAt: now } }, micro))).full).toEqual(['Ingen er hjemme (bevegelse ignoreres)']);
  });
  it('does not repeat what the sum already says: window, preheating, manual value, power limit', () => {
    const win = renderDecision('no', evaluateZone(ctx({ windowActive: true, windowKind: 'contact', windowSince: now - 600000 })));
    expect(win.full).toEqual([]);
    expect(win.calc.some((l) => l.startsWith('Åpent vindu siden 11:50, begrenset til'))).toBe(true);
    expect(renderDecision('no', evaluateZone(ctx({ manualTarget: { target: 23, until: now + 3600000 } }))).full).toEqual([]);
  });
});

describe('pipeline: weekdays and weekends', () => {
  const weekendZone = () => {
    const weekend = Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 24 ? 22 : 18));
    return { setpoints: { calendars: defaultCalendars(Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 23 ? 21 : 19)), weekend), away: -4, trip: -6, holiday: -9 } };
  };
  it('uses the weekday table Monday to Friday and the weekend table on Saturday and Sunday', () => {
    expect(evaluateZone(ctx({ now: at(2026, 1, 14, 12) }, weekendZone())).target).toBe(21); // Wednesday
    expect(evaluateZone(ctx({ now: at(2026, 1, 16, 12) }, weekendZone())).target).toBe(21); // Friday
    expect(evaluateZone(ctx({ now: at(2026, 1, 17, 12) }, weekendZone())).target).toBe(22); // Saturday
    expect(evaluateZone(ctx({ now: at(2026, 1, 18, 7), roomTemp: 22 }, weekendZone())).target).toBe(18); // Sunday morning (already warm: nothing to preheat)
    expect(evaluateZone(ctx({ now: at(2026, 1, 19, 7) }, weekendZone())).target).toBe(21); // Monday morning
  });
  it('follows extra calendars: a Friday of its own, a calendar without days is not used', () => {
    const zone = weekendZone();
    const calendars = [
      { id: 'weekdays', name: '', days: [1, 2, 4], temps: Array(24).fill(21) },
      { id: 'friday', name: 'Friday', days: [3, 5], temps: Array(24).fill(20) },
      { id: 'weekend', name: '', days: [6, 0], temps: Array(24).fill(22) },
      { id: 'spare', name: '', days: [], temps: Array(24).fill(15) },
    ];
    const z = { setpoints: { ...zone.setpoints, calendars } };
    expect(evaluateZone(ctx({ now: at(2026, 1, 14, 12) }, z)).target).toBe(20); // Wednesday
    expect(evaluateZone(ctx({ now: at(2026, 1, 15, 12) }, z)).target).toBe(21); // Thursday
    expect(evaluateZone(ctx({ now: at(2026, 1, 16, 12) }, z)).target).toBe(20); // Friday
    expect(evaluateZone(ctx({ now: at(2026, 1, 18, 12) }, z)).target).toBe(22); // Sunday
  });
  it('a day that no calendar lists uses the first calendar', () => {
    const z = { setpoints: { ...weekendZone().setpoints, calendars: [{ id: 'a', name: '', days: [6], temps: Array(24).fill(23) }, { id: 'b', name: '', days: [0], temps: Array(24).fill(18) }] } };
    expect(evaluateZone(ctx({ now: at(2026, 1, 14, 12) }, z)).target).toBe(23); // Wednesday: in no calendar
    expect(evaluateZone(ctx({ now: at(2026, 1, 18, 12) }, z)).target).toBe(18);
  });
  it('preheats for the temperature of the arrival day', () => {
    const away = { mode: 'away' as const, since: 1, source: 'persons' as const };
    const now = at(2026, 1, 17, 2); // Saturday night, within the preheat lead time
    const arrival = at(2026, 1, 17, 12); // Saturday noon: weekend table (22)
    const d = evaluateZone(ctx({ now, house: away, persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 15 }, weekendZone()));
    expect(d.state).toBe('preheat');
    expect(d.target).toBe(22);
  });
});


describe('pipeline: Always on (a room rule)', () => {
  const rule = { rule: { type: 'always' as const } };
  const away = { mode: 'away' as const, since: 1, source: 'persons' as const };
  const saturday = at(2026, 1, 17, 12, 0);

  it('follows the Home table whoever is home: away, holiday and nobody', () => {
    for (const mode of ['home', 'away', 'holiday'] as const) {
      expect(evaluateZone(ctx({ house: { mode, since: 1, source: 'persons' } }, rule))).toMatchObject({ target: 21, state: 'always', zoneMode: 'home' });
    }
    expect(evaluateZone(ctx({ house: away, persons: [person('a', 'away'), person('b', 'holiday')] }, rule))).toMatchObject({ target: 21, state: 'always' });
  });

  it('uses the weekday table on weekdays and the weekend table on Saturday and Sunday', () => {
    const setpoints = { calendars: defaultCalendars(Array(24).fill(21), Array(24).fill(23)), away: -4, trip: -6, holiday: -9 };
    const zone = { ...rule, setpoints };
    expect(evaluateZone(ctx({ house: away }, zone)).target).toBe(21);
    expect(evaluateZone(ctx({ house: away, now: saturday }, zone)).target).toBe(23);
    expect(evaluateZone(ctx({ house: away, now: saturday + 24 * 3600000 }, zone)).target).toBe(23); // Sunday
    expect(evaluateZone(ctx({ house: away, now: saturday + 48 * 3600000 }, zone)).target).toBe(21); // Monday
  });

  it('explains itself and is named in the sum instead of "Home plan"', () => {
    const d = evaluateZone(ctx({ house: away }, rule));
    expect(d.reasons[0].code).toBe('rule.always');
    const r = renderDecision('en', d);
    expect(r.short).toBe('Always on: the comfort temperature, whoever is home');
    expect(r.calc[0]).toBe('Always-on plan at 12:00: 21°C');
    expect(renderDecision('no', d).short).toMatch(/^Alltid på/);
  });

  it('has no smartness at all: no price, sun, weather, preheating, open-window rule or power guard', () => {
    const price = { level: 'cheap' as const, nokPerKwh: 0.3, coastMinutes: 0, maxOverheatC: 1, coastDropC: 1 };
    const expensive = { ...price, level: 'expensive' as const };
    const high = { heatingType: 'hydronic' as const };
    expect(evaluateZone(ctx({ price }, high)).target).toBe(22); // Home: stores heat
    expect(evaluateZone(ctx({ price }, { ...high, ...rule })).target).toBe(21); // Always on: does not
    expect(evaluateZone(ctx({ price: expensive }, { ...high, ...rule })).target).toBe(21);
    // weather: a cold day raises Home, not Always on
    const cold = { windows: ctx().config.windows, climate: { ...ctx().config.climate, curve: [{ t: -15, offset: 0.5 }, { t: 0, offset: 0 }] } };
    const frost = { config: cold, outdoor: { temp: -15, avg7: null, stale: false } };
    expect(evaluateZone(ctx(frost)).target).toBe(21.5);
    expect(evaluateZone(ctx(frost, rule)).target).toBe(21);
    // an open window and the power guard: Home is lowered, Always on is not
    const window = { windowActive: true, windowSince: at(2026, 1, 14, 11, 50) };
    expect(evaluateZone(ctx(window))).toMatchObject({ state: 'window', target: 12 });
    expect(evaluateZone(ctx(window, rule))).toMatchObject({ state: 'always', target: 21 });
    const shed = { shed: { dropC: 2, projectedKw: 6, limitKw: 5 } };
    expect(evaluateZone(ctx(shed))).toMatchObject({ state: 'shed', target: 19 });
    expect(evaluateZone(ctx(shed, rule))).toMatchObject({ state: 'always', target: 21 });
    // preheating: at 05:00 the table asks for more at 06:00, a cold room starts early in Home but not in Always on
    const morning = { now: at(2026, 1, 14, 5, 0), roomTemp: 15 };
    expect(evaluateZone(ctx(morning)).state).toBe('preheat');
    expect(evaluateZone(ctx(morning, rule))).toMatchObject({ state: 'always', target: 19 });
    const arriving = { house: away, nextArrivals: { a: at(2026, 1, 14, 7, 0) }, now: at(2026, 1, 14, 6, 0), roomTemp: 14 };
    expect(evaluateZone(ctx(arriving)).state).toBe('preheat'); // an arrival makes an Away room preheat
    expect(evaluateZone(ctx(arriving, rule))).toMatchObject({ state: 'always', target: 21 }); // and just the table
    // nothing is added to the plan: the sum is the table value alone
    const d = evaluateZone(ctx({ ...frost, ...window, ...shed, price }, { ...high, ...rule }));
    expect(d.steps).toHaveLength(1);
    expect(d.target).toBe(21);
  });

  it('is still limited by the room minimum and maximum, and a temperature set by hand wins', () => {
    expect(evaluateZone(ctx({}, { ...rule, setpoints: { calendars: defaultCalendars(Array(24).fill(21)), away: 17, holiday: 12 }, maxTemp: 20 }))).toMatchObject({ target: 20 });
    expect(evaluateZone(ctx({ manualTarget: { target: 23, until: at(2026, 1, 14, 16, 0) } }, rule))).toMatchObject({ state: 'manual', target: 23 });
  });

  it('gives way to a mode chosen on the room for its hours, then returns', () => {
    const until = at(2026, 1, 14, 14, 0);
    expect(evaluateZone(ctx({ house: away, modeOverride: { mode: 'away', until }, now: at(2026, 1, 14, 13, 0) }, rule))).toMatchObject({ state: 'away', target: 20 });
    expect(evaluateZone(ctx({ house: away, modeOverride: { mode: 'away', until }, now: at(2026, 1, 14, 14, 30) }, rule))).toMatchObject({ state: 'always', target: 21 });
  });
});

describe('pipeline: the three away levels', () => {
  const level = (mode: 'away' | 'trip' | 'holiday') => ({ mode, since: 1, source: 'persons' as const });
  const night = at(2026, 1, 14, 2, 0);

  it('lowers the Home calendar of the hour by the level: away -1, trip -2; holiday is a fixed 16', () => {
    expect(evaluateZone(ctx({ house: level('away') }))).toMatchObject({ target: 20, state: 'away' });
    expect(evaluateZone(ctx({ house: level('trip') }))).toMatchObject({ target: 19, state: 'trip' });
    expect(evaluateZone(ctx({ house: level('holiday') }))).toMatchObject({ target: 16, state: 'holiday' });
  });

  it('Away and Trip follow the calendar, so the night stays lower than the day; Holiday holds day and night', () => {
    expect(evaluateZone(ctx({ house: level('trip'), now: night })).target).toBe(17);
    expect(evaluateZone(ctx({ house: level('holiday'), now: night })).target).toBe(16);
    // a Holiday temperature above the night's Home temperature is kept too: it is a temperature, not a setback
    expect(evaluateZone(ctx({ house: level('holiday'), now: night }, { setpoints: { ...defaultSetpoints(), holiday: 19.5 } })).target).toBe(19.5);
    const d = evaluateZone(ctx({ house: level('holiday') }));
    expect(d.steps).toEqual([{ kind: 'set', value: 16, code: 'base', params: { mode: 'holiday', hour: 12 } }]);
  });

  it('shows the sum: the Home plan, what the level takes off, the result', () => {
    const d = evaluateZone(ctx({ house: level('trip') }));
    expect(d.steps).toEqual([
      { kind: 'set', value: 21, code: 'base', params: { mode: 'home', hour: 12 } },
      { kind: 'add', value: -2, code: 'setback', params: { mode: 'trip' } },
    ]);
    expect(renderDecision('en', d).calc).toEqual(['Home plan at 12:00: 21°C', 'Trip lowers: −2°', 'Result: 19°C']);
    expect(renderDecision('en', d).formula).toBe('Plan 21° − 2° (lowered) = 19°C');
  });

  it('a level of 0 keeps the Home temperature', () => {
    const d = evaluateZone(ctx({ house: level('trip') }, { setpoints: { ...defaultSetpoints(), trip: 0 } }));
    expect(d).toMatchObject({ target: 21, state: 'trip' });
  });

  it('holds a room set to Trip on the room for its hours', () => {
    expect(evaluateZone(ctx({ modeOverride: { mode: 'trip', until: at(2026, 1, 14, 14, 0) } }))).toMatchObject({ target: 19, state: 'trip' });
  });

  it('a motion room with nobody home follows the house level', () => {
    const micro = { rule: { type: 'micro' as const, holdMinutes: 20 } };
    expect(evaluateZone(ctx({ house: level('trip'), motion: { active: true, lastAt: at(2026, 1, 14, 12, 0) } }, micro))).toMatchObject({ state: 'trip', target: 19 });
  });

  it('says that an arrival date holds the room at Holiday, in place of who is away', () => {
    const arrival = at(2026, 1, 17, 18, 0);
    const d = evaluateZone(ctx({ house: level('holiday'), arrivalHold: arrival }));
    expect(d).toMatchObject({ state: 'holiday', target: 16 });
    expect(d.reasons[0]).toEqual({ code: 'rule.arrival', params: { time: '17.01 18:00' } });
    expect(renderDecision('en', d).short).toBe('Home again 17.01 18:00: Holiday until then');
    expect(renderDecision('no', d).short).toBe('Hjemme igjen 17.01 18:00: Ferie til da');
    // not when the room is not at Holiday, or the date has passed
    expect(evaluateZone(ctx({ house: level('away'), arrivalHold: arrival })).reasons[0].code).toBe('rule.house');
    expect(evaluateZone(ctx({ house: level('holiday'), arrivalHold: at(2026, 1, 13, 18, 0) })).reasons[0].code).toBe('rule.house');
  });

  describe('the time a room needs to get warm again', () => {
    const deep = { setpoints: { ...defaultSetpoints(), away: -4, trip: -4 } };

    it('limits Away for a slow room (a water floor) when nobody has said when they are back', () => {
      const d = evaluateZone(ctx({ house: level('away'), outdoor: { temp: 0, avg7: null, stale: false } }, deep));
      expect(d.target).toBe(19.5); // within 4 h the floor recovers 1.5 °C, not 4
      expect(d.reasons.find((r) => r.code === 'setback.limited')?.params).toMatchObject({ mode: 'away', wanted: 4, offset: 1.5 });
      expect(renderDecision('en', d).full.join(' ')).toContain('Away: this room warms up too slowly');
    });

    it('lets a quick room (electric) go as deep as it is set', () => {
      const d = evaluateZone(ctx({ house: level('away'), outdoor: { temp: 0, avg7: null, stale: false } }, { ...deep, heatingType: 'electricLight' }));
      expect(d.target).toBe(17);
      expect(d.reasons.some((r) => r.code === 'setback.limited')).toBe(false);
    });

    it('does not limit Away when the arrival is known: the preheat has the room ready', () => {
      const arrival = at(2026, 1, 15, 18, 0); // tomorrow evening: far enough for the preheat not to have started
      const d = evaluateZone(ctx({ house: level('away'), persons: [person('kid', 'away')], nextArrivals: { kid: arrival }, roomTemp: 17 }, deep));
      expect(d.reasons.some((r) => r.code === 'setback.limited')).toBe(false);
      expect(d.target).toBe(17);
    });

    it('does not limit a level chosen on the room, nor Trip and Holiday', () => {
      expect(evaluateZone(ctx({ modeOverride: { mode: 'away', until: at(2026, 1, 14, 14, 0) } }, deep)).target).toBe(17);
      expect(evaluateZone(ctx({ house: level('trip') }, deep)).target).toBe(17);
      expect(evaluateZone(ctx({ house: level('holiday') }, deep)).target).toBe(16);
    });

    it('preheats a room set to the person for the arrival in the weekly plan from any level, Holiday too', () => {
      const arrival = at(2026, 1, 14, 14, 0);
      const d = evaluateZone(ctx({ house: level('holiday'), persons: [person('kid', 'holiday')], nextArrivals: { kid: arrival }, roomTemp: 17 }, { rule: { type: 'people', personIds: ['kid'] } }));
      expect(d.state).toBe('preheat');
      expect(d.target).toBe(21);
      // a room that follows the house stays at its Holiday temperature: the weekly plan does not warm it on Holiday
      const house = evaluateZone(ctx({ house: level('holiday'), persons: [person('kid', 'holiday')], nextArrivals: { kid: arrival }, roomTemp: 17 }));
      expect(house.state).toBe('holiday');
      expect(house.target).toBe(16);
      // but from Trip it does
      expect(evaluateZone(ctx({ house: level('trip'), persons: [person('kid', 'trip')], nextArrivals: { kid: arrival }, roomTemp: 17 })).state).toBe('preheat');
    });
  });
});

describe('pipeline: the house lowest temperature', () => {
  const holiday = { mode: 'holiday' as const, since: 1, source: 'persons' as const };
  const withMin = (min: number | undefined, over: Parameters<typeof ctx>[0] = {}, zone: Parameters<typeof ctx>[1] = {}) => {
    const c = ctx(over, zone);
    c.config = { ...c.config, absoluteMinTemp: min };
    return c;
  };

  it('holds every room at or above it, over a lower room minimum, and says so', () => {
    const d = evaluateZone(withMin(10, { house: holiday }, { minTemp: 5, setpoints: { ...defaultSetpoints(), holiday: 8 } }));
    expect(d.target).toBe(10);
    expect(d.reasons.some((r) => r.code === 'clamp.houseMin')).toBe(true);
    expect(d.steps.at(-1)).toMatchObject({ kind: 'set', value: 10, code: 'clamp.houseMin' });
    expect(renderReason('en', d.reasons.find((r) => r.code === 'clamp.houseMin')!)).toBe('Limited to the house minimum 10°C');
  });

  it('can be lowered for a room that should be colder', () => {
    expect(evaluateZone(withMin(7, { house: holiday }, { minTemp: 5, setpoints: { ...defaultSetpoints(), holiday: 8 } })).target).toBe(8);
    expect(evaluateZone(withMin(undefined, { house: holiday }, { minTemp: 5, setpoints: { ...defaultSetpoints(), holiday: 8 } })).target).toBe(8);
  });

  it('overrides an open window, the power guard and a room maximum below it', () => {
    expect(evaluateZone(withMin(13, { windowActive: true }, { minTemp: 5 })).target).toBe(13);
    const shed = evaluateZone(withMin(19, { roomTemp: 20, shed: { dropC: 4, projectedKw: 9, limitKw: 8 } }, { minTemp: 5 }));
    expect(shed.target).toBe(19);
    expect(shed.unshedTarget).toBe(21);
    expect(evaluateZone(withMin(15, { house: holiday }, { minTemp: 5, maxTemp: 12, setpoints: { ...defaultSetpoints(), holiday: 8 } })).target).toBe(15);
  });

  it('leaves the room minimum in charge when that is higher', () => {
    const d = evaluateZone(withMin(10, { house: holiday }, { minTemp: 17 }));
    expect(d.target).toBe(17);
    expect(d.reasons.some((r) => r.code === 'clamp.min')).toBe(true);
  });
});

describe("pipeline: another day's calendar for one date", () => {
  // weekdays 17 °C all day, the weekend 16 °C at night and 22 °C from 07:00
  const weekend = Array.from({ length: 24 }, (_, h) => (h < 7 ? 16 : 22));
  const setpoints = { ...defaultSetpoints(), calendars: defaultCalendars(Array(24).fill(17), weekend) };
  const wednesday = { '2026-01-14': 6 };

  it("a weekday set to Saturday's calendar follows that calendar, and says so", () => {
    expect(evaluateZone(ctx({}, { setpoints })).target).toBe(17);
    const d = evaluateZone(ctx({ dayCalendars: wednesday }, { setpoints }));
    expect(d.target).toBe(22);
    const r = d.reasons.find((x) => x.code === 'calendar.day');
    expect(r?.params).toEqual({ day: 6 });
    expect(renderReason('no', r!)).toBe('I dag brukes kalenderen for lørdag');
    expect(renderReason('en', r!)).toBe("Today uses Saturday's calendar");
    expect(renderDecision('no', d).full).toContain('I dag brukes kalenderen for lørdag');
  });

  it('only on that date: the same weekday a week later and other dates keep the normal week', () => {
    expect(evaluateZone(ctx({ dayCalendars: { '2026-01-21': 6 } }, { setpoints })).target).toBe(17);
    expect(evaluateZone(ctx({ now: at(2026, 1, 15, 12, 0), dayCalendars: wednesday }, { setpoints })).target).toBe(17);
    expect(evaluateZone(ctx({ now: at(2026, 1, 15, 0, 30), dayCalendars: wednesday }, { setpoints })).reasons.some((x) => x.code === 'calendar.day')).toBe(false);
  });

  it('set for tomorrow, a slow room starts in the night so it is warm at the Saturday time', () => {
    const night = { now: at(2026, 1, 15, 3, 0), roomTemp: 17 };
    const normal = evaluateZone(ctx(night, { setpoints }));
    expect(normal.state).toBe('home');
    expect(normal.target).toBe(17);
    const swapped = evaluateZone(ctx({ ...night, dayCalendars: { '2026-01-15': 6 } }, { setpoints }));
    expect(swapped.state).toBe('preheat');
    expect(swapped.target).toBe(22);
    expect(swapped.steps.some((s) => s.code === 'preheat.plan')).toBe(true);
  });

  it('a room on Holiday keeps its fixed temperature and does not mention the calendar', () => {
    const d = evaluateZone(ctx({ dayCalendars: wednesday, house: { mode: 'holiday', since: 1, source: 'persons' } }, { setpoints }));
    expect(d.target).toBe(16);
    expect(d.reasons.some((x) => x.code === 'calendar.day')).toBe(false);
  });

  it('Away is taken off the chosen calendar', () => {
    expect(evaluateZone(ctx({ dayCalendars: wednesday, house: { mode: 'away', since: 1, source: 'persons' }, nextArrivals: {}, arrivalOverride: at(2026, 1, 20, 12) }, { setpoints })).target).toBe(21);
  });
});

describe('Holiday holds one fixed temperature', () => {
  it('whatever the weather, price, sun, power guard or the weekly plans say; only an arrival that is given warms the room', async () => {
    const { evaluateZone: ev } = await import('../lib/engine/pipeline');
    const { ctx: c, person: p } = await import('./helpers/ctx');
    const now = Date.parse('2026-12-17T13:00:00Z');
    const since = now - 3 * 86400000;
    const holidayCtx = (over: Parameters<typeof c>[0] = {}) =>
      c({ now, house: { mode: 'holiday', since, source: 'persons' }, persons: [p('p', 'holiday', since)], roomTemp: 16, outdoor: { temp: -15, avg7: -15, stale: false }, ...over });
    const fixed = ev(holidayCtx()).target;
    expect(fixed).toBe(c().zone.setpoints.holiday);
    // the weekly plan says somebody is home in an hour: not on Holiday
    expect(ev(holidayCtx({ nextArrivals: { p: now + 3600000 } })).target).toBe(fixed);
    // mild weather, cheap and dear power, sun, the power guard
    expect(ev(holidayCtx({ outdoor: { temp: 12, avg7: 12, stale: false } })).target).toBe(fixed);
    expect(ev(holidayCtx({ price: { level: 'cheap', nokPerKwh: 0.1, coastMinutes: 0, maxOverheatC: 2, coastDropC: 1 } })).target).toBe(fixed);
    expect(ev(holidayCtx({ price: { level: 'expensive', nokPerKwh: 5, coastMinutes: 0, maxOverheatC: 2, coastDropC: 1 } })).target).toBe(fixed);
    expect(ev(holidayCtx({ solarKw: () => 0.8, thermal: { ...c().thermal!, S: 4 } })).target).toBe(fixed);
    expect(ev(holidayCtx({ shed: { dropC: 3, projectedKw: 12, limitKw: 10 } })).target).toBe(fixed);
    // an open window and a temperature set by hand do not move it either
    expect(ev(holidayCtx({ windowActive: true, windowSince: now - 600000 })).target).toBe(fixed);
    expect(ev(holidayCtx({ windowActive: true, windowSince: now - 600000 })).state).toBe('holiday');
    expect(ev(holidayCtx({ manualTarget: { target: 25, until: now + 3600000 } })).target).toBe(fixed);
    // the valve exercise follows its own rules, on Holiday too (a summer holiday is when a valve stands still longest)
    expect(ev(holidayCtx({ valveExercise: { target: 28, until: now + 15 * 60000, days: 9 } })).target).toBe(28);
    // an arrival date that has been given does warm the room for it
    const arriving = ev(holidayCtx({ arrivalOverride: now + 3600000 }));
    expect(arriving.state).toBe('preheat');
    expect(arriving.target).toBeGreaterThan(fixed);
  });
});
