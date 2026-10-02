import Homey from 'homey';
import { HeatmindAppRef } from '../../lib/appTypes';
import { Director, HouseSnapshot } from '../../lib/Director';
import { t } from '../../lib/i18n';

module.exports = class HouseDevice extends Homey.Device {
  private director: Director | null = null;

  async onInit(): Promise<void> {
    const app = this.homey.app as unknown as HeatmindAppRef;
    // the on/off switch for dry-run no longer exists
    if (this.hasCapability('heatmind_active')) await this.removeCapability('heatmind_active').catch((err: Error) => this.error(`[house] remove heatmind_active: ${err.message}`));
    for (const cap of ['heatmind_projected_kw', 'heatmind_month_peak_kw', 'heatmind_shed_count']) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch((err: Error) => this.error(`[house] add ${cap}: ${err.message}`));
    }
    const director = await app.getDirector();
    this.director = director;
    this.registerCapabilityListener('heatmind_house_mode', async (value: string) => {
      director.setHouseMode(value as 'auto' | 'home' | 'away' | 'holiday');
    });
    director.registerHouseDevice({ update: (h) => void this.apply(h, app) });
  }

  private async apply(h: HouseSnapshot, app: HeatmindAppRef): Promise<void> {
    const set = (cap: string, value: string | boolean | number | null) => this.setCapabilityValue(cap, value).catch((err: Error) => this.error(`[house] ${cap}: ${err.message}`));
    await Promise.all([
      set('heatmind_house_mode', h.forced ? h.mode : 'auto'),
      set('heatmind_state', t(app.getLang(), `house.state.${h.mode}`)),
      set('heatmind_reason', h.reason),
      set('heatmind_projected_kw', h.projectedKw),
      set('heatmind_month_peak_kw', h.monthPeakKw),
      set('heatmind_shed_count', h.shedCount),
    ]);
  }

  async onUninit(): Promise<void> {
    this.director?.unregisterHouseDevice();
  }
};
