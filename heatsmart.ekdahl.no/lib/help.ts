import type { Lang } from './types';

/**
 * The user guide: shown on the Help tab of the settings page and copied into README.md / README.no.md
 * (`npm run docs` rewrites both). A paragraph starting with "- " is a list item.
 */
interface HelpSection {
  id: string;
  title: Record<Lang, string>;
  body: Record<Lang, string[]>;
}

export const HELP: HelpSection[] = [
  {
    id: 'how',
    title: { en: 'How HeatSmart works', no: 'Slik virker HeatSmart' },
    body: {
      en: [
        'HeatSmart sits on top of the thermostats you already have and only sets their **target temperature**. It never switches heating on or off itself, with one exception: the heating element of a hot water tank, which it can switch off for a while to keep the house under the power limit (see "Hot water tank"). Every minute (and whenever something changes) it works out the right temperature for every room and explains why.',
        'The wanted temperature starts from who is home, the room\'s own table for the hour of the day and the weather, and is then adjusted for preheating before an arrival, cheap or expensive power, open windows, the power limit and anything you set by hand.',
        'HeatSmart only heats. If a room is warmer than wanted, it simply does not heat it and says so; there is no cooling.',
        'HeatSmart sends as few commands to a thermostat as it can, because many thermostats run on batteries and every command costs a little. A **change of state** (someone arrives or leaves, preheating starts, a window opens, the power limit steps in) and a **value you set yourself** are sent at once. When the wanted temperature only drifts a little inside the same state (the weather, the sun or the price moving it), it is held back until it differs by at least **0.4 °C** from what the thermostat holds and **30 minutes** have passed since the last command. A change of **1 °C or more**, such as the next hour of the table, never waits. The value is rounded to the thermostat\'s own step, a value the thermostat did not take (for example because it only accepts whole degrees) is not repeated for **2 hours**, and a thermostat that does not answer is left alone for 5 minutes. So a thermostat can differ by a few tenths of a degree from the number under "Why this temperature?" without anything being wrong.',
        'Under "Why this temperature?" the temperature is worked out as a **sum**, one line per step: the plan from the table, then what the weather, price, power limit or a window added or took away, and the result that is set on the thermostat. Mild weather lowers the plan and cold weather raises it, following the weather curve under Setup. The plan is named after what decided it: **Home plan**, **Away plan**, **Holiday plan**, or **Motion plan** for a room that follows motion (Away plan, no motion when there is none). Only what the sum does not already say is listed besides it, for example who is home for a room that follows people, a house mode you set yourself, or a mode you chose on the room.',
        'The **Overview** shows the house mode, who is home, the power situation, savings and the hot water tank (state and why), one card for every room with the temperature now, the wanted temperature and a short reason. Open "Why this temperature?" for the full chain.',
      ],
      no: [
        'HeatSmart ligger oppå termostatene du allerede har og setter bare **måltemperaturen** på dem. Den slår aldri varmen av eller på selv, med ett unntak: kolben i en varmtvannsbereder, som den kan slå av en stund for å holde huset under effektgrensen (se «Varmtvannsbereder»). Hvert minutt (og når noe endrer seg) regner den ut riktig temperatur for hvert rom og forklarer hvorfor.',
        'Ønsket temperatur starter med hvem som er hjemme, rommets egen tabell for klokketimen og været, og justeres så for forvarming før ankomst, billig eller dyr strøm, åpne vinduer, effektgrensen og alt du har satt manuelt.',
        'HeatSmart varmer bare opp. Er et rom varmere enn ønsket, varmes det ikke, og det står i forklaringen. Det finnes ingen nedkjøling.',
        'HeatSmart sender så få kommandoer til en termostat som mulig, fordi mange termostater går på batteri og hver kommando koster litt. En **endring av tilstand** (noen kommer eller drar, forvarming starter, et vindu åpnes, effektgrensen griper inn) og en **verdi du setter selv** sendes med en gang. Når ønsket temperatur bare forskyver seg litt innenfor samme tilstand (været, sola eller prisen flytter den), holdes den tilbake til den avviker minst **0,4 °C** fra det termostaten står på og det har gått **30 minutter** siden forrige kommando. En endring på **1 °C eller mer**, for eksempel neste time i tabellen, venter aldri. Verdien rundes til termostatens eget steg, en verdi termostaten ikke tok imot (for eksempel fordi den bare tar hele grader) gjentas ikke på **2 timer**, og en termostat som ikke svarer får være i fred i 5 minutter. En termostat kan derfor avvike noen tiendedeler fra tallet under «Hvorfor denne temperaturen?» uten at noe er galt.',
        'Under «Hvorfor denne temperaturen?» regnes temperaturen ut som et **regnestykke**, én linje per steg: planen fra tabellen, så det været, prisen, effektgrensen eller et vindu la til eller trakk fra, og resultatet som settes på termostaten. Mildt vær senker planen og kaldt vær hever den, etter værkurven under Oppsett. Planen får navn etter det som avgjorde den: **Hjemme-plan**, **Borte-plan**, **Ferie-plan**, eller **Bevegelse-plan** for et rom som følger bevegelse (Borte-plan, ingen bevegelse når det ikke er noen). Bare det regnestykket ikke allerede sier står ved siden av, for eksempel hvem som er hjemme for et rom som følger personer, en husmodus du har satt selv, eller en modus du har valgt på rommet.',
        '**Oversikt** viser husmodus, hvem som er hjemme, strømsituasjonen, besparelser og varmtvannsberederen (tilstand og hvorfor), ett kort per rom med temperatur nå, ønsket temperatur og en kort årsak. Åpne «Hvorfor denne temperaturen?» for hele kjeden.',
      ],
    },
  },
  {
    id: 'people',
    title: { en: 'People and the house mode', no: 'Personer og husmodus' },
    body: {
      en: [
        'Everyone you add under People counts for the house. A person gets their presence from a **Homey user**, a **presence device** (for example Smart Presence) or is **manual** (set on the People tab or from a flow, and it stays as set). **We recommend the Smart Presence app** (from the Homey App Store) to detect who is home: it makes one presence device per person, which HeatSmart reads directly together with when the person was last seen. A Homey user also works, but a presence device is the more reliable source. Smart Presence is slow to say that somebody has left, which is why the default "away after" time is only a quarter of an hour.',
        'A person who leaves counts as home for the "away after" time (default 0.25 h) so a short trip does not matter, then as **away**. After the "holiday after" time (default 12 h) they count as **holiday**. A person whose source has not given a reading is left out and marked.',
        '**House mode** is the most present person: Home beats Away beats Holiday. With nobody added, the house counts as home.',
        'The house buttons on the Overview let you decide yourself. Home lasts the configured number of hours (default 6) and ends when someone arrives; Away and Holiday last until you change them. Auto hands the decision back to the people. A filled button is your choice; an outlined button is what Auto has picked.',
      ],
      no: [
        'Alle du legger til under Personer teller for huset. En person får tilstedeværelse fra en **Homey-bruker**, en **tilstedeværelsesenhet** (for eksempel Smart Presence) eller er **manuell** (settes på Personer-fanen eller fra en flow og beholder verdien). **Vi anbefaler appen Smart Presence** (fra Homey App Store) for å registrere hvem som er hjemme: den lager én tilstedeværelsesenhet per person, som HeatSmart leser direkte sammen med når personen sist ble sett. En Homey-bruker fungerer også, men en tilstedeværelsesenhet er den sikreste kilden. Smart Presence er treg med å si at noen har dratt, og derfor er standard «borte etter»-tid bare et kvarter.',
        'Den som drar regnes som hjemme i «borte etter»-tiden (standard 0,25 t), så en kort tur ikke spiller noen rolle, deretter som **borte**. Etter «ferie etter»-tiden (standard 12 t) regnes personen som på **ferie**. En person uten kilde som gir verdi regnes ikke med og merkes.',
        '**Husmodus** er den som er mest til stede: Hjemme slår Borte slår Ferie. Uten personer regnes huset som hjemme.',
        'Husknappene på Oversikt lar deg bestemme selv. Hjemme varer så mange timer som er satt (standard 6) og slutter når noen kommer; Borte og Ferie varer til du endrer. Auto gir avgjørelsen tilbake til personene. En fylt knapp er ditt valg; en knapp med ramme er det Auto har valgt.',
      ],
    },
  },
  {
    id: 'visits',
    title: { en: 'Visits: arrival and departure times', no: 'Opphold: ankomst og avreise' },
    body: {
      en: [
        'Add a visit to a person when they come and go on a pattern, for example children who are with you every other week. A visit has an arrival (weekday and time) and a departure (weekday and time), and which weeks it applies to: every week, odd weeks or even weeks. The week number is the ISO week of the arrival.',
        'The departure is the first matching weekday and time after the arrival. Arriving Sunday 19:00 in odd weeks and leaving Sunday 19:00 means a stay that lasts exactly one week. The page shows the coming visits so you can check the pattern.',
        'Date exceptions add or remove presence for a period (for example a holiday week).',
        'Visits are used to **preheat** the rooms that follow the person before the arrival. Presence itself always comes from the source.',
      ],
      no: [
        'Legg til et opphold på en person som kommer og går etter et mønster, for eksempel barn som er hos deg annenhver uke. Et opphold har ankomst (ukedag og klokkeslett), avreise (ukedag og klokkeslett) og hvilke uker det gjelder: hver uke, oddetallsuker eller partallsuker. Ukenummeret er ISO-uka ankomsten skjer i.',
        'Avreisen er første ukedag og klokkeslett som passer etter ankomsten. Ankomst søndag 19:00 i oddetallsuker og avreise søndag 19:00 gir et opphold på nøyaktig én uke. Siden viser kommende opphold så du kan kontrollere mønsteret.',
        'Datounntak legger til eller fjerner tilstedeværelse for en periode (for eksempel en ferieuke).',
        'Opphold brukes til å **forvarme** rommene som følger personen før ankomst. Selve tilstedeværelsen kommer alltid fra kilden.',
      ],
    },
  },
  {
    id: 'rooms',
    title: { en: 'Rooms and who they follow', no: 'Rom og hvem de følger' },
    body: {
      en: [
        'A room is a Homey zone with at least one thermostat placed directly in it. Add rooms under Rooms with **Add room**; **Remove room** stops HeatSmart controlling it and gives the thermostat its original temperature back, and the settings are kept if you add it again. Before you uninstall the app, remove the rooms (or switch them off): HeatSmart cannot tell an uninstall from a restart, so a thermostat that is lowered at that moment (an open window, the power limit) would otherwise stay at the lowered temperature. The same goes for a thermostat you switch off in a room: it gets its own temperature back at once.',
        'Each room follows one rule: the house (default), specific people, at least N people, **motion in the room**, or **Always on** (the weekday and weekend table whoever is home, nothing smart; see Temperatures). With the motion rule the room is Home while there is motion (plus a hold time) and Away otherwise, but motion never overrides the house: when nobody is home the room follows the house.',
        'A motion sensor that has reported motion for more than 30 minutes without letting go is treated as stuck. It is ignored, and for a room that follows motion it is marked with a warning on the Overview and in the room settings, so you know which sensor to look at. Sensors that are not used are not reported.',
      ],
      no: [
        'Et rom er en Homey-sone med minst én termostat plassert direkte i seg. Legg til rom under Rom med **Legg til rom**; **Fjern rom** stopper HeatSmart fra å styre det og gir termostaten tilbake sin opprinnelige temperatur, og innstillingene beholdes hvis du legger det til igjen. Fjern rommene (eller slå dem av) før du avinstallerer appen: HeatSmart kan ikke skille en avinstallering fra en omstart, så en termostat som akkurat da er senket (åpent vindu, effektgrensen) ellers blir stående på den lave temperaturen. Det samme gjelder en termostat du slår av i et rom: den får sin egen temperatur tilbake med en gang.',
        'Hvert rom følger én regel: huset (standard), bestemte personer, minst N personer, **bevegelse i rommet**, eller **Alltid på** (tabellen for ukedag og helg uansett hvem som er hjemme, ingenting smart; se Temperaturer). Med bevegelsesregelen er rommet Hjemme så lenge det er bevegelse (pluss en holdetid) og ellers Borte, men bevegelse overstyrer aldri huset: når ingen er hjemme følger rommet huset.',
        'En bevegelsessensor som har meldt bevegelse i mer enn 30 minutter uten å slippe regnes som fastlåst. Den ignoreres, og for et rom som følger bevegelse merkes den med en advarsel på Oversikt og i romoppsettet, så du vet hvilken sensor du skal se på. Sensorer som ikke brukes meldes ikke.',
      ],
    },
  },
  {
    id: 'temps',
    title: { en: 'Temperatures', no: 'Temperaturer' },
    body: {
      en: [
        '**Home** has a temperature for each hour of the day, one table for weekdays (Mon–Fri) and one for weekends (Sat–Sun). **The hour in the table is when the room should be at that temperature, not when heating starts**: HeatSmart starts heating early enough to be there on time. The colours run from the coldest hour (blue) to the warmest (red). **Away** and **Holiday** are one temperature each for the whole period. Defaults: Home 21 °C by day and 19 °C at night, Away 17 °C, Holiday 12 °C.',
        'Each room has a minimum and maximum, and a temperature used while a window is open.',
        '**Always on** is a choice for any room under **When should this room be heated?** in the room settings (next to "Whenever the house is occupied", "When specific people are home" and the others). The room then follows its Home table for the day, the weekday table Monday to Friday and the weekend table Saturday and Sunday, **whoever is home**, and **nothing else: there is no smartness in this rule at all**. There is no preheating, no weather curve, no sun, no price shifting, no open-window rule (a window opened in the room changes nothing) and no power guard (the room is never lowered to stay under the limit, and the guard does not count on it). What still applies is what you do yourself and the room\'s own limits: a temperature set by hand on the thermostat wins for its hours, a mode button you press on the room (Home, Away, Holiday, Boost) wins for its hours like for every rule, and the room\'s minimum and maximum hold. It is a setting of the room, not a button: it stays until you choose another rule.',
        'The **weather curve** (Setup) raises the wanted temperature when it is cold outside and lowers it when it is mild, using the smoothed outdoor temperature. The seasonal shift follows the 7-day mean. Away, Holiday, Boost and Always on are not changed by the weather.',
        'The outdoor temperature comes from the outdoor sensor you pick, with the MET Norway forecast (the data behind Yr) as a reserve when the sensor is missing or older than three hours. The forecast is also used for the warmest temperature of the next ten hours.',
      ],
      no: [
        '**Hjemme** har en temperatur for hver time i døgnet, én tabell for ukedager (man–fre) og én for helg (lør–søn). **Klokkeslettet i tabellen er når rommet skal ha temperaturen, ikke når oppvarmingen starter**: HeatSmart starter i god tid, så rommet er varmt akkurat da. Fargene går fra kaldeste time (blå) til varmeste (rød). **Borte** og **Ferie** er én temperatur hver for hele perioden. Standard: Hjemme 21 °C på dagen og 19 °C om natten, Borte 17 °C, Ferie 12 °C.',
        'Hvert rom har minimum og maksimum, og en temperatur som brukes mens et vindu er åpent.',
        '**Alltid på** er et valg for ethvert rom under **Når skal rommet varmes opp?** i romoppsettet (ved siden av «Når huset er i bruk», «Når bestemte personer er hjemme» og de andre). Rommet følger da Hjemme-tabellen for dagen, ukedagstabellen mandag til fredag og helgetabellen lørdag og søndag, **uansett hvem som er hjemme**, og **ingenting annet: det er ingen smarthet i denne regelen i det hele tatt**. Ingen forvarming, ingen værkurve, ingen sol, ingen prisutnyttelse, ingen regel for åpent vindu (et vindu som åpnes i rommet endrer ingenting) og ingen effektvakt (rommet senkes aldri for å holde seg under grensen, og vakten regner ikke med det). Det som gjelder er det du gjør selv og rommets egne grenser: en temperatur satt for hånd på termostaten vinner i sine timer, en modusknapp du trykker på rommet (Hjemme, Borte, Ferie, Boost) vinner i sine timer som for alle regler, og rommets minimum og maksimum holder. Det er en innstilling på rommet, ikke en knapp: det varer til du velger en annen regel.',
        '**Værkurven** (Oppsett) hever ønsket temperatur når det er kaldt ute og senker den når det er mildt, ut fra glattet utetemperatur. Sesongskiftet følger 7-dagers snitt. Borte, Ferie, Boost og Alltid på påvirkes ikke av været.',
        'Utetemperaturen kommer fra utesensoren du velger, med MET Norge-prognosen (dataene bak Yr) som reserve når sensoren mangler eller er eldre enn tre timer. Prognosen brukes også til høyeste temperatur de neste ti timene.',
      ],
    },
  },
  {
    id: 'storage',
    title: { en: 'Thermal storage, preheating and learning', no: 'Varmelagring, forvarming og læring' },
    body: {
      en: [
        '**Thermal storage** says how slowly a room warms up and cools down. **High**: heavy floors such as concrete or tile. **Medium**: parquet on concrete or a light screed. **Low**: wood, laminate or vinyl. It is only the starting point: HeatSmart learns the real values for each room, and once a room has a month of its own data the learned values take over.',
        '**Preheating** starts early enough for the room to be at the wanted temperature on time, always and in every room, with nothing to switch on. It applies when someone arrives (from a visit, a flow or "coming home") and when the Home table steps up to a higher temperature, for example from 19 °C at night to 21 °C at 06:00: HeatSmart looks up to 12 hours ahead and starts when the room model says the room needs the time that is left, plus 10 % and 15 minutes. A slow room (high thermal storage) starts earlier than a fast one, and a room that is already warm enough does not start at all. The reason says "Preheating to be warm at 06:00". A room in **Always on** never preheats: it is at the table\'s temperature at the hour the table says, and not before.',
        '**Learning is always on and part of how every room is controlled; there is nothing to switch.** HeatSmart learns how fast each room warms up and cools down, from the room\'s own temperature, the wanted temperature and the outdoor temperature, and uses what it learns actively: for the start time of every preheat, for price coasting and for the power guard\'s estimates. One model per room, dT/dt = H·u − k·(T − outdoor) + S·sun, where T is the room temperature, u whether the room is heating, H how fast it warms at full heat, k how fast it loses heat and S how much the sun warms the room (only for rooms with a direction, see "The sun"). Every five minutes HeatSmart records the room temperature, the wanted temperature, the outdoor temperature and whether it is heating, and refits the model every hour. The model is fitted on a **sliding month**: the readings of the last 30 days are kept every 5 minutes, and newer data counts more (half-life two weeks). Older readings are squeezed into one summary per hour (temperature, target, outdoor temperature, how much of the hour the heat was on, and the sunlight) and kept for **four months** in a rolling window, together with the hourly sun forecast of the same period. It all stays on your Homey and takes a few megabytes. **A room has to collect a month of data first.** The thermal storage choice is used until the readings span 28 days and hold at least 48 hours with the heat on and 48 hours with it off, on at least 10 different days each: a week is one week\'s weather and habits, and says too little about the room. The room settings show how far it has come ("Collecting data: 12 of 28 days"). After that the window keeps sliding and the model follows the room and the seasons. If the last month no longer holds enough of both kinds (a warm summer without heating), the last good model is kept until a month that does replaces it.',
        'The graphs on a room (**Last 24 hours**, and **What the room has learned** over 48 hours) draw these lines:',
        '- **Room** (solid line): the measured temperature.',
        '- **Target** (dashed blue): the temperature HeatSmart has set on the thermostat.',
        '- **Outdoor** (thin grey): the outdoor temperature.',
        '- **Model** (dashed purple, 48-hour graph): what the room model predicted from the heat and the outdoor temperature, restarted from the real temperature every 3 hours. The closer it follows the solid line, the better the model.',
        '- **Heat on** (the amber bar along the bottom): the periods when the room is calling for heat. It comes from the thermostat\'s own signal when it has one (its on/off or heating state, or a floor thermostat that draws power). If the thermostat gives no signal, a period counts as heat on when the room is more than 0.3 °C below the target. It does not measure how much heat is delivered, only whether heat is wanted.',
        '**Every graph can be enlarged:** click it (the small "⤢" in its corner) to open it large. In the large view you zoom with the mouse wheel or two fingers (the + and − buttons and the keys + and − do the same), move along the time axis by dragging (or with the arrow buttons and keys), and double-click to zoom in on a place. The times on the axis follow the zoom, from every day for a week down to every ten minutes. Hold the pointer (or a finger) over the graph to read the exact values of every line at that moment. **⇕** fits the height to what is shown, so a small change becomes visible; **⟲** shows everything again; Esc or ✕ closes. This applies to all graphs: price, hourly power, the room graphs, the model graphs and the sun heating graphs.',
        'Flat lines are normal: when the room is at the target and the heat is off, everything runs level. The amber bar shows when heat is used, and the learning uses it to tell heating from cooling. Under the model graph, a second graph shows how many hours the room needs to warm up to 21 °C by outdoor temperature, so you can judge whether the model is right.',
      ],
      no: [
        '**Varmelagring** sier hvor sakte et rom varmes opp og kjøles ned. **Høy**: tunge gulv som betong eller fliser. **Middels**: parkett på betong eller lett avrettingsmasse. **Lav**: tre, laminat eller vinyl. Det er bare utgangspunktet: HeatSmart lærer de ekte verdiene for hvert rom, og når et rom har en måned med egne data tar de lærte verdiene over.',
        '**Forvarming** starter tidlig nok til at rommet har ønsket temperatur i tide, alltid og i alle rom, uten noe du må slå på. Den gjelder når noen kommer (fra et opphold, en flow eller «kommer hjem») og når Hjemme-tabellen går opp til høyere temperatur, for eksempel fra 19 °C om natten til 21 °C kl. 06:00: HeatSmart ser opptil 12 timer fram og starter når romsmodellen sier at rommet trenger den tiden som er igjen, pluss 10 % og 15 minutter. Et tregt rom (høy varmelagring) starter tidligere enn et raskt, og et rom som allerede er varmt nok starter ikke i det hele tatt. Årsaken står som «Forvarmer for å være varm kl. 06:00». Et rom i **Alltid på** forvarmer aldri: det har tabellens temperatur på klokkeslettet tabellen sier, og ikke før.',
        '**Læring er alltid på og en del av styringen av hvert rom; det er ingenting å slå av.** HeatSmart lærer hvor fort hvert rom varmes opp og kjøles ned, ut fra rommets egen temperatur, ønsket temperatur og utetemperaturen, og bruker det aktivt: til starttidspunktet for all forvarming, til prisutnyttelse og til effektvaktens anslag. Én modell per rom, dT/dt = H·u − k·(T − ute) + S·sol, der T er romtemperaturen, u om rommet varmes, H hvor fort det varmes opp ved full varme, k hvor fort det mister varme og S hvor mye sola varmer rommet (bare for rom med retning, se «Sola»). Hvert femte minutt lagrer HeatSmart romtemperatur, ønsket temperatur, utetemperatur og om det varmes, og tilpasser modellen hver time. Modellen tilpasses på en **glidende måned**: målingene fra de siste 30 dagene lagres hvert 5. minutt, og nyere data teller mer (halveringstid to uker). Eldre målinger slås sammen til ett sammendrag per time (temperatur, mål, utetemperatur, hvor mye av timen varmen var på, og sollys) og lagres i **fire måneder** i et rullerende vindu, sammen med timesprognosen for sol i samme periode. Alt blir på din Homey og tar noen få megabyte. **Et rom må samle en måned med data først.** Valget av varmelagring brukes til målingene dekker 28 dager og inneholder minst 48 timer med varmen på og 48 timer med den av, fordelt på minst 10 ulike dager hver: en uke er én ukes vær og vaner, og sier for lite om rommet. Romoppsettet viser hvor langt det har kommet («Samler data: 12 av 28 dager»). Deretter glir vinduet videre, og modellen følger rommet og årstidene. Hvis den siste måneden ikke lenger har nok av begge deler (en varm sommer uten oppvarming), beholdes den siste gode modellen til en måned som har det, tar over.',
        'Grafene på et rom (**Siste 24 timer**, og **Hva rommet har lært** over 48 timer) tegner disse linjene:',
        '- **Rom** (hel linje): målt temperatur.',
        '- **Mål** (stiplet blå): temperaturen HeatSmart har satt på termostaten.',
        '- **Ute** (tynn grå): utetemperaturen.',
        '- **Modell** (stiplet lilla, 48-timersgrafen): det romsmodellen spådde ut fra varmen og utetemperaturen, startet på nytt fra den ekte temperaturen hver 3. time. Jo nærmere den følger den hele linjen, desto bedre er modellen.',
        '- **Varme på** (den gule stolpen nederst): periodene da rommet ber om varme. Den kommer fra termostatens eget signal når den har ett (av/på eller varmetilstand, eller en gulvtermostat som trekker effekt). Gir termostaten ikke signal, regnes en periode som varme på når rommet er mer enn 0,3 °C under målet. Den måler ikke hvor mye varme som leveres, bare om det er bedt om varme.',
        '**Alle grafer kan forstørres:** klikk på den (den lille «⤢» i hjørnet) for å åpne den stor. I den store visningen zoomer du med musehjulet eller to fingre (knappene + og − og tastene + og − gjør det samme), flytter deg langs tidsaksen ved å dra (eller med pilknappene og piltastene), og dobbeltklikker for å zoome inn på et sted. Tidene på aksen følger zoomen, fra hver dag for en uke ned til hvert tiende minutt. Hold pekeren (eller en finger) over grafen for å lese de nøyaktige verdiene for hver linje i det øyeblikket. **⇕** tilpasser høyden til det som vises, så en liten endring blir synlig; **⟲** viser alt igjen; Esc eller ✕ lukker. Dette gjelder alle grafer: pris, timesforbruk, romgrafene, modellgrafene og soloppvarmingsgrafene.',
        'Flate linjer er normalt: når rommet er på målet og varmen er av, går alt rett fram. Den gule stolpen viser når varme brukes, og læringen bruker den til å skille oppvarming fra nedkjøling. Under modellgrafen viser en ny graf hvor mange timer rommet trenger for å varmes opp til 21 °C etter utetemperatur, så du kan vurdere om modellen stemmer.',
      ],
    },
  },
  {
    id: 'sun',
    title: { en: 'The sun', no: 'Sola' },
    body: {
      en: [
        'Sunshine through the windows can heat a room for free, and how much depends on which way the windows face. Under **Direction the windows face** in a room\'s settings you choose north, north-east, east, south-east, south, south-west, west or north-west. A room with no direction chosen leaves the sun out, exactly as before.',
        'For rooms with a direction HeatSmart fetches an hourly **sun forecast** (direct and diffuse sunlight, from Open-Meteo, which needs no account) and works out how much of it reaches that room\'s windows from where the sun is in the sky at each hour. The room model then gets one more term: how many degrees per hour full sunshine on the windows warms **this** room. It is learned from the room\'s own history, like the rest of the model, and starts at zero. It is only used once the room has a model of its own and at least 60 hours of sunshine on the windows, on at least 14 different days; in a dark winter that may take a while, and until then the room runs as it does without the sun.',
        'To see what a room has learned about the sun, open the room under Rooms: **Sun heating** shows two graphs from the last 7 days. The first replays the room model on the real outdoor temperature and the real sunlight, once with the sun the room has learned and once without it, against the temperature that was measured; amber bars along the bottom are the sunlight on the windows, and the average error of each model line is written under it. If the line with the sun is closer to the measured one, the room has learned something true about the sun. The second graph shows, for each strength of sunlight, how many degrees per hour the room warmed beyond what the model without the sun explains, against the straight line the learned sun term draws. Rooms without a direction do not show it at all; a room that has not yet seen enough sunshine says what is missing.',
        'When the room has learned how the sun warms it, HeatSmart uses the forecast in two ways:',
        '- **Preheating** is simulated hour by hour with the sunshine on the way, so a room that the sun will warm starts heating later.',
        '- **The sun doing the work:** when the forecast and the model say the sun will lift the room above its target within the next three hours, the target is lowered by that much (at most 1 °C), so the heat is not used when the sun is about to do the job. The reason reads "Sun on its way: no extra heat needed" and the sum shows it as a line. It is only used in Home mode, never in Boost, Away or Holiday.',
        'The sun forecast is fetched **at most once every 6 hours**, also across restarts, and only when at least one room has a direction. Only your approximate position (two decimals) is sent. **If the forecast cannot be fetched, HeatSmart runs exactly as it does without it**: nothing changes in the heating, a warning appears on the Overview, the Log says so and you get a notification. It tries again after 6 hours and says when it is back.',
      ],
      no: [
        'Sol gjennom vinduene kan varme opp et rom gratis, og hvor mye avhenger av hvilken vei vinduene vender. Under **Himmelretning for vinduene** i et romoppsett velger du nord, nordøst, øst, sørøst, sør, sørvest, vest eller nordvest. Et rom uten valgt retning tar ikke med sola, akkurat som før.',
        'For rom med retning henter HeatSmart en timesvis **solprognose** (direkte og diffust sollys, fra Open-Meteo, som ikke trenger konto) og regner ut hvor mye av den som når vinduene til det rommet, ut fra hvor sola står på himmelen hver time. Romsmodellen får da ett ledd til: hvor mange grader per time full sol på vinduene varmer **dette** rommet. Det læres fra rommets egen historikk, som resten av modellen, og starter på null. Det brukes først når rommet har en egen modell og minst 60 timer med sol på vinduene, fordelt på minst 14 ulike dager; i en mørk vinter kan det ta tid, og til da kjører rommet som uten sola.',
        'For å se hva et rom har lært om sola, åpne rommet under Rom: **Soloppvarming** viser to grafer fra de siste 7 dagene. Den første spiller modellen av på den virkelige utetemperaturen og det virkelige sollyset, én gang med den sola rommet har lært og én gang uten, mot temperaturen som ble målt; gule stolper langs bunnen er sollyset på vinduene, og gjennomsnittlig avvik for hver modelllinje står under. Er linjen med sol nærmere den målte, har rommet lært noe sant om sola. Den andre grafen viser, for hver styrke på sollyset, hvor mange grader per time rommet varmet seg utover det modellen uten sol forklarer, mot den rette linjen det lærte solleddet tegner. Rom uten retning viser den ikke i det hele tatt; et rom som ikke har sett nok sol ennå, sier hva som mangler.',
        'Når rommet har lært hvordan sola varmer det, bruker HeatSmart prognosen på to måter:',
        '- **Forvarmingen** simuleres time for time med sola som er på vei, så et rom sola vil varme starter varmen senere.',
        '- **Sola gjør jobben:** når prognosen og modellen sier at sola vil løfte rommet over målet de neste tre timene, senkes målet like mye (maks 1 °C), så varmen ikke brukes når sola er i ferd med å ta jobben. Årsaken står som «Sol på vei: trenger ikke mer varme», og regnestykket viser den som en linje. Den brukes bare i Hjemme-modus, aldri i Boost, Borte eller Ferie.',
        'Solprognosen hentes **høyst hver 6. time**, også på tvers av omstarter, og bare når minst ett rom har en retning. Bare omtrentlig posisjon (to desimaler) sendes. **Kan ikke prognosen hentes, kjører HeatSmart akkurat som uten den**: ingenting endres i oppvarmingen, en advarsel vises på Oversikt, Loggen sier det og du får en beskjed. Den prøver igjen etter 6 timer og sier fra når den er tilbake.',
      ],
    },
  },
  {
    id: 'windows',
    title: { en: 'Windows and doors', no: 'Vinduer og dører' },
    body: {
      en: [
        'Pick what each contact sensor in a room is: window, exterior door or interior door. Interior doors are ignored. When a window or exterior door has been open for the open delay (default 120 s) the room is lowered to its window temperature (default 12 °C), and restored after it has been closed for the close delay. A room in **Always on** is not lowered by an open window.',
        '**Rooms without a window or exterior door sensor** detect an open window automatically from the room temperature (not rooms in Always on). HeatSmart assumes a window is open when all of this is true:',
        '- the temperature has fallen **at least 2 °C within 10 minutes**, and the last three readings are all at least that far below the warm one (one odd reading is not enough)',
        '- the fall is at least 6 °C per hour, and **at least six times faster than the room cools by itself**. HeatSmart knows the room\'s own cooling from what it has learned (the loss rate times the difference to the outdoor temperature), so a leaky room or a very cold day does not fool it',
        '- it is at least 8 °C colder outside than in the room',
        '- HeatSmart did not lower the temperature itself in the last 45 minutes (the room is then supposed to fall), and did not raise it in the last 30 minutes (a thermostat\'s reading can jump when the heat comes on)',
        '- the fall is at most 5 °C: more than that in so few minutes is a faulty sensor reading, which is ignored',
        'The room is then treated like a room with an open window: it is lowered to the window temperature. It is considered closed again when the temperature is **back up at least 0.5 °C from the lowest point**, or after 30 minutes at the latest. After that the detection rests for 30 minutes so the room does not swing back and forth.',
        'The reason and the log say how big the fall was, for example "Open window (temperature fell 1.2° in 4 min)". If you get false alarms or missed windows, look at the size of the fall in the log, or add a window sensor to the room: a sensor always wins over the guess.',
      ],
      no: [
        'Velg hva hver kontaktsensor i et rom er: vindu, ytterdør eller innerdør. Innerdører ignoreres. Når et vindu eller en ytterdør har vært åpen i åpne-forsinkelsen (standard 120 s) senkes rommet til vindustemperaturen (standard 12 °C), og det gjenopprettes etter at det har vært lukket i lukke-forsinkelsen. Et rom i **Alltid på** senkes ikke av et åpent vindu.',
        '**Rom uten vindus- eller ytterdørsensor** oppdager åpent vindu automatisk ut fra romtemperaturen (ikke rom i Alltid på). HeatSmart regner med at et vindu er åpent når alt dette stemmer:',
        '- temperaturen har falt **minst 2 °C på 10 minutter**, og de tre siste målingene er alle minst så langt under den varme (én rar måling er ikke nok)',
        '- fallet er minst 6 °C i timen, og **minst seks ganger raskere enn rommet kjøles ned av seg selv**. HeatSmart kjenner rommets egen nedkjøling fra det den har lært (tapsraten ganger forskjellen til utetemperaturen), så et rom som lekker varme eller en veldig kald dag lurer den ikke',
        '- det er minst 8 °C kaldere ute enn i rommet',
        '- HeatSmart har ikke selv senket temperaturen de siste 45 minuttene (da skal rommet falle), og ikke hevet den de siste 30 minuttene (en termostats måling kan hoppe når varmen slås på)',
        '- fallet er høyst 5 °C: mer enn det på så få minutter er en feil sensormåling, som ignoreres',
        'Rommet behandles da som et rom med åpent vindu: det senkes til vindustemperaturen. Vinduet regnes som lukket igjen når temperaturen er **minst 0,5 °C opp fra bunnen**, eller senest etter 30 minutter. Etter det hviler deteksjonen i 30 minutter, så rommet ikke svinger fram og tilbake.',
        'Årsaken og loggen sier hvor stort fallet var, for eksempel «Åpent vindu (temperaturen falt 1,2° på 4 min)». Får du falske alarmer eller vindu som ikke oppdages, se på størrelsen på fallet i loggen, eller legg til en vindussensor i rommet: en sensor vinner alltid over gjetningen.',
      ],
    },
  },
  {
    id: 'power',
    title: { en: 'Power limit (capacity tariff)', no: 'Effektgrense (kapasitetsledd)' },
    body: {
      en: [
        'The **Energy** tab has three framed parts for this. **Power meters**: the **power meter for the whole house** is what the power guard reads (without it nothing is switched off), and the **power meter for the heat pump** is optional: it is only used to estimate how many kW switching off a water-floor room frees, by sharing the heat pump\'s power between the water-floor rooms that call for heat. Without it a water-floor room counts as 0.4 kW unless you give its kW. The meter does not control the heat pump. **Power limit**: on or off, how far below the limit lowering starts, and the limit for each month. **Grid fee (capacity tariff)**: your tariff steps.',
        'Your grid fee depends on the highest hourly average power on the three highest days of the month. Set the limit per month (default 10 kW November–March and 5 kW the rest of the year) and your tariff steps (defaults are Lede\'s prices including VAT). A step starts at its From value and ends just below the next one.',
        'When the hour is heading above the limit, HeatSmart lowers rooms for a short time, switches off the hot water tank, and restores them one at a time. **Max lowering (°C)** (default 2) and **Max lowering time (min)** (default 180) limit how far and how long a room is lowered. Rooms in manual, boost, **Always on** or with an open window are not lowered. HeatSmart tries to stay under the limit but cannot promise it: it can only lower the heating and switch off the hot water tank, so other loads such as a car charger or cooking can still push the hour over. When heating alone cannot do it, the Overview says so and the flow trigger "Heating alone cannot keep under the limit" fires.',
        '**The order is fixed unless you change it**: first rooms nobody is in (Away or Holiday), then the hot water tank, then rooms with **high** thermal storage, then **medium**, then **low**, and last rooms that follow motion with someone in them. Among rooms of the same kind they are sorted by disadvantage per freed kW, which in practice means the one that frees the most power goes first. Everything comes back in exactly the opposite order: low storage first, the hot water tank last. A **priority** number on a room or on the tank replaces its place in the order (rooms go from 0.5 to 5 and a lower number goes off earlier; the tank is 0.75 when the priority is empty).',
        'Water floors react slowly: lowering a room does not cut the heat pump power at once, only after the pump no longer has to heat it. The delay setting tells the guard how long that takes. If the thermostat does not measure its own power, the kW number you give is used to estimate how much a room can save.',
      ],
      no: [
        'Fanen **Strøm** har tre rammer for dette. **Effektmålere**: **effektmåleren for hele huset** er det effektvakten leser (uten den slås ingenting av), og **effektmåleren for varmepumpen** er valgfri: den brukes bare til å anslå hvor mange kW det frigjør å slå av et rom med vannbåren varme, ved å dele varmepumpens effekt på rommene med vannbåren varme som ber om varme. Uten den regnes et slikt rom som 0,4 kW hvis du ikke oppgir kW. Måleren styrer ikke varmepumpen. **Effektgrense**: på eller av, hvor langt under grensen senkingen starter, og grensen for hver måned. **Nettleie (kapasitetsledd)**: trinnene i tariffen din.',
        'Nettleien din avhenger av høyeste timesnitt av effekt på de tre dyreste dagene i måneden. Sett grensen per måned (standard 10 kW november–mars og 5 kW resten av året) og trinnene i tariffen din (standard er Ledes priser inkl. mva). Et trinn begynner ved Fra-verdien og slutter like under neste.',
        'Når timen er på vei over grensen, senker HeatSmart rom en kort stund, slår av varmtvannsberederen og gjenoppretter dem ett om gangen. **Maks senking (°C)** (standard 2) og **Maks senking i (min)** (standard 180) begrenser hvor mye og hvor lenge et rom senkes. Rom i manuell, boost, **Alltid på** eller med åpent vindu senkes ikke. HeatSmart prøver å holde seg under grensen, men kan ikke love det: den kan bare senke varmen og slå av varmtvannsberederen, så andre laster som bilbader eller matlaging kan fortsatt presse timen over. Klarer ikke varmen alene det, sier Oversikt fra, og flow-utløseren «Varmen alene klarer ikke holde seg under grensen» utløses.',
        '**Rekkefølgen er fast hvis du ikke endrer den**: først rom ingen er i (Borte eller Ferie), så varmtvannsberederen, så rom med **høy** varmelagring, så **middels**, så **lav**, og sist rom som følger bevegelse med noen i. Blant rom av samme slag sorteres de etter ulempe per frigjort kW, som i praksis betyr at det som frigjør mest effekt går først. Alt kommer tilbake i nøyaktig motsatt rekkefølge: lav lagring først, varmtvannsberederen sist. Et **prioritetstall** på et rom eller på berederen erstatter plassen i rekkefølgen (rom går fra 0,5 til 5 og lavere tall går av tidligere; berederen er 0,75 når prioriteten er tom).',
        'Vannbåren gulvvarme reagerer sakte: å senke et rom kutter ikke varmepumpeeffekten med en gang, bare etter at pumpen ikke lenger må varme det. Forsinkelsesinnstillingen forteller vakten hvor lang tid det tar. Måler ikke termostaten egen effekt, brukes kW-tallet du oppgir til å anslå hvor mye et rom kan spare.',
      ],
    },
  },
  {
    id: 'hotwater',
    title: { en: 'Hot water tank', no: 'Varmtvannsbereder' },
    body: {
      en: [
        'HeatSmart can switch the heating element of your hot water tank off for a while when the house draws too much power. Hot water keeps for hours, so it is a better load to take off than a room. It is set up on the Energy tab, below the grid fee, and is always there: every house has one, so there is nothing to add, and it is always called the hot water tank. It is not a room and is not listed with the rooms.',
        'Pick the **switch or socket** that powers the element; the list shows when each device was last seen. If the element has a power meter you can pick it with the other power meters at the top of the Energy tab. Without a meter, type the **power in kW** the element draws when it heats (default 2 kW): HeatSmart uses that number to know how much switching it off saves.',
        '**Priority**: empty (the default) means the tank is switched off right after the rooms nobody is in and before every room someone may use, and switched on again just before those rooms. A number puts it among the rooms, which go from 0.5 to 5: a lower number goes off earlier.',
        'Two rules make sure you always have hot water:',
        '- **Longest time off in a row** (default 240 minutes, 4 hours): after that the element is switched on again, even if the power is still high.',
        '- **It stays on as long as it was off**: when the element has been off for 50 minutes it must then be on for at least 50 minutes before it can be switched off again.',
        'HeatSmart only switches on what it has switched off itself. If you switch the element off by hand it is left alone, and it is never switched off while the switch is unavailable.',
        'The Overview shows the tank with its state and why. When it is off it says when it went off and what the house was drawing (now, the expected hour average and the limit), and when it will be on again at the latest. When it is on after a stop it says why it came on and when it may be switched off again. Every switch off and on is also written to the Log with the same information.',
      ],
      no: [
        'HeatSmart kan slå av kolben i varmtvannsberederen en stund når huset trekker for mye strøm. Varmtvann holder seg i timevis, så den er en bedre last å ta av enn et rom. Den settes opp på fanen Strøm, under nettleien, og er alltid der: alle hus har en, så det er ingenting å legge til, og den heter alltid varmtvannsberederen. Den er ikke et rom og vises ikke sammen med rommene.',
        'Velg **bryteren eller stikket** som gir strøm til kolben; listen viser når hver enhet sist ble sett. Har kolben en effektmåler kan du velge den sammen med de andre effektmålerne øverst på fanen Strøm. Uten måler skriver du inn **effekten i kW** kolben trekker når den varmer (standard 2 kW): HeatSmart bruker tallet til å vite hvor mye det sparer å slå den av.',
        '**Prioritet**: tom (standard) betyr at berederen slås av rett etter rommene ingen er i og før alle rom noen kan bruke, og på igjen like før de rommene. Et tall plasserer den blant rommene, som går fra 0,5 til 5: lavere tall går av tidligere.',
        'To regler sørger for at du alltid har varmt vann:',
        '- **Lengste tid av i strekk** (standard 240 minutter, 4 timer): etter det slås kolben på igjen, selv om effekten fortsatt er høy.',
        '- **Den står på like lenge som den var av**: har kolben vært av i 50 minutter, må den stå på minst 50 minutter før den kan slås av igjen.',
        'HeatSmart slår bare på det den selv har slått av. Slår du kolben av for hånd, lar HeatSmart den være, og den slås aldri av mens bryteren er utilgjengelig.',
        'Oversikt viser berederen med tilstand og hvorfor. Når den er av, står det når den gikk av og hva huset trakk (nå, ventet timesnitt og grensen), og når den senest er på igjen. Når den er på etter et stopp, står det hvorfor den kom på og når den kan slås av igjen. Hver avslåing og påslåing skrives også til Loggen med samme opplysninger.',
      ],
    },
  },
  {
    id: 'price',
    title: { en: 'Price, savings and heat pump', no: 'Pris, besparelse og varmepumpe' },
    body: {
      en: [
        'Choose **spot** price (zone NO1–NO5, prices from hvakosterstrommen.no, with VAT) or a **fixed** price (default 0.50 NOK/kWh). With spot price, rooms with high thermal storage automatically store up to 1 °C of heat when power is cheap and coast when it is expensive; the room says so as the reason.',
        '**Other charges** (grid energy charge and taxes, default 0.2442 NOK/kWh, Lede\'s prices including VAT) are used for the savings estimate. The savings use the heat pump efficiency (COP, default 3): how many kWh of heat the pump delivers per kWh of electricity, typically 2 to 4, for any kind of heat pump. Electric floors always count as 1. The input is under **Heat pump** on the Energy tab and appears once you have picked a power meter for the heat pump; until then 3 is used.',
      ],
      no: [
        'Velg **spotpris** (sone NO1–NO5, priser fra hvakosterstrommen.no, med mva) eller **fast** pris (standard 0,50 kr/kWh). Med spotpris lagrer rom med høy varmelagring automatisk opptil 1 °C varme når strømmen er billig og koser seg på det når den er dyr; rommet sier det som årsak.',
        '**Andre kostnader** (nettleie energiledd og avgifter, standard 0,2442 kr/kWh, Ledes priser inkl. mva) brukes til besparelsesanslaget. Besparelsen bruker varmepumpens virkningsgrad (COP, standard 3): hvor mange kWh varme pumpen gir per kWh strøm, typisk 2 til 4, for alle typer varmepumpe. Elektriske gulv regnes alltid som 1. Feltet står under **Varmepumpe** på fanen Strøm og vises når du har valgt en effektmåler for varmepumpen; til da brukes 3.',
      ],
    },
  },
  {
    id: 'manual',
    title: { en: 'Manual changes and mode buttons', no: 'Manuelle endringer og modusknapper' },
    body: {
      en: [
        'If you change the temperature directly on a thermostat, HeatSmart respects it for a number of hours (default 4) and says so as the reason. The mode buttons on a room (Auto, Home, Away, Holiday, Boost) last for a number of hours too (default 4); Boost heats 1 °C above the Home temperature for its hours (default 4). The times are set under Setup.',
        'On the buttons, a filled button with a check mark is your choice and an outlined button with a dot is what Auto has picked right now. The room also shows its state now, for example manual, window open or lowered.',
      ],
      no: [
        'Endrer du temperaturen direkte på en termostat, respekterer HeatSmart det i et antall timer (standard 4) og sier det som årsak. Modusknappene på et rom (Auto, Hjemme, Borte, Ferie, Boost) varer også et antall timer (standard 4); Boost varmer 1 °C over Hjemme-temperaturen i sine timer (standard 4). Tidene settes under Oppsett.',
        'På knappene er en fylt knapp med hake ditt valg og en knapp med ramme og prikk det Auto har valgt akkurat nå. Rommet viser også tilstanden nå, for eksempel manuell, vindu åpent eller senket.',
      ],
    },
  },
  {
    id: 'devices',
    title: { en: 'Devices: adding and removing', no: 'Enheter: legge til og fjerne' },
    body: {
      en: [
        'The room list follows Homey. Devices that no longer exist (thermostats, window and door contacts, motion sensors, room temperature sensor) are dropped from the rooms, a thermostat that has moved to another HeatSmart room moves with it, and a **new thermostat in a room HeatSmart controls is active from the start**.',
        '**New window/door contacts and motion sensors are added to the room they are placed in.** An unrecognised contact becomes a window and interior doors are skipped. A sensor you remove from a room is not added back. A room temperature sensor is never picked automatically. The motion sensors of a room are only listed in the room settings when the room follows motion, since they are used for nothing else; they are still added in the background, and a stuck sensor is only pointed out for a room that follows motion.',
        'Optionally add the **HeatSmart house** device and a **Room** device for each room in Homey (Devices, add device, HeatSmart, listed under your brands) for tiles and flows. Control works without them.',
      ],
      no: [
        'Romlisten følger Homey. Enheter som ikke finnes lenger (termostater, vindus- og dørkontakter, bevegelsessensorer, romtemperatursensor) fjernes fra rommene, en termostat som er flyttet til et annet HeatSmart-rom flytter med, og en **ny termostat i et rom HeatSmart styrer er aktiv fra start**.',
        '**Nye vindus-/dørkontakter og bevegelsessensorer legges til i rommet de står i.** En kontakt som ikke gjenkjennes blir et vindu, og innerdører hoppes over. En sensor du fjerner fra et rom legges ikke til igjen. En romtemperatursensor velges aldri automatisk. Bevegelsessensorene i et rom vises bare i romoppsettet når rommet følger bevegelse, siden de ikke brukes til noe annet; de legges likevel til i bakgrunnen, og en fastlåst sensor pekes bare ut for et rom som følger bevegelse.',
        'Legg eventuelt til **HeatSmart hus**-enheten og en **Rom**-enhet per rom i Homey (Enheter, legg til enhet, HeatSmart, under «Dine merker») for fliser og flows. Styringen virker uten dem.',
      ],
    },
  },
  {
    id: 'flows',
    title: { en: 'Flow cards', no: 'Flow-kort' },
    body: {
      en: [
        '**Triggers:**',
        '- The house mode changed',
        '- A room changed state or target',
        '- HeatSmart starts or stops lowering rooms to save power',
        '- Heating alone cannot keep under the limit',
        '- A new monthly peak',
        '**Conditions:**',
        '- House is home, away or holiday',
        '- House mode is set to (what was chosen: auto, home, away, holiday)',
        '- Room is in a state',
        '- Room mode is set to (what was chosen: auto, home, away, holiday, boost)',
        '- HeatSmart is lowering rooms to save power',
        '- Power price level is cheap, normal or expensive',
        '**Actions:**',
        '- Set the house mode (optionally for a number of hours)',
        '- Set a room\'s mode, for one room or all rooms (optionally for a number of hours)',
        '- Preheat a room for an arrival at a time',
        '- Set a manual person present or absent',
        '- Set this month\'s power limit',
      ],
      no: [
        '**Utløsere:**',
        '- Husmodus endret seg',
        '- Et rom endret status eller måltemperatur',
        '- HeatSmart begynner eller slutter å senke rom for å spare effekt',
        '- Varmen alene klarer ikke holde seg under grensen',
        '- Ny månedstopp',
        '**Betingelser:**',
        '- Huset er hjemme, borte eller på ferie',
        '- Husmodus er satt til (det som er valgt: auto, hjemme, borte, ferie)',
        '- Rommet har status',
        '- Rommets modus er satt til (det som er valgt: auto, hjemme, borte, ferie, boost)',
        '- HeatSmart senker rom for å spare effekt',
        '- Strømprisen er billig, normal eller dyr',
        '**Handlinger:**',
        '- Sett husmodus (eventuelt i et antall timer)',
        '- Sett modus for et rom, ett rom eller alle rom (eventuelt i et antall timer)',
        '- Forvarm et rom for en ankomst på et klokkeslett',
        '- Sett en manuell person hjemme eller borte',
        '- Sett denne månedens effektgrense',
      ],
    },
  },
  {
    id: 'data',
    title: { en: 'Log, backup and the setup guide', no: 'Logg, sikkerhetskopi og oppsettguide' },
    body: {
      en: [
        'The **Log** records every change of a room\'s set temperature and why, every time the hot water tank is switched off or on (with the house\'s power), and problems with switching it, and can be downloaded as CSV. Next to it you can download the **room history** (one row per room per hour for up to four months: temperature, target, outdoor temperature, how much of the hour the heat was on, and the sunlight on the windows) and the **sun forecast history** (direct and diffuse sunlight per hour) as CSV files for a spreadsheet. With Norwegian as the app language the files use semicolons and decimal commas, otherwise commas and decimal points; times are in the Homey\'s time zone. **Setup** holds the weather, presence, window and manual-change settings, the setup guide (run it again whenever you like) and a backup: download your settings, or restore them from a file.',
      ],
      no: [
        '**Logg** viser hver endring av et roms satte temperatur og hvorfor, hver gang varmtvannsberederen slås av eller på (med husets effekt), og feil ved å slå den av eller på, og kan lastes ned som CSV. Ved siden av kan du laste ned **romhistorikken** (én rad per rom per time i opptil fire måneder: temperatur, mål, utetemperatur, hvor mye av timen varmen var på, og sollyset på vinduene) og **historikken for solprognosen** (direkte og diffust sollys per time) som CSV-filer til et regneark. Med norsk som appspråk bruker filene semikolon og desimalkomma, ellers komma og desimalpunktum; tidene er i Homeys tidssone. **Oppsett** inneholder innstillinger for vær, tilstedeværelse, vinduer og manuelle endringer, oppsettguiden (kjør den igjen når du vil) og sikkerhetskopi: last ned innstillingene eller gjenopprett dem fra en fil.',
      ],
    },
  },
];

export function helpFor(lang: Lang): Array<{ id: string; title: string; body: string[] }> {
  return HELP.map((s) => ({ id: s.id, title: s.title[lang], body: s.body[lang] }));
}

/** The guide as Markdown, for the README files. */
export function helpMarkdown(lang: Lang): string {
  return HELP.map((s) => {
    const out: string[] = [`### ${s.title[lang]}`, ''];
    let list = false;
    for (const p of s.body[lang]) {
      const item = p.startsWith('- ');
      if (item && !list) out.push('');
      out.push(item ? p : (list ? '' : '') + p);
      if (!item) out.push('');
      list = item;
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }).join('\n');
}
