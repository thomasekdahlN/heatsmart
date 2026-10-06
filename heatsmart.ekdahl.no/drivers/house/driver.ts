import Homey from 'homey';
import { HeatSmartAppRef } from '../../lib/appTypes';
import { t } from '../../lib/i18n';

module.exports = class HouseDriver extends Homey.Driver {
  async onPairListDevices() {
    if (this.getDevices().length > 0) return [];
    const lang = (this.homey.app as unknown as HeatSmartAppRef).getLang();
    return [{ name: t(lang, 'house.deviceName'), data: { id: 'house' } }];
  }
};
