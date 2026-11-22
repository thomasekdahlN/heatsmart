# HeatSmart 1.1.4

Endringer siden 1.1.2 (siste publiserte versjon). Inneholder 1.1.3 og 1.1.4.

## Feilretting

- **Termostater som ble stående på «Satt for hånd» uten at noen hadde rørt dem.** Når en kommando til en termostat fikk tidsavbrudd (vanlig for Z-Wave- og Zigbee-termostater, særlig på batteri), kom den ofte fram likevel, og termostaten meldte den nye verdien litt senere. HeatSmart tok da sin egen kommando for en endring for hånd og holdt rommet på den verdien i timevis. Nå regnes en slik sen melding som HeatSmarts egen i opptil en time. En annen verdi regnes fortsatt som en ekte endring.

## Tydeligere logg

Loggen sier nå hva som faktisk endret temperaturen, ikke bare hvem som er hjemme:

| Hva skjedde | Før | Nå |
|---|---|---|
| Ny time i komforttemperaturene | Noen er hjemme | Ny komforttemperatur: 21°C |
| Bare været endret seg | Noen er hjemme | Kaldere ute (-5°C) / Mildere ute (8°C) |
| Rommet satt til Hjemme, så ny time | Satt til Hjemme | Ny komforttemperatur: 21°C |
| Noen kom hjem | Noen er hjemme | Minst 1 er hjemme |
| Endret på termostaten, i Homey-appen eller av en flow | Satt for hånd | Endret utenfor HeatSmart, temperatur overstyrt til kl. 16:00 |
| Overstyringen er over | Manuell verdi utløpt | Overstyringen er over |
| Forvarming før timeplanen | Forvarmer for å være varm kl. 06:00 | Forvarmer til komforttemperaturen kl. 06:00 |
| Forvarming før ankomst | Forvarmer til ankomst | Forvarmer til ankomst kl. 17:00 |
| Effektgrensen er over | Effektgrensen ok | Under effektgrensen igjen |
| Boosten er over | Boost over | Boost ferdig |

Også endret:

- «Noen er hjemme» heter nå «Minst 1 er hjemme» overalt, også på huskortet og romkortene.
- Romkortet og regnestykket sier «Endret utenfor HeatSmart» i stedet for «Satt for hånd».
- Linjene for varmtvannsberederen sier hvorfor den ble slått av («for å holde effektgrensen»), og når den slås på igjen, uten å gjenta klokkeslettet.
- «Alltid på» viser til komforttemperaturen i stedet for «Hjemme-kalenderen».
- Temperaturene i loggen har desimalkomma på norsk og nederlandsk («20,5°C»).
- Hjelpen er oppdatert med eksempler på de nye loggtekstene.

## Changelog-tekst for App Store

Homey viser bare teksten for versjonen som publiseres, så de som går fra 1.1.2 til 1.1.4, ser ikke teksten for 1.1.3. Forslag til en samlet tekst for 1.1.4:

- **no:** Rettet: en termostat som fikk en kommando med tidsavbrudd, men tok den imot likevel, ble stående på «Satt for hånd». Loggen sier nå hva som endret temperaturen: ny komforttemperatur, været, sola, prisen eller hvem som kom hjem. «Noen er hjemme» heter nå «Minst 1 er hjemme», og «Satt for hånd» heter «Endret utenfor HeatSmart» med når overstyringen varer til.
- **en:** Fixed: a thermostat that got a command which timed out but took it all the same was left on "Set by hand". The log now says what changed the temperature: a new comfort temperature, the weather, the sun, the price or who came home. "Someone is home" is now "At least 1 is home", and "Set by hand" is now "Changed outside HeatSmart" with the time the override lasts until.
- **nl:** Opgelost: een thermostaat die een commando met een time-out toch ontving, bleef op "Met de hand ingesteld" staan. Het logboek zegt nu wat de temperatuur veranderde: een nieuwe comforttemperatuur, het weer, de zon, de prijs of wie thuiskwam. "Iemand is thuis" is nu "Minstens 1 thuis", en "Met de hand ingesteld" is nu "Buiten HeatSmart gewijzigd" met de tijd tot wanneer het geldt.
