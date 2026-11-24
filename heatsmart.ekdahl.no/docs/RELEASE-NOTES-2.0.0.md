# HeatSmart 2.0.0

Endringer siden 1.8.3 (siste commit). Inneholder 1.9.0, 1.10.0, 1.10.1, 1.11.0 og rettingene i 2.0.0.

## Feilretting

- **Rom som forvarmet mange timer for tidlig.** Et rom kunne begynne å varme opp til komforttemperaturen kl. 13 allerede rundt kl. 7, og ble så stående på full varme til kl. 13. Det var to årsaker:
  - **Feil varmetype.** Et rom med luft-til-luft-varmepumpe ble regnet som vannbåren gulvvarme, som bruker rundt 5 timer på 2 °C. Med de nye varmetypene (se under) regnes en luft-til-luft-varmepumpe som et raskt rom: et hopp på 2 °C til kl. 13 starter nå rundt kl. 12.10 i stedet for rundt kl. 6.40.
  - **«Kommer aldri dit».** Når den lærte modellen sa at rommet aldri ville nå temperaturen en kald dag, regnet HeatSmart med 12 timers forvarming. Nå følger forvarmingstiden størrelsen på hoppet.
- **Effektvakten slapp alle vannbårne rom tilbake på noen minutter.** Den slapp ett rom hvert 90. sekund, men en varmepumpe bruker opptil en halvtime før den trekker effekten til et rom igjen. Alle rommene kom derfor tilbake før noe synes på måleren, og en halvtime senere kunne timen gå over grensen så rommene ble senket igjen. Nå regner effektvakten med effekten som er på vei tilbake og venter til den synes. Den sjekker også at effekten holder seg under grensen neste time, ikke bare resten av denne.

## Nytt: varmetype per rom

Hvert rom har en varmetype. Typen avgjør hvor tidlig rommet begynner å varme opp til det er lært (rundt en måned), hvor mye strøm det frigjør å senke det, hvor lenge effektvakten venter på at effekten faller, og besparelsen.

| Varmetype | Øke 2 °C | Miste 2 °C | Strøm per kWh varme |
|---|---|---|---|
| **Panelovn** (standard for nye rom) | 0,6 t | 4 t | 1:1 |
| Elektrisk gulvvarme i betong eller flis | 1,5 t | 6 t | 1:1 |
| Elektrisk gulvvarme under parkett eller laminat | 0,75 t | 2,5 t | 1:1 |
| Luft-til-luft-varmepumpe | 0,5 t | 4 t | delt på COP (se under) |
| Vannbåren gulvvarme i betong | 5 t | 12 t | delt på COP |
| Vannbåren gulvvarme i tregulv | 2,5 t | 6 t | delt på COP |
| Vannbårne radiatorer | 1,25 t | 6 t | delt på COP |
| Peis eller ovn (styrt av Homey) | 0,75 t | 4 t | ingen, med mindre effekten er oppgitt |
| Annet | 1,5 t | 5 t | 1:1 |

Timene gjelder ved 0 °C ute og er bare startverdier. Når rommet har en måned med egne data, tar de lærte verdiene over.

- **Forslag ut fra enheten:** HeatSmart foreslår varmetype ut fra Homey-klassen og termostaten:
  - klassen varmeovn, varmepumpe, aircondition, radiator eller peis
  - en termostat med vifte blir luft-til-luft, en med ventil blir radiatorer
  - en gulvtermostat blir elektrisk eller vannbåren gulvvarme ut fra om den måler effekt
  - alt annet blir panelovn
- **Flere enheter kan velges:** varmeovner, radiatorer, peiser og luft-til-luft-varmepumper kan nå velges for et rom, ikke bare termostater. I et rom som allerede finnes, huker du dem av i romoppsettet. Bare termostater legges til av seg selv, så en oppdatering tar aldri over en ovn ingen har valgt.
- **Peis:** senkes aldri for effektgrensen, får aldri prisutnyttelse og gir ingen besparelse, med mindre du oppgir effekten (en elektrisk peis).

## Endret: varmelagring er borte

Valget «Varmelagring» (Høy, Middels, Lav) er fjernet fra romoppsettet. Bare et gulv lagrer varme som betyr noe, så gulvvarme finnes nå i to typer: i betong og i et lett gulv.

- **Prisutnyttelse** (lagre varme når strømmen er billig, spare når den er dyr) gjelder nå rom som bruker **8 timer eller mer** på å miste 2 °C. Det er lært, eller startverdien for typen. Til læringen tar over, gjelder det bare vannbåren gulvvarme i betong. Før var det valget «Høy».
- **Effektvaktens rekkefølge** følger samme tall: rom som holder på varmen 8 timer eller mer senkes først, så 4–8 timer, så raskere rom.

## Nytt: COP etter utetemperatur

En varmepumpe gir mindre varme per kWh jo kaldere det er. Før brukte HeatSmart ett fast tall (COP 3) i all slags vær.

- Under **Strøm → Varmepumpe** velger du hva som varmer vannet:

  | Hva som varmer vannet | COP |
  |---|---|
  | **Luft-til-vann-varmepumpe** | rundt 4,6 ved +10 °C, 3,6 ved +2, 2,6 ved −7, 2 ved −15 og 1,75 ved −20 |
  | **Bergvarme** | rundt 4 hele vinteren |
  | **Elkjel** | 1 |

- **Justerbar kurve:** kurven kan endres i en tabell, som utetemperaturkurven, og grafen viser COP akkurat nå. «Standardkurve» setter den tilbake.
- **Hvor den brukes:** effektvakten og besparelsen bruker COP ved dagens utetemperatur. Et vannbårent rom med 3 kW varme regnes for eksempel som 0,65 kW strøm ved +10 °C og 1,5 kW ved −15 °C.
- **Luft-til-luft-varmepumper i et rom** har sin egen innebygde kurve (rundt 4 i mildvær, 2 ved −15 °C).
- **Når feltet vises:** når et rom har vannbåren varme eller en effektmåler på varmepumpen er valgt.

## Effektvakten

- **Hvert 15. sekund** i stedet for hvert 10. leser den måleren og planlegger.
- **Effekt på vei tilbake:** rom som nettopp er sluppet tilbake, telles med til effekten synes på måleren, både når den vurderer å slippe flere rom tilbake og når den vurderer å senke. Listen overlever omstart.
- **Elektriske rom** kommer tilbake like raskt som før, fordi effekten deres synes etter et minutt eller to.

## Dette skjer med eksisterende oppsett

Alt flyttes over av seg selv når appen starter:

| Før | Etter |
|---|---|
| Vannbåren eller elektrisk gulvvarme med varmelagring «Lav» | Typen «… i tregulv» eller «… under parkett eller laminat» |
| Gulvvarme med «Middels» eller «Høy» | Typen «… i betong» |
| Varmetypen «Annet» | Regnes nå som et middels raskt rom (1,5 t), ikke som vannbåren gulvvarme |
| COP endret fra 3 | Beholdes som en flat kurve med samme tall |
| COP på standardverdien 3 | Luft-til-vann-kurven |

Lærte modeller brukes som før. Startverdiene gjelder bare rom som ennå ikke har en måned med data.

**Verdt å sjekke etter oppdateringen:**
- Varmetypen på hvert rom, særlig rom med luft-til-luft-varmepumpe og vannbåren gulvvarme som står på «Middels» og egentlig ligger i tregulv.
- Hva som varmer vannet, under Strøm → Varmepumpe.

## Hjelp og dokumentasjon

Hjelpefanen og README (engelsk, norsk og nederlandsk) beskriver varmetypene, COP-kurven og hvordan effektvakten senker og slipper tilbake rom. Diagrammene i PLAN.md er oppdatert.

## Rettet i 2.0.0

- **Forvarming som sto på i timevis.** En forvarming som hadde startet, ble holdt til klokkeslettet selv om rommet var varmt flere timer for tidlig. Nå slippes den hvis rommet er varmt mer enn en time før tiden. Rommet kjøles litt ned, og forvarmingen starter igjen når rommodellen sier at det trengs. Den siste timen holdes den alltid, så rommet ikke dupper rett før tiden.
- **Ferie-rom i effektvakten.** Et rom i Ferie sto først i køen, men ble aldri senket, og effektvakten regnet likevel effekten som frigjort. Nå senkes rom i Ferie aldri. Et senket rom som går over i Ferie, får åpent vindu eller får en temperatur satt for hånd, slippes med en gang.
- **Rom på vei opp ble sluppet straks.** Grensen for hvor mye et senket rom får falle, ble målt fra målet. Et rom som var godt under målet (for eksempel under forvarming), ble derfor sluppet igjen ved neste runde. Nå måles fallet fra der rommet var da det ble senket, hvis det lå under målet.

## Changelog-tekst for App Store

Homey viser bare teksten for versjonen som publiseres, så teksten for 2.0.0 i `.homeychangelog.json` sammenfatter alt siden 1.8.3, i to setninger uten linjeskift:

- **no:** Nye varmetyper for rom (panelovn, gulvvarme i betong eller lett gulv, luft-til-luft-varmepumpe, radiatorer og peis) styrer forvarming, effektvakt og besparelse, og varmepumpens COP følger nå utetemperaturen. Rettet: rom som forvarmet timer for tidlig eller sto varme lenge før tiden, vannbårne rom som kom for fort tilbake etter effektvakten, og rom i Ferie som effektvakten regnet som senket.
- **en:** New heating types for rooms (panel heater, floor heating in concrete or a light floor, air-to-air heat pump, radiators and fireplace) drive preheating, the power guard and the savings, and the heat pump's COP now follows the outdoor temperature. Fixed: rooms that preheated hours too early or stayed warm long before their time, water floors that came back too soon after the power guard, and rooms in Holiday that the power guard counted as lowered.
- **nl:** Nieuwe soorten verwarming per kamer (paneelkachel, vloerverwarming in beton of een lichte vloer, lucht-luchtwarmtepomp, radiatoren en haard) sturen voorverwarmen, de vermogensbewaking en de besparing, en de COP van de warmtepomp volgt nu de buitentemperatuur. Opgelost: kamers die uren te vroeg voorverwarmden of lang voor de tijd warm stonden, waterverwarmde vloeren die te snel terugkwamen na de vermogensbewaking, en kamers in Vakantie die de vermogensbewaking als verlaagd telde.
