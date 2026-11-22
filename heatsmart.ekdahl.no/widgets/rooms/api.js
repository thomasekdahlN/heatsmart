'use strict';

// The widget "Rooms": every room with its temperature, what it is set to and why, and a mode choice per room.
module.exports = {
  async getRooms({ homey }) {
    return homey.app.widgetRooms();
  },

  async setRoomMode({ homey, body }) {
    return homey.app.widgetSetRoomMode(body);
  },
};
