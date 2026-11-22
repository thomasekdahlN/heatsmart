import { DeviceGateway } from '../gateway/DeviceGateway';
import { computeHouseState, computePersonState, ForcedHouse, parseLastSeen, PersonRuntime } from '../presence/PresenceModel';
import { zonedToUtc } from '../time';
import { Config, HouseState, Mode, PersonConfig, PersonState } from '../types';
import { DirectorEvent } from './snapshots';

const HOUR = 3600000;

/** What is remembered about who is home, kept with the rest of the runtime state that is saved. */
export interface PresenceRuntime {
  persons: Record<string, PersonRuntime>;
  manualPresence: Record<string, boolean>;
  forced: ForcedHouse | null;
  /** when somebody has said they will be home (ms); the rooms preheat for it. Ends when somebody comes home, or 2 h after it. */
  expectedArrival: number | null;
  /** who is coming (a person id), or null when it is not said */
  expectedArrivalPerson: string | null;
}

export interface PresenceDeps {
  gateway: DeviceGateway;
  getConfig: () => Config;
  getTimezone: () => string;
  runtime: PresenceRuntime;
  emit: (e: DirectorEvent) => void;
}

/** Who is home (per person, from a Homey user, a presence device or by hand) and what that makes of the house. */
export class PresenceTracker {
  private personStates: PersonState[] = [];
  private houseState: HouseState = { mode: 'home', since: 0, source: 'none' };

  constructor(private readonly d: PresenceDeps) {}

  get persons(): PersonState[] {
    return this.personStates;
  }

  get house(): HouseState {
    return this.houseState;
  }

  /** The house to a mode for a while (or until cleared); 'auto' hands it back to the people. */
  setHouseMode(choice: 'auto' | Mode, now: number, hours?: number): void {
    const rt = this.d.runtime;
    if (choice === 'auto') rt.forced = null;
    else if (choice === 'home') rt.forced = { mode: 'home', startedAt: now, until: now + (hours ?? this.d.getConfig().presence.forcedHomeHours) * HOUR };
    else rt.forced = { mode: choice, startedAt: now, until: hours ? now + hours * HOUR : null };
  }

  /** The time the people will be home (ms), or null to forget it. */
  setExpectedArrival(at: number | null, personId: string | null = null): void {
    this.d.runtime.expectedArrival = at;
    this.d.runtime.expectedArrivalPerson = at === null ? null : personId;
  }

  get expectedArrivalPerson(): string | null {
    return this.d.runtime.expectedArrivalPerson;
  }

  get expectedArrival(): number | null {
    return this.d.runtime.expectedArrival;
  }

  setPersonPresent(personId: string, present: boolean): boolean {
    if (!this.d.getConfig().persons.some((p) => p.id === personId)) return false;
    this.d.runtime.manualPresence[personId] = present;
    return true;
  }

  /** A person whose source changed starts from scratch: the old state belongs to the old source. */
  resetChangedSources(previous: PersonConfig[], next: PersonConfig[]): void {
    for (const p of next) {
      const before = previous.find((x) => x.id === p.id);
      if (before && (before.source.type !== p.source.type || before.source.id !== p.source.id)) {
        delete this.d.runtime.persons[p.id];
        delete this.d.runtime.manualPresence[p.id];
      }
    }
  }

  /** Reads everybody and works out the house. Call once per round. */
  update(now: number): void {
    this.updatePersons(now);
    this.updateHouse(now);
  }

  private raw(p: PersonConfig, now: number): { present: boolean | null; seed: number | null } {
    if (p.source.type === 'manual') return { present: this.d.runtime.manualPresence[p.id] ?? true, seed: null };
    if (p.source.type === 'user') {
      const u = this.d.gateway.getUsers().find((x) => x.id === p.source.id);
      return { present: u ? u.present : null, seed: null };
    }
    const dev = p.source.id ? this.d.gateway.getDevice(p.source.id) : undefined;
    const present = dev && typeof dev.values.presence === 'boolean' ? (dev.values.presence as boolean) : null;
    const tz = this.d.getTimezone();
    const seed = parseLastSeen(dev?.values.lastseen_datetime, (y, m, d, h, mi) => zonedToUtc(y, m, d, h, mi, tz));
    return { present, seed: seed !== null && seed <= now ? seed : null };
  }

  private updatePersons(now: number): void {
    const rt = this.d.runtime;
    const config = this.d.getConfig();
    const states: PersonState[] = [];
    for (const p of config.persons) {
      const raw = this.raw(p, now);
      const prev = rt.persons[p.id];
      // someone first seen away has no known departure: no grace period, they count as away right away
      const firstAway = raw.seed !== null ? raw.seed : now - config.presence.awayDelayHours * HOUR;
      if (!prev) {
        rt.persons[p.id] = { present: raw.present, since: raw.present === false ? firstAway : now, arrivedAt: raw.present === true ? now : null };
      } else if (raw.present === null && prev.present !== null) {
        // an unreadable value (device briefly unavailable, restart, empty reading) is not a change: keep the last known state
      } else if (prev.present !== raw.present) {
        if (raw.present === true && prev.present === false && rt.forced?.mode === 'home' && p.countsForHouse) {
          rt.forced = null;
        }
        const since = raw.present === false && prev.present === null ? firstAway : now;
        rt.persons[p.id] = { present: raw.present, since, arrivedAt: raw.present === true ? now : prev.arrivedAt ?? null };
      }
      const st = computePersonState(p, rt.persons[p.id], config.presence, now);
      // an arrival date has been given: whoever is away is on holiday from now until then, not after the levels have run their time
      const exp = rt.expectedArrival;
      if (exp !== null && exp > now && st.present === false && (st.state === 'away' || st.state === 'trip') && (rt.expectedArrivalPerson === null || rt.expectedArrivalPerson === p.id)) {
        st.state = 'holiday';
        st.byArrival = true;
      }
      // without any reading the person cannot say anything about the house: leave them out and flag it
      if (rt.persons[p.id].present === null) {
        st.unresolved = true;
        st.countsForHouse = false;
      }
      states.push(st);
    }
    for (const id of Object.keys(rt.persons)) if (!config.persons.some((p) => p.id === id)) delete rt.persons[id];
    // somebody came home or left (a person seen for the first time is no change)
    const before = this.personStates;
    this.personStates = states;
    const homeNow = states.filter((x) => !x.unresolved && x.state === 'home').length;
    for (const st of states) {
      const old = before.find((x) => x.id === st.id);
      if (!old || old.unresolved || st.unresolved) continue;
      const was = old.state === 'home';
      const is = st.state === 'home';
      if (was !== is) this.d.emit({ type: 'personHomeChanged', person: st.name, home: is, peopleHome: homeNow });
    }
  }

  private updateHouse(now: number): void {
    const rt = this.d.runtime;
    const previous = this.houseState.mode;
    this.houseState = computeHouseState(this.personStates, rt.forced, now);
    if (rt.forced && rt.forced.until !== null && rt.forced.until <= now) rt.forced = null;
    // an expected arrival is over when somebody has come home, or well after the time
    if (rt.expectedArrival !== null && ((previous !== 'home' && this.houseState.mode === 'home') || now > rt.expectedArrival + 2 * HOUR)) {
      rt.expectedArrival = null;
      rt.expectedArrivalPerson = null;
    }
    if (previous !== this.houseState.mode) {
      this.d.emit({ type: 'houseModeChanged', mode: this.houseState.mode, previous });
    }
  }
}
