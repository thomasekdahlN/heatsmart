import Homey from 'homey';
import { HeatSmartAppRef } from '../../lib/appTypes';
import { Director, HouseSnapshot } from '../../lib/Director';
import { t } from '../../lib/i18n';

module.exports = class HouseDevice extends Homey.Device {
  private director: Director | null = null;

  async onInit(): Promise<void> {
    const app = this.homey.app as unknown as HeatSmartAppRef;
    // the on/off switch for dry-run no longer exists
    if (this.hasCapability('heatsmart_active')) await this.removeCapability('heatsmart_active').catch((err: Error) => this.error(`[house] remove heatsmart_active: ${err.message}`));
    // the values that Insights keeps a graph of (since 1.6.0). A device made before that has no graph for a value it already had,
    // so once they are taken off and put back, which makes Homey start the graphs
    const graphed = ['heatsmart_projected_kw', 'heatsmart_month_peak_kw', 'heatsmart_shed_count', 'heatsmart_savings_today_kwh', 'heatsmart_people_home', 'heatsmart_house_level'];
    const renew = this.getStoreValue('insights') !== 1;
    for (const cap of graphed) {
      if (renew && this.hasCapability(cap)) await this.removeCapability(cap).catch((err: Error) => this.error(`[house] remove ${cap}: ${err.message}`));
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch((err: Error) => this.error(`[house] add ${cap}: ${err.message}`));
    }
    if (renew) await this.setStoreValue('insights', 1).catch((err: Error) => this.error(`[house] store: ${err.message}`));
    // the alarm: a thermostat or a sensor that has not been working for a while (since 1.7.0)
    if (!this.hasCapability('alarm_generic')) await this.addCapability('alarm_generic').catch((err: Error) => this.error(`[house] add alarm_generic: ${err.message}`));
    const director = await app.getDirector();
    this.director = director;
    this.registerCapabilityListener('heatsmart_house_mode', async (value: string) => {
      director.setHouseMode(value as 'auto' | 'home' | 'away' | 'trip' | 'holiday');
    });
    director.registerHouseDevice({ update: (h) => void this.apply(h, app) });
  }

  private async apply(h: HouseSnapshot, app: HeatSmartAppRef): Promise<void> {
    const set = (cap: string, value: string | boolean | number | null) => this.setCapabilityValue(cap, value).catch((err: Error) => this.error(`[house] ${cap}: ${err.message}`));
    await Promise.all([
      set('heatsmart_house_mode', h.forced ? h.mode : 'auto'),
      set('heatsmart_state', t(app.getLang(), `house.state.${h.mode}`)),
      set('heatsmart_reason', h.reason),
      set('heatsmart_projected_kw', h.projectedKw),
      set('heatsmart_month_peak_kw', h.monthPeakKw),
      set('heatsmart_shed_count', h.shedCount),
      set('heatsmart_savings_today_kwh', h.savingsTodayKwh),
      set('heatsmart_people_home', h.peopleHome),
      set('heatsmart_house_level', h.houseLevel),
      set('alarm_generic', h.problem),
    ]);
  }

  async onUninit(): Promise<void> {
    this.director?.unregisterHouseDevice();
  }
};
