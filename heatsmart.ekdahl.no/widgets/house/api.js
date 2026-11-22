'use strict';

// The widget "House": the house mode, who is home and when they were last seen.
module.exports = {
  async getHouse({ homey }) {
    return homey.app.widgetHouse();
  },

  async setHouseMode({ homey, body }) {
    return homey.app.widgetSetHouseMode(body);
  },
};
