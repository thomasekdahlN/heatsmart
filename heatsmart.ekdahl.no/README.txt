HeatSmart makes every room warm at the hour you choose, not just start warming at that hour.

It learns how fast each of your rooms heats up and cools down, from the room's own temperature, the temperature you want and the weather outside, and, after about a month of its own data per room, uses that to start heating at exactly the right time. A graph on every room shows what it has learned against what really happened, so you can see that it is right.

Everything HeatSmart does is explained. Every room shows its temperature as a simple sum, for example "Home plan 21 - 0.9 (mild weather) = 20.1 degrees", and the log tells you why each change was made.

What makes it different:

- Learns every room and heats to be ready on time, using its own thermal model per room.
- Uses the sun: say which way a room's windows face, and it learns how much sunshine warms that room and uses a sun forecast to start heating later or ease off when the sun will do the work. If the forecast is down, it runs without it and tells you.
- Knows who is home: we recommend the Smart Presence app for it; Homey users, presence devices or people you set by hand also work. Visits on a pattern are easy to set up, for example every other week for children who live in two homes.
- Guards the Norwegian capacity tariff (kapasitetsledd): when the hour is heading over your monthly limit it lowers rooms nobody is in first, switches off the hot water tank, then lowers the rest in a fixed, fair order, and brings everything back in the opposite order.
- Looks after the hot water: the tank is never off longer than you allow, and once it has been off it stays on at least as long, so you never run out.
- Uses the power price: stores heat in rooms with heavy floors when spot power is cheap, and coasts when it is expensive.
- Finds open windows with a window sensor or, in rooms without one, from a sudden temperature fall judged against the room's own learned cooling.
- Follows Homey: a new thermostat or sensor in a room is added automatically, and removed devices disappear from the rooms.
- Works with the thermostats you already have. It only sets the wanted temperature, a change made by hand always wins for a while, and you can take a room out at any time to get its original setting back.
- Built in Help tab, in English, Norwegian and Dutch.

HeatSmart needs access to your devices, zones and users so that it can read sensors and presence and set the target temperature on your thermostats, and to your Homey's location so that it can ask for the weather and the sun at your address. It never sends your data anywhere. Outdoor weather comes from the Norwegian Meteorological Institute (MET, the data behind Yr), the sun forecast from Open-Meteo (only for rooms with a direction, at most every 6 hours) and prices from hvakosterstrommen.no; only your approximate location and price area are used.
