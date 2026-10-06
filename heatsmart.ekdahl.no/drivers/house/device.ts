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
    for (const cap of ['heatsmart_projected_kw', 'heatsmart_month_peak_kw', 'heatsmart_shed_count']) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch((err: Error) => this.error(`[house] add ${cap}: ${err.message}`));
    }
    const director = await app.getDirector();
    this.director = director;
    this.registerCapabilityListener('heatsmart_house_mode', async (value: string) => {
      director.setHouseMode(value as 'auto' | 'home' | 'away' | 'holiday');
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
    ]);
  }

  async onUninit(): Promise<void> {
    this.director?.unregisterHouseDevice();
  }
};
