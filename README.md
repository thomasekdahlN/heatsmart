# HeatSmart

<p align="center"><img src="heatsmart.ekdahl.no/assets/images/large.png" alt="HeatSmart" width="500"></p>

Smart room-by-room heating for Homey Pro. HeatSmart sits on top of the thermostats you already have, sets the wanted temperature hour by hour so each room is warm when it should be, learns how fast every room heats and cools, follows who is home, switches off the hot water tank and lowers rooms to stay under your power limit, and explains every decision.

- App, user guide and development notes: [heatsmart.ekdahl.no/README.md](heatsmart.ekdahl.no/README.md) (Norwegian: [README.no.md](heatsmart.ekdahl.no/README.no.md))
- Specification as built, with diagrams: [PLAN.md](PLAN.md)

HeatSmart was called Heatmind before it got its new name (the old app's version numbers ran up to 0.11, and HeatSmart starts again at 0.5). The app id (`no.ekdahl.heatsmart`), the capability ids (`heatsmart_*`), the folder and this repository all carry the new name. To Homey it is a new app: if you had the old one installed, move over your settings (the settings page can restore a backup, or copy the app settings), re-add the house and room devices and rebuild your flows.
