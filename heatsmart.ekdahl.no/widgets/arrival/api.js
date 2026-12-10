'use strict';

// The widget "Coming home": tell HeatSmart when you will be home, so the house is warm then.
module.exports = {
  async getArrival({ homey }) {
    return homey.app.widgetArrival();
  },

  async setArrival({ homey, body }) {
    return homey.app.widgetSetArrival(body);
  },

  async setDayCalendar({ homey, body }) {
    return homey.app.widgetSetDayCalendar(body);
  },
};
