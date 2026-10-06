import Homey from 'homey';
import { HeatSmartAppRef } from '../../lib/appTypes';
import { Director, ZoneSnapshot } from '../../lib/Director';
import { ZoneModeChoice } from '../../lib/types';

module.exports = class RoomDevice extends Homey.Device {
  private zoneId = '';
  private director: Director | null = null;

  async onInit(): Promise<void> {
    this.zoneId = (this.getData() as { id: string }).id;
    const director = await (this.homey.app as unknown as HeatSmartAppRef).getDirector();
    this.director = director;
    this.registerCapabilityListener('target_temperature', async (value: number) => {
      director.setZoneTarget(this.zoneId, value);
    });
    this.registerCapabilityListener('heatsmart_mode', async (value: string) => {
      director.setZoneMode(this.zoneId, value as ZoneModeChoice);
    });
    await director.ensureZone(this.zoneId);
    director.registerRoomDevice(this.zoneId, { update: (s) => void this.apply(s) });
  }

  private async apply(s: ZoneSnapshot): Promise<void> {
    const set = (cap: string, value: string | number | null) =>
      this.setCapabilityValue(cap, value).catch((err: Error) => this.error(`[room ${this.zoneId}] ${cap}: ${err.message}`));
    await Promise.all([
      set('target_temperature', s.target),
      set('measure_temperature', s.roomTemp),
      set('heatsmart_state', s.stateLabel),
      set('heatsmart_reason', s.reasonShort),
      set('heatsmart_mode', s.modeChoice),
    ]);
  }

  async onDeleted(): Promise<void> {
    this.director?.unregisterRoomDevice(this.zoneId);
    await this.director?.removeZone(this.zoneId);
  }

  async onUninit(): Promise<void> {
    this.director?.unregisterRoomDevice(this.zoneId);
  }
};
