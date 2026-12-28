import fs from 'fs';
import v8 from 'v8';
import Homey from 'homey';
import { HeatSmartAppRef } from './lib/appTypes';
import { arrivalFromBody, dayCalendarFromBody, parseArrival } from './lib/arrival';
import { ClimateService } from './lib/climate/ClimateService';
import { httpsJson } from './lib/climate/met';
import { defaultPrice, SETTINGS_KEYS } from './lib/config';
import { Director, DirectorEvent } from './lib/Director';
import { HomeyApiGateway } from './lib/gateway/HomeyApiGateway';
import { fileBlobStorage } from './lib/learning/fileStorage';
import { LearningService } from './lib/learning/LearningService';
import { PriceService } from './lib/price/PriceService';
import { SolarService } from './lib/solar/SolarService';
import { localeOf, normalizeLang, t } from './lib/i18n';
import { Lang, Mode, ZoneModeChoice } from './lib/types';
import { arrivalWidget, ArrivalWidget, dayCalendarWidget, DayCalendarWidget, HOUSE_CHOICES, houseWidget, HouseWidget, ROOM_CHOICES, roomsWidget, RoomsWidget } from './lib/widgets';
import { addDays, localParts, parseHHMM, zonedToUtc } from './lib/time';

/** Room choice in flow actions that means every enabled room. */
const ALL_ROOMS = '*';

type AutocompleteItem = { id: string; name: string };

module.exports = class HeatSmartApp extends Homey.App implements HeatSmartAppRef {
  private director: Director | null = null;
  private resolveDirector!: (d: Director) => void;
  private readonly directorReady = new Promise<Director>((resolve) => {
    this.resolveDirector = resolve;
  });

  getDirector(): Promise<Director> {
    return this.directorReady;
  }

  /** The time zone of this Homey (Homey Pro itself runs in UTC); falls back to UTC if it is unusable. */
  private timezone(): string {
    const tz = this.homey.clock.getTimezone();
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: tz });
      return tz;
    } catch {
      return 'UTC';
    }
  }

  /** Where the Homey is (set in Homey's settings). Reading it needs the permission homey:manager:geolocation. */
  private location(): { lat: number; lon: number } | null {
    try {
      const lat = this.homey.geolocation.getLatitude();
      const lon = this.homey.geolocation.getLongitude();
      return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    } catch (err) {
      this.log(`[location] not available: ${(err as Error).message}`);
      return null;
    }
  }

  getLang(): Lang {
    return normalizeLang(this.homey.i18n.getLanguage());
  }

  // ───────────────────────── dashboard widgets (widgets/house and widgets/rooms call these) ─────────────────────────

  /** What the "House" widget shows. */
  async widgetHouse(): Promise<HouseWidget> {
    return houseWidget(await this.getDirector(), this.getLang(), Date.now());
  }

  /** What the "Coming home" widget shows. */
  async widgetArrival(): Promise<ArrivalWidget> {
    return arrivalWidget(await this.getDirector(), this.getLang(), this.timezone(), Date.now());
  }

  /** The "House" widget chooses a house mode: `{ mode: "auto" | "home" | "away" | "trip" | "holiday" }`. */
  async widgetSetHouseMode(body: unknown): Promise<{ ok: true }> {
    const mode = (body as { mode?: string } | null)?.mode;
    if (!HOUSE_CHOICES.includes(mode as (typeof HOUSE_CHOICES)[number])) throw new Error(t(this.getLang(), 'api.invalidMode'));
    (await this.getDirector()).setHouseMode(mode as 'auto' | Mode);
    return { ok: true };
  }

  /** The "Coming home" widget sets or clears the arrival: `{ when: "2026-12-20T18:00", person: "p1" }` (person is optional) or `{ when: null }`. */
  async widgetSetArrival(body: unknown): Promise<{ ok: true }> {
    const r = arrivalFromBody(body, Date.now(), this.timezone());
    if ('invalid' in r) throw new Error(t(this.getLang(), 'flow.invalidArrival', { text: r.invalid }));
    if (!(await this.getDirector()).setExpectedArrival(r.at, r.personId)) throw new Error(t(this.getLang(), 'api.unknownPerson'));
    return { ok: true };
  }

  /** What the "Today's calendar" widget shows. */
  async widgetDayCalendar(): Promise<DayCalendarWidget> {
    return dayCalendarWidget(await this.getDirector(), this.getLang(), this.timezone(), Date.now());
  }

  /** The "Today's calendar" widget sets another day's calendar for a date: `{ date: "2026-12-03", day: 6 }`, or `{ date, day: null }` for the normal one. */
  async widgetSetDayCalendar(body: unknown): Promise<{ ok: true }> {
    const r = dayCalendarFromBody(body, Date.now(), this.timezone());
    if ('invalid' in r) throw new Error(t(this.getLang(), 'flow.invalidDate', { text: r.invalid }));
    if (!(await this.getDirector()).setDayCalendar(r.date, r.day)) throw new Error(t(this.getLang(), 'flow.invalidDate', { text: r.date }));
    return { ok: true };
  }

  /** What the "Rooms" widget shows. */
  async widgetRooms(): Promise<RoomsWidget> {
    return roomsWidget(await this.getDirector(), this.getLang());
  }

  /** The "Rooms" widget chooses a mode for a room: `{ zoneId, mode }`. */
  async widgetSetRoomMode(body: unknown): Promise<{ ok: true }> {
    const b = body as { zoneId?: string; mode?: string } | null;
    if (!ROOM_CHOICES.includes(b?.mode as (typeof ROOM_CHOICES)[number])) throw new Error(t(this.getLang(), 'api.invalidMode'));
    if (!(await this.getDirector()).setZoneMode(String(b?.zoneId), b?.mode as ZoneModeChoice)) throw new Error(t(this.getLang(), 'api.unknownZone'));
    return { ok: true };
  }

  async onInit(): Promise<void> {
    // one-time move from the old app id (no.ekdahl.heatmind): its settings and learned data arrive as one setting,
    // are put in place before anything starts, and the setting is removed again
    try {
      const moved = this.homey.settings.get('migration');
      if (moved && typeof moved === 'object') {
        for (const key of ['config', 'runtime', 'capacity', 'savings', 'log', 'climate']) if (moved[key] !== undefined && moved[key] !== null) this.homey.settings.set(key, moved[key]);
        // only data that really is a learning file is written: it is read back as JSON with a `zones` object
        if (typeof moved.learning === 'string' && moved.learning.length < 20 * 1024 * 1024) {
          const parsed = JSON.parse(moved.learning);
          if (parsed && typeof parsed.zones === 'object') fs.writeFileSync('/userdata/learning.json', moved.learning);
        }
        this.homey.settings.unset('migration');
        this.log('[migration] settings and learning data moved over from the old app');
      }
    } catch (err) {
      this.log(`[migration] failed: ${(err as Error).message}`);
    }
    const gateway = new HomeyApiGateway(this.homey, (m) => this.log(m));
    const climate = new ClimateService({
      gateway,
      getConfig: () => (this.director ? this.director.getConfig().climate : { outdoorDeviceId: null, useForecast: false, curve: [], seasonEnabled: false }),
      getLocation: () => this.location(),
      fetchJson: httpsJson,
      store: this.homey.settings,
      storeKey: SETTINGS_KEYS.climate,
      log: (m) => this.log(m),
    });
    const price = new PriceService({
      getConfig: () => (this.director ? this.director.getConfig().price : defaultPrice()),
      getTimezone: () => this.timezone(),
      fetchJson: httpsJson,
      store: this.homey.settings,
      storeKey: SETTINGS_KEYS.prices,
      log: (m) => this.log(m),
    });
    const learningFile = '/userdata/learning.json';
    const solar = new SolarService({
      getLocation: () => this.location(),
      fetchJson: httpsJson,
      store: this.homey.settings,
      storeKey: SETTINGS_KEYS.solar,
      log: (m) => this.log(m),
      onStatusChange: (status, error) => this.director?.solarStatusChanged(status, error),
    });
    const learning = new LearningService(fileBlobStorage(learningFile, (m) => this.log(m)), Date.now, (m) => this.log(m));
    this.director = new Director({
      store: this.homey.settings,
      gateway,
      climate,
      price,
      learning,
      solar,
      timers: {
        setTimeout: (fn, ms) => this.homey.setTimeout(fn, ms),
        clearTimeout: (h) => this.homey.clearTimeout(h),
        setInterval: (fn, ms) => this.homey.setInterval(fn, ms),
        clearInterval: (h) => this.homey.clearInterval(h),
      },
      getTimezone: () => this.timezone(),
      getLang: () => this.getLang(),
      log: (m) => this.log(m),
      emit: (e) => this.onDirectorEvent(e),
      notify: (text) => this.homey.notifications.createNotification({ excerpt: text }).catch((err: Error) => this.error('[notify]', err.message)),
    });
    this.registerFlowCards(this.director);
    await this.createTokens();
    this.logMemory();
    this.homey.setInterval(() => this.logMemory(), 60 * 60000);
    // return quickly: the settings page and devices must be reachable while the first evaluation runs
    try {
      await this.director.start(true);
    } catch (err) {
      this.log(`[start] ${(err as Error).message}`); // the devices and the settings page must still get their answer
    }
    this.resolveDirector(this.director);
    this.log('HeatSmart started');
  }

  async onUninit(): Promise<void> {
    await this.director?.stop();
  }

  private tokens: Record<string, { setValue(v: number): Promise<void> }> = {};

  private async createTokens(): Promise<void> {
    const defs: Array<[string, Record<Lang, string>]> = [
      ['heatsmart_projected_kw', { en: 'Projected hour average (kW)', no: 'Forventet timesmiddel (kW)', nl: 'Verwacht uurgemiddelde (kW)' }],
      ['heatsmart_month_peak_kw', { en: 'Month peak so far (kW)', no: 'Månedstopp så langt (kW)', nl: 'Maandpiek tot nu toe (kW)' }],
      ['heatsmart_limit_kw', { en: 'Power limit this month (kW)', no: 'Effektgrense denne måneden (kW)', nl: 'Vermogensgrens deze maand (kW)' }],
      ['heatsmart_sheddable_kw', { en: 'Power heating can free (kW)', no: 'Effekt varmen kan frigjøre (kW)', nl: 'Vermogen dat de verwarming kan vrijmaken (kW)' }],
    ];
    for (const [id, titles] of defs) {
      try {
        this.tokens[id] = await this.homey.flow.createToken(id, { type: 'number', title: titles[this.getLang()], value: 0 });
      } catch (err) {
        this.log(`[warn] token ${id}: ${(err as Error).message}`);
      }
    }
    this.homey.setInterval(() => this.updateTokens(), 30000);
  }

  /** One line an hour in the app log (process.memoryUsage() is not readable on Homey): shows whether the app grows before Homey stops it for lack of memory. */
  private logMemory(): void {
    try {
      const h = v8.getHeapStatistics();
      const mb = (n: number) => (n / 1048576).toFixed(1);
      this.log(`[mem] heap ${mb(h.used_heap_size)} of ${mb(h.heap_size_limit)} MB, external ${mb(h.external_memory)} MB`);
    } catch {
      /* diagnostics only */
    }
  }

  private updateTokens(): void {
    const c = this.director?.getCapacity();
    if (!c) return;
    const vals: Record<string, number> = {
      heatsmart_projected_kw: c.projectedKw ?? 0,
      heatsmart_month_peak_kw: c.monthPeakWithCurrentKw,
      heatsmart_limit_kw: c.limitKw,
      heatsmart_sheddable_kw: c.sheddableKw,
    };
    for (const [id, v] of Object.entries(vals)) this.tokens[id]?.setValue(v).catch(() => undefined);
  }

  private onDirectorEvent(e: DirectorEvent): void {
    try {
      if (e.type === 'capacity') {
        const ev = e.event;
        const flow = this.homey.flow;
        const fire = (id: string, tokens: Record<string, number>) => flow.getTriggerCard(id).trigger(tokens).catch((err: Error) => this.error(`[flow] ${id}`, err.message));
        if (ev.type === 'sheddingStarted') fire('capacity_shedding_started', { projected_kw: ev.projectedKw, limit_kw: ev.limitKw, rooms: ev.rooms });
        else if (ev.type === 'sheddingEnded') fire('capacity_shedding_ended', {});
        else if (ev.type === 'insufficient') fire('capacity_insufficient', { projected_kw: ev.projectedKw, limit_kw: ev.limitKw, shortfall_kw: ev.shortfallKw });
        else fire('new_month_peak', { peak_kw: ev.peakKw });
      } else if (e.type === 'houseModeChanged') {
        this.homey.flow
          .getTriggerCard('house_mode_changed')
          .trigger({ mode: e.mode, previous: e.previous })
          .catch((err: Error) => this.error('[flow] house_mode_changed', err.message));
      } else if (e.type === 'solar') {
        // the forecast being down is no emergency, but the owner should know that the app runs without it
        if (e.status === 'down') {
          const msg = t(this.getLang(), 'solar.log.down', { error: e.error ?? '–' });
          this.homey.notifications.createNotification({ excerpt: msg }).catch((err: Error) => this.error('[notify] solar', err.message));
        }
      } else if (e.type === 'preheatStarted') {
        this.homey.flow
          .getTriggerCard('preheat_started')
          .trigger({ zone: e.zone, target: e.target, time: e.time }, { zoneId: e.zoneId })
          .catch((err: Error) => this.error('[flow] preheat_started', err.message));
      } else if (e.type === 'arrivalSet') {
        this.homey.flow
          .getTriggerCard('arrival_set')
          .trigger({ time: e.text, person: e.person ?? '', hours: Math.round(((e.at - Date.now()) / 3600000) * 10) / 10 })
          .catch((err: Error) => this.error('[flow] arrival_set', err.message));
      } else if (e.type === 'personHomeChanged') {
        this.homey.flow
          .getTriggerCard(e.home ? 'person_came_home' : 'person_left')
          .trigger({ person: e.person, people_home: e.peopleHome })
          .catch((err: Error) => this.error('[flow] person', err.message));
      } else if (e.type === 'valveStuck') {
        this.homey.flow
          .getTriggerCard('valve_stuck')
          .trigger({ zone: e.zone, kind: t(this.getLang(), e.kind === 'open' ? 'valve.open' : 'valve.closed'), gap: e.gap }, { zoneId: e.zoneId })
          .catch((err: Error) => this.error('[flow] valve_stuck', err.message));
      } else {
        this.homey.flow
          .getTriggerCard('zone_state_changed')
          .trigger({ zone: e.zone, state: e.state, target: e.target, reason: e.reason }, { zoneId: e.zoneId })
          .catch((err: Error) => this.error('[flow] zone_state_changed', err.message));
      }
    } catch (err) {
      this.error('[flow] trigger failed', (err as Error).message);
    }
  }

  private registerFlowCards(director: Director): void {
    const guard = (name: string, fn: () => void) => {
      try {
        fn();
      } catch (err) {
        this.log(`[warn] flow card ${name} registration failed: ${(err as Error).message}`);
      }
    };
    const zoneAutocomplete = async (query: string): Promise<AutocompleteItem[]> =>
      director
        .getConfig()
        .zones.filter((z) => z.thermostats.length > 0 && z.name.toLowerCase().includes((query ?? '').toLowerCase()))
        .map((z) => ({ id: z.id, name: z.name }))
        .sort((a, b) => a.name.localeCompare(b.name, localeOf(this.getLang()), { numeric: true, sensitivity: 'base' }));
    // actions that change a room can also address every enabled room at once
    const allRooms = (): AutocompleteItem => ({ id: ALL_ROOMS, name: t(this.getLang(), 'flow.allRooms') });
    const zoneOrAllAutocomplete = async (query: string): Promise<AutocompleteItem[]> => {
      const rooms = await zoneAutocomplete(query);
      const all = allRooms();
      return all.name.toLowerCase().includes((query ?? '').toLowerCase()) ? [all, ...rooms] : rooms;
    };
    const personAutocomplete = async (query: string): Promise<AutocompleteItem[]> =>
      director
        .getConfig()
        .persons.filter((p) => p.source.type === 'manual' && p.name.toLowerCase().includes((query ?? '').toLowerCase()))
        .map((p) => ({ id: p.id, name: p.name }));
    const hoursOf = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

    guard('zone_state_changed', () => {
      const card = this.homey.flow.getTriggerCard('zone_state_changed');
      card.registerRunListener(async (args: any, state: any) => !args.zone || args.zone.id === state.zoneId);
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    guard('preheat_started', () => {
      const card = this.homey.flow.getTriggerCard('preheat_started');
      card.registerRunListener(async (args: any, state: any) => !args.zone || args.zone.id === state.zoneId);
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    guard('valve_stuck', () => {
      const card = this.homey.flow.getTriggerCard('valve_stuck');
      card.registerRunListener(async (args: any, state: any) => !args.zone || args.zone.id === state.zoneId);
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    guard('house_is', () => {
      this.homey.flow.getConditionCard('house_is').registerRunListener(async (args: any) => director.getStatus().house.mode === args.mode);
    });
    guard('zone_is', () => {
      const card = this.homey.flow.getConditionCard('zone_is');
      card.registerRunListener(async (args: any) => !!args.zone && director.getSnapshot(args.zone.id)?.state === args.state);
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    guard('set_house_mode', () => {
      this.homey.flow.getActionCard('set_house_mode').registerRunListener(async (args: any) => {
        director.setHouseMode(args.mode as 'auto' | Mode, hoursOf(args.hours));
        return true;
      });
    });
    guard('set_zone_mode', () => {
      const card = this.homey.flow.getActionCard('set_zone_mode');
      card.registerRunListener(async (args: any) => {
        if (!args.zone) throw new Error(t(this.getLang(), 'flow.noRoom'));
        if (args.zone.id === ALL_ROOMS) {
          for (const z of director.getConfig().zones) if (z.enabled && z.thermostats.length > 0) director.setZoneMode(z.id, args.mode as ZoneModeChoice, hoursOf(args.hours));
          return true;
        }
        return director.setZoneMode(args.zone.id, args.mode as ZoneModeChoice, hoursOf(args.hours));
      });
      card.registerArgumentAutocompleteListener('zone', zoneOrAllAutocomplete);
    });
    guard('house_mode_is_set', () => {
      this.homey.flow.getConditionCard('house_mode_is_set').registerRunListener(async (args: any) => {
        const h = director.getStatus().house;
        return (h.forced ? h.mode : 'auto') === args.choice;
      });
    });
    guard('zone_mode_is_set', () => {
      const card = this.homey.flow.getConditionCard('zone_mode_is_set');
      card.registerRunListener(async (args: any) => !!args.zone && director.getSnapshot(args.zone.id)?.modeChoice === args.choice);
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    guard('preheat_zone', () => {
      const card = this.homey.flow.getActionCard('preheat_zone');
      card.registerRunListener(async (args: any) => {
        if (!args.zone) throw new Error(t(this.getLang(), 'flow.noRoom'));
        const minutes = parseHHMM(String(args.time));
        if (minutes === null) throw new Error(t(this.getLang(), 'flow.invalidTime'));
        const tz = this.timezone();
        const now = Date.now();
        const p = localParts(now, tz);
        let at = zonedToUtc(p.year, p.month, p.day, Math.floor(minutes / 60), minutes % 60, tz);
        if (at <= now) {
          // tomorrow at the same clock time (a day is 23 or 25 hours long when the clock changes)
          const next = addDays(p.year, p.month, p.day, 1);
          at = zonedToUtc(next.year, next.month, next.day, Math.floor(minutes / 60), minutes % 60, tz);
        }
        return director.setArrival(args.zone.id, at);
      });
      card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
    });
    // who is coming: a person of the settings, or nobody named (the house)
    const everyPersonAutocomplete = async (query: string): Promise<AutocompleteItem[]> =>
      director
        .getConfig()
        .persons.filter((p) => p.name.toLowerCase().includes((query ?? '').toLowerCase()))
        .map((p) => ({ id: p.id, name: p.name }));
    const setArrivalFrom = (text: string, person: any): boolean => {
      const at = parseArrival(text, Date.now(), this.timezone());
      if (at === null) throw new Error(t(this.getLang(), 'flow.invalidArrival', { text }));
      if (!director.setExpectedArrival(at, person && typeof person.id === 'string' ? person.id : null)) throw new Error(t(this.getLang(), 'api.unknownPerson'));
      return true;
    };
    guard('arrive_at', () => {
      const card = this.homey.flow.getActionCard('arrive_at');
      card.registerRunListener(async (args: any) => setArrivalFrom(`${String(args.date ?? '')} ${String(args.time ?? '')}`.trim(), args.person));
      card.registerArgumentAutocompleteListener('person', everyPersonAutocomplete);
    });
    guard('day_calendar', () => {
      this.homey.flow.getActionCard('day_calendar').registerRunListener(async (args: any) => {
        const r = dayCalendarFromBody({ date: String(args.date ?? ''), day: args.day }, Date.now(), this.timezone());
        if ('invalid' in r || r.day === null) throw new Error(t(this.getLang(), 'flow.invalidDate', { text: String(args.date ?? '') }));
        return director.setDayCalendar(r.date, r.day);
      });
    });
    guard('arrive_text', () => {
      const card = this.homey.flow.getActionCard('arrive_text');
      card.registerRunListener(async (args: any) => setArrivalFrom(String(args.when ?? '').trim(), args.person));
      card.registerArgumentAutocompleteListener('person', everyPersonAutocomplete);
    });
    guard('arrive_clear', () => {
      this.homey.flow.getActionCard('arrive_clear').registerRunListener(async () => {
        director.setExpectedArrival(null);
        return true;
      });
    });
    guard('arrival_expected', () => {
      this.homey.flow.getConditionCard('arrival_expected').registerRunListener(async () => {
        const at = director.getExpectedArrival();
        return at !== null && at > Date.now();
      });
    });
    guard('capacity_shedding_active', () => {
      this.homey.flow.getConditionCard('capacity_shedding_active').registerRunListener(async () => director.getCapacity().shedRooms.length > 0);
    });
    guard('price_level_is', () => {
      this.homey.flow.getConditionCard('price_level_is').registerRunListener(async (args: any) => director.getPriceLevel() === args.level);
    });
    guard('set_capacity_limit', () => {
      this.homey.flow.getActionCard('set_capacity_limit').registerRunListener(async (args: any) => {
        // an empty or garbled value (a token that did not resolve) must not change the limit, and certainly not silently
        const limit = typeof args.limit === 'number' ? args.limit : typeof args.limit === 'string' && args.limit.trim() !== '' ? Number(args.limit) : NaN;
        if (!director.setMonthLimit(limit)) throw new Error(t(this.getLang(), 'flow.invalidLimit'));
        return true;
      });
    });
    guard('set_person_present', () => {
      const card = this.homey.flow.getActionCard('set_person_present');
      card.registerRunListener(async (args: any) => {
        if (!args.person) throw new Error(t(this.getLang(), 'flow.noPerson'));
        return director.setPersonPresent(args.person.id, args.presence === 'present');
      });
      card.registerArgumentAutocompleteListener('person', personAutocomplete);
    });
  }
};
