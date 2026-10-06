import Homey from 'homey';
import { HeatSmartAppRef } from '../../lib/appTypes';

module.exports = class RoomDriver extends Homey.Driver {
  /** Lists every Homey zone that has a thermostat and does not have a room device yet. */
  async onPairListDevices() {
    const director = await (this.homey.app as unknown as HeatSmartAppRef).getDirector();
    try {
      // the cached device list is at most two minutes old; a full refresh here could make the pairing screen time out
      await director.refreshDevices(120000);
    } catch (err) {
      this.error('[pair] device refresh failed, using the cached list', (err as Error).message);
    }
    const existing = new Set(this.getDevices().map((d) => (d.getData() as { id: string }).id));
    const rooms = director
      .discover()
      .zones.filter((z) => !existing.has(z.id))
      .map((z) => ({ name: z.name, data: { id: z.id } })); // just the room name, no floor in front of it
    this.log(`[pair] ${rooms.length} room(s) offered, ${existing.size} already added`);
    return rooms;
  }
};
