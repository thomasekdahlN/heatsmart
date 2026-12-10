import { HeatSmartAppRef } from './lib/appTypes';
import { arrivalFromBody, dayCalendarFromBody } from './lib/arrival';
import { helpFor } from './lib/help';
import { t, uiStrings } from './lib/i18n';

async function director(homey: { app: unknown }) {
  return (homey.app as HeatSmartAppRef).getDirector();
}

module.exports = {
  async getStrings({ homey }: { homey: any }) {
    const lang = (homey.app as HeatSmartAppRef).getLang();
    return { lang, strings: uiStrings(lang), help: helpFor(lang), timezone: homey.clock.getTimezone() };
  },
  async getStatus({ homey }: { homey: any }) {
    return (await director(homey)).getStatus();
  },
  async getConfig({ homey }: { homey: any }) {
    return (await director(homey)).getConfig();
  },
  async saveConfig({ homey, body }: { homey: any; body: any }) {
    // the page sends { config, base }: base is the settings it was given, so what a flow changed meanwhile is kept;
    // a plain settings object (a restored file) replaces everything
    if (body && typeof body === 'object' && body.config && body.base) return (await director(homey)).saveConfig(body.config, body.base);
    return (await director(homey)).saveConfig(body);
  },
  async getDiscovery({ homey }: { homey: any }) {
    const d = await director(homey);
    await d.refreshDevices(120000); // a full device refresh is slow; the cache is at most two minutes old
    return d.discover();
  },
  async setHouseMode({ homey, body }: { homey: any; body: { mode?: string; hours?: number } }) {
    const mode = body?.mode;
    if (mode !== 'auto' && mode !== 'home' && mode !== 'away' && mode !== 'trip' && mode !== 'holiday') throw new Error(t((homey.app as HeatSmartAppRef).getLang(), 'api.invalidMode'));
    (await director(homey)).setHouseMode(mode, typeof body.hours === 'number' && body.hours > 0 ? body.hours : undefined);
    return { ok: true };
  },
  async setArrival({ homey, body }: { homey: any; body: { when?: string | null; person?: string | null } }) {
    const lang = (homey.app as HeatSmartAppRef).getLang();
    const r = arrivalFromBody(body, Date.now(), homey.clock.getTimezone());
    if ('invalid' in r) throw new Error(t(lang, 'flow.invalidArrival', { text: r.invalid }));
    if (!(await director(homey)).setExpectedArrival(r.at, r.personId)) throw new Error(t(lang, 'api.unknownPerson'));
    return { ok: true, at: r.at };
  },
  async setDayCalendar({ homey, body }: { homey: any; body: { date?: string; day?: number | null } }) {
    const lang = (homey.app as HeatSmartAppRef).getLang();
    const r = dayCalendarFromBody(body, Date.now(), homey.clock.getTimezone());
    if ('invalid' in r) throw new Error(t(lang, 'flow.invalidDate', { text: r.invalid }));
    if (!(await director(homey)).setDayCalendar(r.date, r.day)) throw new Error(t(lang, 'flow.invalidDate', { text: r.date }));
    return { ok: true };
  },
  async getStays({ homey, body }: { homey: any; body: { person?: unknown } }) {
    return (await director(homey)).previewStays(body?.person);
  },
  async setPersonPresent({ homey, body }: { homey: any; body: { personId?: string; present?: boolean } }) {
    if (typeof body?.present !== 'boolean') throw new Error(t((homey.app as HeatSmartAppRef).getLang(), 'api.invalidValue'));
    if (!(await director(homey)).setPersonPresent(String(body.personId), body.present)) throw new Error(t((homey.app as HeatSmartAppRef).getLang(), 'api.unknownPerson'));
    return { ok: true };
  },
  async setZoneMode({ homey, body }: { homey: any; body: { zoneId?: string; mode?: string; hours?: number } }) {
    const mode = body?.mode;
    if (!['auto', 'home', 'away', 'trip', 'holiday', 'boost'].includes(mode ?? '')) throw new Error(t((homey.app as HeatSmartAppRef).getLang(), 'api.invalidMode'));
    const ok = (await director(homey)).setZoneMode(String(body.zoneId), mode as never, typeof body.hours === 'number' && body.hours > 0 ? body.hours : undefined);
    if (!ok) throw new Error(t((homey.app as HeatSmartAppRef).getLang(), 'api.unknownZone'));
    return { ok: true };
  },
  async exportHistory({ homey }: { homey: any }) {
    return (await director(homey)).exportHistoryCsv();
  },
  async exportSun({ homey }: { homey: any }) {
    return (await director(homey)).exportSunCsv();
  },
  async exportLog({ homey }: { homey: any }) {
    return (await director(homey)).exportLogCsv();
  },
  async getHistory({ homey, query }: { homey: any; query: { zone?: string } }) {
    return (await director(homey)).getHistory(String(query?.zone ?? ''));
  },
  async getSunReport({ homey, query }: { homey: any; query: { zone?: string } }) {
    return (await director(homey)).getSunReport(String(query?.zone ?? ''));
  },
  async getCurves({ homey }: { homey: any }) {
    return (await director(homey)).getCurves();
  },
  async getLog({ homey }: { homey: any }) {
    return (await director(homey)).getLog(150);
  },
};
