import { describe, expect, it } from 'vitest';
import { defaultCalendars } from '../lib/config';
import { evaluateZone } from '../lib/engine/pipeline';
import { renderDecision, renderLogReason } from '../lib/Reasons';
import { at, ctx, person } from './helpers/ctx';

// 19 °C at night, 21 °C from 06:00
const temps = Array.from({ length: 24 }, (_, h) => (h < 6 ? 19 : 21));
const zone = { setpoints: { calendars: defaultCalendars(temps), away: 17, holiday: 12 } };

describe('the log says what changed the temperature', () => {
  // 03:00 → 06:00: at 05:00 the room is already preheating for 06:00, and that is told as preheating
  it('a new hour of the comfort temperatures is the reason, not that someone is home', () => {
    const night = evaluateZone(ctx({ now: at(2026, 1, 14, 3, 0) }, zone));
    const morning = evaluateZone(ctx({ now: at(2026, 1, 14, 6, 0) }, zone));
    expect([night.target, morning.target]).toEqual([19, 21]);
    expect(renderLogReason('no', night, morning)).toBe('Ny komforttemperatur: 21°C');
    expect(renderLogReason('en', night, morning)).toBe('New comfort temperature: 21°C');
  });

  it('the same for a room set to Home by hand: the room button is not the reason every hour', () => {
    const modeOverride = { mode: 'home' as const, until: at(2026, 1, 14, 12, 0) };
    const night = evaluateZone(ctx({ now: at(2026, 1, 14, 3, 0), modeOverride }, zone));
    const morning = evaluateZone(ctx({ now: at(2026, 1, 14, 6, 0), modeOverride }, zone));
    expect(renderLogReason('no', night, morning)).toBe('Ny komforttemperatur: 21°C');
  });

  it('the comfort temperature is not shown when the weather makes the set temperature different', () => {
    const curve = [
      { t: -10, offset: 1 },
      { t: 0, offset: 0 },
      { t: 15, offset: -1.5 },
    ];
    const at6 = (hour: number) => {
      const c = ctx({ now: at(2026, 1, 14, hour, 0), outdoor: { temp: 2, avg7: null, stale: false } }, zone);
      c.config = { ...c.config, climate: { ...c.config.climate, curve, seasonEnabled: false } };
      return evaluateZone(c);
    };
    const night = at6(3);
    const morning = at6(6);
    expect(morning.target).not.toBe(21);
    expect(renderLogReason('no', night, morning)).toBe('Ny komforttemperatur');
  });

  it('the weather is the reason when only the outdoor temperature moved', () => {
    const curve = [
      { t: -10, offset: 1 },
      { t: 0, offset: 0 },
      { t: 15, offset: -1.5 },
    ];
    const weather = (temp: number) => {
      const c = ctx({ outdoor: { temp, avg7: null, stale: false } }, zone);
      c.config = { ...c.config, climate: { ...c.config.climate, curve, seasonEnabled: false } };
      return evaluateZone(c);
    };
    const mild = weather(12);
    const cold = weather(-15);
    expect(cold.target).toBeGreaterThan(mild.target);
    expect(renderLogReason('no', mild, cold)).toBe('Kaldere ute (-15°C)');
    expect(renderLogReason('no', cold, mild)).toBe('Mildere ute (12°C)');
  });

  it('a change of who is home is told as such', () => {
    const away = evaluateZone(ctx({ house: { mode: 'away', since: 1, source: 'persons' }, persons: [person('a', 'away')] }, zone));
    const home = evaluateZone(ctx({}, zone));
    expect(renderLogReason('no', away, home)).toBe('Minst 1 er hjemme');
    expect(renderLogReason('no', home, away)).toBe('Ingen er hjemme');
  });

  it('with nothing logged before, the decisive reason is used', () => {
    expect(renderLogReason('no', undefined, evaluateZone(ctx({}, zone)))).toBe('Minst 1 er hjemme');
  });
});

describe('a value changed outside HeatSmart', () => {
  it('the log says it was changed outside HeatSmart and until when; the tile keeps it short', () => {
    const d = evaluateZone(ctx({ manualTarget: { target: 23, until: at(2026, 1, 14, 16, 0) } }, zone));
    expect(renderLogReason('no', undefined, d)).toBe('Endret utenfor HeatSmart, temperatur overstyrt til kl. 16:00');
    expect(renderLogReason('en', undefined, d)).toBe('Changed outside HeatSmart, temperature overridden until 16:00');
    expect(renderDecision('no', d).short).toBe('Minst 1 er hjemme · Endret utenfor HeatSmart');
  });
});
