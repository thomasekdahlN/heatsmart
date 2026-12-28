'use strict';

// The widget "Today's calendar": let the house follow another day's Home calendar today (a holiday at home, a day working from home).
module.exports = {
  async getDayCalendar({ homey }) {
    return homey.app.widgetDayCalendar();
  },

  async setWidgetDayCalendar({ homey, body }) {
    return homey.app.widgetSetDayCalendar(body);
  },
};
