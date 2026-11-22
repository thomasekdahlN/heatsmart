# HeatSmart

Verwarming voor Homey Pro die elke kamer warm maakt **op het uur dat je kiest**, en niet pas dan begint met opwarmen. HeatSmart ligt bovenop de thermostaten die je al hebt, leert hoe snel elke kamer opwarmt en afkoelt, volgt wie er thuis is, probeert het huis onder je maandelijkse vermogensgrens te houden (het Noorse capaciteitstarief, "kapasitetsledd") en legt elke beslissing uit.

## Wat het anders maakt

- **Op tijd warm, omdat het leert.** Elke kamer krijgt een eigen warmtemodel, gefit op de temperatuur van de kamer, de gewenste temperatuur en de buitentemperatuur over een schuivende maand. Een kamer gebruikt de warmteopslag die je hebt gekozen tot ze een maand eigen gegevens heeft, en de kamerinstellingen tonen hoe ver ze is. Het uur in de tabel is wanneer de kamer warm *moet zijn*: HeatSmart begint vroeg genoeg, en zodra een voorverwarming is begonnen, wordt die aangehouden tot het tijdstip waarvoor ze is, zodat de thermostaat onderweg niet omlaag en weer omhoog gaat. Een grafiek bij elke kamer toont het model tegenover de werkelijkheid, zodat je het kunt controleren.
- **Het laat zijn werk zien.** Elke kamer toont haar temperatuur als een som, bijvoorbeeld *Thuisplan 21° − 0,9° (zacht weer) = 20,1°C*, onder "Waarom deze temperatuur?", en het Logboek zegt waarom elke wijziging is gemaakt.
- **Het gebruikt de zon.** Geef aan welke kant de ramen van een kamer op staan en het leert hoeveel zonlicht die kamer verwarmt, en gebruikt dan een uurlijkse zonnevoorspelling om later te beginnen met verwarmen of terug te schakelen wanneer de zon het werk bijna doet. De voorspelling wordt hooguit elke 6 uur opgehaald, en als ze niet beschikbaar is draait HeatSmart gewoon zonder en meldt dat.
- **Een vermogensbewaking die je comfort respecteert.** Wanneer het uur boven de grens dreigt uit te komen, verlaagt het eerst kamers waar niemand is, schakelt dan de **warmwaterboiler** uit, verlaagt daarna kamers met hoge, gemiddelde en lage warmteopslag, en brengt alles in omgekeerde volgorde terug. De boiler krijgt altijd warm water: hij is nooit langer uit dan jij toestaat, en blijft minstens even lang aan als hij uit was.
- **Het weet wie er thuis is.** We raden de app **Smart Presence** aan om dat te herkennen; Homey-gebruikers, aanwezigheidsapparaten of personen die je met de hand instelt werken ook. Er is een huismodus (Thuis, en drie niveaus voor als niemand thuis is: Weg, Reis, Vakantie, elk een aantal graden onder de comforttemperatuur) en **verblijven volgens een patroon**, bijvoorbeeld om de week voor kinderen die in twee huizen wonen, met een voorbeeldweergave. Kamers kunnen het huis, bepaalde personen of beweging volgen.
- **Slim met de stroomprijs.** Slaat warmte op in kamers met zware vloeren wanneer spotstroom goedkoop is en teert erop wanneer het duur is, en schat wat je bespaart.
- **Open ramen, met of zonder sensor.** Kamers zonder raamsensor herkennen een plotselinge temperatuurdaling, beoordeeld tegenover de eigen geleerde afkoeling van de kamer, en het Logboek zegt hoe groot de daling was.
- **Het volgt Homey.** Een nieuwe thermostaat of sensor in een kamer wordt automatisch toegevoegd en verwijderde apparaten verdwijnen uit de kamers.
- **Het blijft uit de weg.** HeatSmart stelt alleen de gewenste temperatuur in, dus je thermostaten blijven de verwarming aansturen. HeatSmart merkt een met de hand gemaakte wijziging, op de thermostaat, in Homey of via een flow, en laat die enkele uren met rust (je stelt in hoe lang). Een thermostaat die alleen terugvalt op zijn oude waarde na een commando van HeatSmart, wordt niet voor jou aangezien: het commando wordt opnieuw gestuurd. Een kamer kan op elk moment eruit worden gehaald om haar oorspronkelijke instelling terug te krijgen.
- **Een Help-tabblad** in de instellingen en deze README (Engels, Noors en Nederlands) beschrijven alles.

## Aan de slag

1. Installeer de app en open de instellingen. De installatiewizard toont je zones met thermostaten, je personen en je energiemeter.
2. Voeg eventueel het apparaat **HeatSmart-huis** en een **Kamer**-apparaat per kamer toe (Apparaten > Apparaat toevoegen > HeatSmart).
3. HeatSmart stuurt elke ingeschakelde kamer aan zodra de app is geïnstalleerd. Het Overzicht toont waarop elke kamer staat en waarom.

## Gebruikershandleiding

Dezelfde tekst staat op het tabblad **Help** in de instellingen. Hij is geschreven in `lib/help.ts`, en `npm run docs` kopieert hem hierheen.

<!-- guide:start -->

### Zo werkt HeatSmart

HeatSmart ligt bovenop de thermostaten die je al hebt en stelt alleen hun **doeltemperatuur** in. Het schakelt de verwarming nooit zelf aan of uit, op één uitzondering na: het verwarmingselement van een warmwaterboiler, dat het een tijdje kan uitschakelen om het huis onder de vermogensgrens te houden (zie "Warmwaterboiler"). Elke minuut (en telkens als er iets verandert) bepaalt het de juiste temperatuur voor elke kamer en legt uit waarom.

De gewenste temperatuur begint bij wie er thuis is, de eigen tabel van de kamer voor het uur van de dag en het weer, en wordt daarna bijgesteld voor voorverwarmen vóór een aankomst, goedkope of dure stroom, open ramen, de vermogensgrens en alles wat je met de hand instelt.

HeatSmart verwarmt alleen. Is een kamer warmer dan gewenst, dan wordt ze gewoon niet verwarmd en dat wordt gemeld; er is geen koeling.

HeatSmart stuurt zo min mogelijk commando's naar een thermostaat, omdat veel thermostaten op batterijen werken en elk commando een beetje kost. Een **verandering van toestand** (iemand komt aan of vertrekt, voorverwarmen begint, een raam gaat open, de vermogensgrens grijpt in) en een **waarde die je zelf instelt** worden meteen verstuurd. Als de gewenste temperatuur slechts een beetje verschuift binnen dezelfde toestand (door het weer, de zon of de prijs), wordt dat tegengehouden tot het minstens **0,4 °C** afwijkt van wat de thermostaat aanhoudt en er **30 minuten** zijn verstreken sinds het laatste commando. Een verandering van **1 °C of meer**, zoals het volgende uur van de tabel, wacht nooit. De waarde wordt afgerond op de eigen stap van de thermostaat, een waarde die de thermostaat niet heeft overgenomen (bijvoorbeeld omdat hij alleen hele graden accepteert) wordt **2 uur** niet herhaald, en een thermostaat die niet antwoordt wordt 5 minuten met rust gelaten. Een thermostaat kan dus een paar tienden van een graad afwijken van het getal onder "Waarom deze temperatuur?" zonder dat er iets mis is.

Onder "Waarom deze temperatuur?" wordt de temperatuur uitgerekend als een **som**, één regel per stap: het plan uit de tabel, dan wat het weer, de prijs, de vermogensgrens of een raam erbij deed of eraf haalde, en het resultaat dat op de thermostaat wordt gezet. Zacht weer verlaagt het plan en koud weer verhoogt het, volgens de weercurve onder Instellingen. Het plan is vernoemd naar wat het bepaalde: **Thuisplan**, **Wegplan**, **Vakantieplan**, of **Bewegingsplan** voor een kamer die beweging volgt (Wegplan, geen beweging als die er niet is). Naast de som staat alleen wat de som nog niet zegt, bijvoorbeeld wie er thuis is voor een kamer die personen volgt, een huismodus die je zelf hebt ingesteld, of een modus die je op de kamer hebt gekozen.

Het **Overzicht** toont de huismodus, wie er thuis is, de vermogenssituatie, de besparing en de warmwaterboiler (toestand en waarom), en voor elke kamer een kaart met de temperatuur nu, de gewenste temperatuur en een korte reden. Open "Waarom deze temperatuur?" voor de hele keten.

### Personen en de huismodus

Iedereen die je onder Personen toevoegt telt mee voor het huis. Een persoon krijgt zijn aanwezigheid van een **Homey-gebruiker**, een **aanwezigheidsapparaat** (bijvoorbeeld Smart Presence) of is **handmatig** (ingesteld op het tabblad Personen of vanuit een flow, en blijft zoals ingesteld). **We raden de app Smart Presence aan** (uit de Homey App Store) om te herkennen wie er thuis is: die maakt één aanwezigheidsapparaat per persoon, dat HeatSmart direct uitleest samen met wanneer de persoon voor het laatst is gezien. Een Homey-gebruiker werkt ook, maar een aanwezigheidsapparaat is de betrouwbaardere bron. Smart Presence is traag met melden dat iemand is vertrokken, en daarom is de standaardtijd voor "weg na" slechts een kwartier.

Een persoon die vertrekt telt voor de tijd "weg na" (standaard 0,25 u) nog als thuis, zodat een kort tripje niet uitmaakt, daarna als **weg** (een paar uur: werk, school). Na de tijd "reis na" (standaard 12 u) telt hij als op **reis** (een dag of twee), en na de tijd "vakantie na" (standaard 36 u) als op **vakantie**. Een persoon van wie de bron geen meting heeft gegeven, blijft buiten beschouwing en wordt gemarkeerd.

De **huismodus** is de meest aanwezige persoon: Thuis wint van Weg wint van Vakantie. Zonder toegevoegde personen telt het huis als thuis.

Met de huisknoppen op het Overzicht bepaal je het zelf. Thuis duurt het ingestelde aantal uren (standaard 6) en eindigt wanneer iemand aankomt; Weg en Vakantie duren tot je ze wijzigt. Auto geeft de beslissing terug aan de personen. Een gevulde knop is jouw keuze; een omlijnde knop is wat Auto heeft gekozen.

### Verblijven: aankomst- en vertrektijden

Voeg een verblijf toe aan een persoon wanneer die volgens een patroon komt en gaat, bijvoorbeeld kinderen die om de week bij je zijn. Een verblijf heeft een aankomst (weekdag en tijd) en een vertrek (weekdag en tijd), en de weken waarvoor het geldt: elke week, oneven weken of even weken. Het weeknummer is de ISO-week van de aankomst.

Het vertrek is de eerstvolgende passende weekdag en tijd na de aankomst. Aankomen zondag 19:00 in oneven weken en vertrekken zondag 19:00 betekent een verblijf van precies een week. De pagina toont de komende verblijven, zodat je het patroon kunt controleren.

Datumuitzonderingen voegen aanwezigheid toe of halen die weg voor een periode (bijvoorbeeld een vakantieweek).

Verblijven worden gebruikt om de kamers die de persoon volgen **voor te verwarmen** vóór de aankomst. De aanwezigheid zelf komt altijd van de bron.

### HeatSmart laten weten wanneer je thuiskomt

Als je weet wanneer je thuis bent, bijvoorbeeld van vakantie, laat het HeatSmart weten. Elke kamer die het huis volgt en is teruggezet (Weg, Reis of Vakantie) blijft dan op haar niveau tot ze moet beginnen met verwarmen, en begint vroeg genoeg om op dat moment warm te zijn (hooguit 12 uur eerder, per kamer berekend uit wat HeatSmart erover heeft geleerd). **Zodra je een tijdstip opgeeft, telt iedereen die weg is als op vakantie tot dan** (alle kamers gaan meteen naar het niveau Vakantie, zonder te wachten op de tijden voor Reis en Vakantie), en het logboek zegt waarom: "Weer thuis vr 18:00: Vakantie tot dan". Geef je op wie er komt, dan telt alleen die persoon als op vakantie. Het tijdstip wordt vergeten zodra iemand thuiskomt, of 2 uur erna, en de kamers gaan terug naar het niveau dat ze hadden. Er zijn vier makkelijke manieren om het op te geven:

- **Overzicht:** onder Huis, "Thuiskomst": kies een datum en tijd en druk op Instellen. Wissen haalt het weg.
- **Dashboardwidget:** de widget **Thuiskomst** van HeatSmart: knoppen om de dag te verstellen (−7, −1, +1, +7 dagen) en de tijd (hele uren: −6, −1, +1, +6), knoppen voor wie er komt en een knop Instellen die toont wat er wordt ingesteld. Hij heeft snelknoppen (morgen 18:00, over 3 dagen, over een week) en een wisknop, en toont het ingestelde tijdstip. Er wordt geen lijst of kalender van de telefoon gebruikt, dus wat je koos staat altijd op het scherm.
- **Flowkaarten:** "Ik ben thuis op [datum] om [tijd]", of "Ik ben thuis [tekst]" die tekst leest zoals 18:00, vr 18:00, morgen 7:00, 20.12 18:00, 2026-12-20 18:00, over 3 dagen of over 40 min (Noorse woorden zoals fredag en i morgen werken ook; een datum zonder tijd betekent 12:00). "De verwachte aankomst vergeten" haalt het weg en de voorwaarde "Er wordt een aankomst verwacht" zegt of er een is ingesteld. De tekstkaart neemt een token, dus het antwoord op een vraag of het begin van een agenda-item kan er rechtstreeks in.
- **Homey vraagt het je** (Homey Pro, firmware 12.10 of nieuwer): maak een Advanced Flow die begint met de trigger "De huismodus is veranderd", met de voorwaarden "Het huis is op reis" en "Er wordt geen aankomst verwacht", dan de kaart Mobiel, "Stel een vraag" met de tekst "Wanneer ben je thuis?", en als laatste "Ik ben thuis [tekst]" met het antwoord als tekst. Homey vraagt het dan op je telefoon wanneer het huis even lang leeg is als het Reis-niveau begint (standaard 12 uur), en je antwoordt met bijvoorbeeld "vr 18:00". Antwoord je niet, dan verandert er niets.
**Welke kamers voorverwarmen.** Kamers die het huis volgen doen dat. Een kamer voor **bepaalde personen** doet dat alleen wanneer je zegt wie er komt (de keuze "wie" op het Overzicht en in de widget, of de optionele persoon op de flowkaarten): de kamers van die persoon verwarmen dan ook voor, en zonder naam houden ze zich aan hun eigen schema, omdat HeatSmart niet weet wie er komt. Kamers voor **minstens N personen** en **bewegingskamers** blijven erbuiten: één aankomst zegt niet hoeveel mensen er komen, en een bewegingskamer wordt warm doordat iemand binnenloopt. **Altijd aan**-kamers worden helemaal niet teruggezet.

De kamer blijft op Reis of Vakantie tot het voorverwarmen moet beginnen, zodat de dagen weg zo weinig mogelijk kosten. Zonder tijdstip beginnen de kamers te verwarmen zodra iemand thuiskomt, zoals voorheen.

### Kamers en wie ze volgen

Een kamer is een Homey-zone met minstens één thermostaat die er rechtstreeks in staat. Voeg kamers toe onder Kamers met **Kamer toevoegen**; Het ontkoppel-icoon (een verbroken schakel) onderaan de kamerinstellingen (tik nogmaals om te bevestigen) laat HeatSmart de kamer niet meer aansturen en geeft de thermostaat zijn oorspronkelijke temperatuur terug, en de instellingen blijven bewaard als je de kamer opnieuw toevoegt. Onder **Kamertemperatuur** gebruikt een kamer de thermostaat (met zijn eigen naam, de standaard) of een aparte temperatuursensor in de kamer; de sensoren staan met naam in de lijst. Verwijder de kamers (of zet ze uit) voordat je de app verwijdert: HeatSmart kan een verwijdering niet van een herstart onderscheiden, dus een thermostaat die op dat moment verlaagd is (door een open raam of de vermogensgrens) zou anders op de lage temperatuur blijven staan. Hetzelfde geldt voor een thermostaat die je in een kamer uitzet: die krijgt meteen zijn eigen temperatuur terug.

Elke kamer volgt één regel: het huis (standaard), bepaalde personen, minstens N personen, **beweging in de kamer**, of **Altijd aan** (de Thuis-kalender van de dag ongeacht wie er thuis is, niets slims; zie Temperaturen). Bij **bepaalde personen** is de kamer Thuis zodra minstens één van de gekozen personen thuis is; bij **minstens N personen** is ze Thuis als N of meer van alle personen thuis zijn. Anders is de kamer Weg, of Vakantie na een lange afwezigheid; daar is niets voor in te stellen. Met de bewegingsregel is de kamer Thuis zolang er beweging is (plus een aanhoudtijd) en anders Weg, maar beweging wint nooit van het huis: als niemand thuis is, volgt de kamer het huis.

Een bewegingssensor die langer dan 30 minuten beweging heeft gemeld zonder los te laten, wordt als vast beschouwd. Hij wordt genegeerd en voor een kamer die beweging volgt wordt hij gemarkeerd met een waarschuwing op het Overzicht en in de kamerinstellingen, zodat je weet welke sensor je moet nakijken. Sensoren die niet worden gebruikt, worden niet gemeld.

### Temperaturen

**Thuis** heeft een temperatuur voor elk uur van de dag in een **kalender**. Elke kamer begint met twee: één voor weekdagen (ma–vr) en één voor het weekend (za–zo). Je kunt meer kalenders toevoegen (bijvoorbeeld een aparte vrijdag of een thuiswerkwoensdag): vink de dagen van de week aan waarvoor elke kalender geldt (een prullenbakicoon bij de kalender verwijdert hem). Een dag kan maar in één kalender zitten, dus hem in een andere kalender aanvinken verplaatst hem daarheen. Een dag die in geen enkele kalender zit, gebruikt de eerste. **Het uur in de tabel is wanneer de kamer die temperatuur moet hebben, niet wanneer het verwarmen begint**: HeatSmart begint vroeg genoeg te verwarmen om er op tijd te zijn. De kleuren lopen van het koudste uur (blauw) tot het warmste (rood). Standaard: Thuis 21 °C overdag en 19 °C 's nachts.

Wanneer niemand thuis is zijn er drie niveaus, elk een aantal graden **onder de Thuis-kalender van dat uur**, zodat de nacht lager blijft dan de dag: **Weg** (een paar uur: werk, school), **Reis** (een dag of twee) en **Vakantie** (langer). De standaardwaarden zijn −1, −2 en −4 °C, dus met Thuis 21 °C overdag en 19 °C 's nachts is Weg 20 en 18, Reis 19 en 17 en Vakantie 17 en 15. Wanneer Reis en Vakantie beginnen stel je in onder Instellingen (12 en 36 uur). Weg blijft met opzet ondiep: een kamer die is afgekoeld heeft uren nodig om weer warm te worden, een vloer het meest, en niemand zegt wanneer je terug bent van je werk. Wanneer HeatSmart niet weet wanneer iemand thuiskomt, verlaagt het een kamer voor Weg daarom nooit meer dan de kamer binnen 4 uur op volle verwarming kan inhalen (berekend uit wat het over de kamer heeft geleerd; onder elk niveau tonen de kamerinstellingen hoe lang de kamer erover doet om vanaf dat niveau weer op te warmen bij 0 °C buiten, een goede vuistregel, en de Waarom-lijst zegt wanneer de grens geldt). Wanneer de aankomst bekend is (een flow of een bezoekschema) wordt de kamer vanuit elk niveau op tijd voorverwarmd. Instellingen van vóór versie 1.3.0, met een temperatuur voor Weg en Vakantie, zijn eenmalig omgerekend naar graden onder de Thuis-kalender (gemeten tegen het weekgemiddelde); Reis kreeg het midden van de twee.

Elke kamer heeft een minimum en een maximum, en een temperatuur die wordt gebruikt zolang een raam open is.

**Altijd aan** is een keuze voor elke kamer onder **Wanneer moet deze kamer verwarmd worden?** in de kamerinstellingen (naast "Zolang het huis in gebruik is", "Wanneer bepaalde personen thuis zijn" en de andere). De kamer volgt dan de Thuis-kalender van de dag, **ongeacht wie er thuis is**, en **verder niets: er is helemaal niets slims aan deze regel**. Er is geen voorverwarmen, geen weercurve, geen zon, geen prijsverschuiving, geen raamregel (een raam dat in de kamer opengaat verandert niets) en geen vermogensbewaking (de kamer wordt nooit verlaagd om onder de grens te blijven, en de bewaking rekent er niet op). Wat nog wel geldt is wat je zelf doet en de eigen grenzen van de kamer: een met de hand op de thermostaat ingestelde temperatuur wint voor zijn uren, een modusknop die je op de kamer indrukt (Thuis, Weg, Reis, Vakantie, Boost) wint voor zijn uren zoals bij elke regel, en het minimum en maximum van de kamer blijven gelden. Het is een instelling van de kamer, geen knop: het blijft staan tot je een andere regel kiest.

De **weercurve** (Instellingen) verhoogt de gewenste temperatuur wanneer het buiten koud is en verlaagt hem wanneer het zacht is, op basis van de afgevlakte buitentemperatuur. De seizoensverschuiving volgt het 7-daagse gemiddelde. Weg, Reis, Vakantie, Boost en Altijd aan worden niet door het weer veranderd (en Weg, Reis en Vakantie ook niet door de zon): het weer en de zon verschuiven alleen de Thuistemperatuur, en het niveau wordt daar afgetrokken.

De buitentemperatuur komt van de buitensensor die je kiest, met de voorspelling van MET Norway (de gegevens achter Yr) als reserve wanneer de sensor ontbreekt of ouder is dan drie uur. De voorspelling wordt ook gebruikt voor de warmste temperatuur van de komende tien uur.

### Warmteopslag, voorverwarmen en leren

**Warmteopslag** zegt hoe langzaam een kamer opwarmt en afkoelt. **Hoog**: zware vloeren zoals beton of tegels. **Gemiddeld**: parket op beton of een lichte dekvloer. **Laag**: hout, laminaat of vinyl. Het is slechts het beginpunt: HeatSmart leert de echte waarden van elke kamer, en zodra een kamer een maand eigen gegevens heeft, nemen de geleerde waarden het over.

**Voorverwarmen** begint vroeg genoeg zodat de kamer op tijd de gewenste temperatuur heeft, altijd en in elke kamer, zonder iets aan te hoeven zetten. Het geldt wanneer iemand aankomt (door een verblijf, een flow of "kom thuis") en wanneer de Thuistabel naar een hogere temperatuur stapt, bijvoorbeeld van 19 °C 's nachts naar 21 °C om 06:00: HeatSmart kijkt tot 12 uur vooruit en begint wanneer het kamermodel zegt dat de kamer de resterende tijd nodig heeft, plus 10 % en 15 minuten. Een trage kamer (hoge warmteopslag) begint eerder dan een snelle, en een kamer die al warm genoeg is begint helemaal niet. Zodra een voorverwarming is begonnen, wordt die aangehouden tot het tijdstip waarvoor ze is, zodat de thermostaat niet omlaag en weer omhoog gaat als de kamer sneller opwarmt dan verwacht. De reden luidt "Voorverwarmen voor de comforttemperatuur om 06:00". Een kamer in **Altijd aan** verwarmt nooit voor: ze heeft de temperatuur van de tabel op het uur dat de tabel aangeeft, en niet eerder. Zolang een kamer op haar tijd wacht, zegt de reden wanneer het voorverwarmen begint ("Voorverwarmen begint om 14:30 voor de aankomst om 19:00"). De start verschilt per kamer, omdat elke kamer haar eigen opwarmtijd heeft: twee kamers met hetzelfde plan beginnen op verschillende tijden, een trage waterverwarmde vloer vroeg en een snelle elektrische vloer laat.

**Leren staat altijd aan en maakt deel uit van hoe elke kamer wordt aangestuurd; er is niets om aan te zetten.** HeatSmart leert hoe snel elke kamer opwarmt en afkoelt, uit de eigen temperatuur van de kamer, de gewenste temperatuur en de buitentemperatuur, en gebruikt wat het leert actief: voor het starttijdstip van elk voorverwarmen, voor het gebruiken van opgeslagen warmte bij dure stroom en voor de schattingen van de vermogensbewaking. Eén model per kamer, dT/dt = H·u − k·(T − buiten) + S·zon, waarbij T de kamertemperatuur is, u of de kamer verwarmt, H hoe snel ze opwarmt bij volle verwarming, k hoe snel ze warmte verliest en S hoeveel de zon de kamer verwarmt (alleen voor kamers met een richting, zie "De zon"). Elke vijf minuten legt HeatSmart de kamertemperatuur, de gewenste temperatuur, de buitentemperatuur en of er verwarmd wordt vast, en past het model elk uur opnieuw aan. Het model wordt gefit op een **schuivende maand**: de metingen van de laatste 30 dagen worden elke 5 minuten bewaard, en nieuwere gegevens tellen zwaarder (halfwaardetijd twee weken). Oudere metingen worden samengeperst tot één samenvatting per uur (temperatuur, doel, buitentemperatuur, hoeveel van het uur de verwarming aan was, en het zonlicht) en **vier maanden** bewaard in een rollend venster, samen met de uurlijkse zonnevoorspelling van dezelfde periode. Alles blijft op je Homey en neemt een paar megabyte in beslag. **Een kamer moet eerst een maand aan gegevens verzamelen.** De keuze voor warmteopslag wordt gebruikt tot de metingen 28 dagen beslaan en minstens 48 uur met de verwarming aan en 48 uur met de verwarming uit bevatten, op minstens 10 verschillende dagen elk: een week is het weer en de gewoonten van één week en zegt te weinig over de kamer. De kamerinstellingen tonen hoe ver ze is ("Gegevens verzamelen: 12 van 28 dagen"). Daarna blijft het venster schuiven en volgt het model de kamer en de seizoenen. Als de laatste maand niet meer genoeg van beide soorten bevat (een warme zomer zonder verwarming), blijft het laatste goede model gelden tot een maand die dat wel heeft het vervangt.

De grafieken van een kamer (**Laatste 24 uur**, en **Wat de kamer heeft geleerd** over 48 uur) tekenen deze lijnen:

- **Kamer** (doorgetrokken lijn): de gemeten temperatuur.
- **Doel** (gestippeld blauw): de temperatuur die HeatSmart op de thermostaat heeft ingesteld.
- **Buiten** (dun grijs): de buitentemperatuur.
- **Model** (gestippeld paars, 48-uursgrafiek): wat het kamermodel voorspelde uit de verwarming en de buitentemperatuur, elke 3 uur opnieuw gestart vanaf de echte temperatuur. Hoe dichter het de doorgetrokken lijn volgt, hoe beter het model.
- **Verwarming aan** (de gele balk onderaan): de perioden waarin de kamer om warmte vraagt. Het komt van het eigen signaal van de thermostaat als die er een heeft (zijn aan/uit- of verwarmingstoestand, of een vloerthermostaat die stroom verbruikt). Geeft de thermostaat geen signaal, dan telt een periode als verwarming aan wanneer de kamer meer dan 0,3 °C onder het doel zit. Het meet niet hoeveel warmte wordt geleverd, alleen of er warmte gewenst is.
**Elke grafiek kan worden vergroot:** klik erop (de kleine "⤢" in de hoek) om hem groot te openen. In de grote weergave zoom je met het muiswiel of twee vingers (de knoppen + en − en de toetsen + en − doen hetzelfde), verplaats je langs de tijdas door te slepen (of met de pijlknoppen en -toetsen), en dubbelklik je om in te zoomen op een plek. De tijden op de as volgen de zoom, van elke dag voor een week tot elke tien minuten. Houd de aanwijzer (of een vinger) boven de grafiek om de exacte waarden van elke lijn op dat moment te lezen. **⇕** past de hoogte aan op wat getoond wordt, zodat een kleine verandering zichtbaar wordt; **⟲** toont weer alles; Esc of ✕ sluit. Dit geldt voor alle grafieken: prijs, vermogen per uur, de kamergrafieken, de modelgrafieken en de grafieken voor zonneverwarming.

Vlakke lijnen zijn normaal: wanneer de kamer op het doel zit en de verwarming uit is, loopt alles recht. De gele balk toont wanneer warmte wordt gebruikt, en het leren gebruikt die om verwarmen van afkoelen te onderscheiden. Onder de modelgrafiek toont een tweede grafiek hoeveel uur de kamer nodig heeft om op te warmen tot 21 °C per buitentemperatuur, zodat je kunt beoordelen of het model klopt.

### De zon

Zonlicht door de ramen kan een kamer gratis verwarmen, en hoeveel hangt af van de richting waarin de ramen staan. Onder **Raamrichting (zon)** in de instellingen van een kamer kies je noord, noordoost, oost, zuidoost, zuid, zuidwest, west of noordwest. Een kamer zonder gekozen richting laat de zon buiten beschouwing, precies zoals voorheen.

Voor kamers met een richting haalt HeatSmart een uurlijkse **zonnevoorspelling** op (direct en diffuus zonlicht, van Open-Meteo, waarvoor geen account nodig is) en berekent hoeveel daarvan de ramen van die kamer bereikt, uit waar de zon elk uur aan de hemel staat. Het kamermodel krijgt dan één term erbij: hoeveel graden per uur volle zon op de ramen **deze** kamer verwarmt. Die wordt geleerd uit de eigen geschiedenis van de kamer, net als de rest van het model, en begint op nul. Hij wordt pas gebruikt zodra de kamer een eigen model heeft en minstens 60 uur zon op de ramen, verdeeld over minstens 14 verschillende dagen; in een donkere winter kan dat even duren, en tot die tijd draait de kamer zoals zonder de zon.

Om te zien wat een kamer over de zon heeft geleerd, open je de kamer onder Kamers: **Zonneverwarming** toont twee grafieken van de laatste 7 dagen. De eerste speelt het kamermodel opnieuw af op de echte buitentemperatuur en het echte zonlicht, één keer met de zon die de kamer heeft geleerd en één keer zonder, tegenover de temperatuur die is gemeten; gele balken onderaan zijn het zonlicht op de ramen, en de gemiddelde afwijking van elke modellijn staat eronder. Ligt de lijn met zon dichter bij de gemeten lijn, dan heeft de kamer iets waars over de zon geleerd. De tweede grafiek toont, per sterkte van het zonlicht, hoeveel graden per uur de kamer meer opwarmde dan het model zonder zon verklaart, tegenover de rechte lijn die de geleerde zonneterm tekent. Kamers zonder richting tonen dit helemaal niet; een kamer die nog niet genoeg zon heeft gezien, zegt wat er ontbreekt.

Wanneer de kamer heeft geleerd hoe de zon haar verwarmt, gebruikt HeatSmart de voorspelling op twee manieren:

- **Voorverwarmen** wordt uur voor uur gesimuleerd met de zon die eraan komt, zodat een kamer die de zon gaat verwarmen later begint te verwarmen.
- **De zon doet het werk:** wanneer de voorspelling en het model zeggen dat de zon de kamer binnen de komende drie uur boven haar doel tilt, wordt het doel met dat verschil verlaagd (hooguit 1 °C), zodat de verwarming niet wordt gebruikt wanneer de zon de klus bijna klaart. De reden luidt "Zon op komst: geen extra warmte nodig" en de som toont het als een regel. Het wordt alleen gebruikt in de Thuismodus, nooit bij Boost, Weg of Vakantie.
De zonnevoorspelling wordt **hooguit één keer per 6 uur** opgehaald, ook over herstarts heen, en alleen wanneer minstens één kamer een richting heeft. Alleen je geschatte positie (twee decimalen) wordt verstuurd. **Kan de voorspelling niet worden opgehaald, dan draait HeatSmart precies zoals zonder**: er verandert niets aan de verwarming, er verschijnt een waarschuwing op het Overzicht, het Logboek meldt het en je krijgt een melding. Na 6 uur probeert het opnieuw en meldt wanneer het terug is.

### Ramen en deuren

Kies wat elke contactsensor in een kamer is: raam, buitendeur of binnendeur. Binnendeuren worden genegeerd. Wanneer een raam of buitendeur gedurende de reactietijd (standaard 120 s) open is geweest, wordt de kamer verlaagd naar haar raamtemperatuur (standaard 12 °C), en hersteld nadat het gedurende de hersteltijd gesloten is geweest. Een kamer in **Altijd aan** wordt niet verlaagd door een open raam.

**Kamers zonder raam- of buitendeursensor** herkennen een open raam automatisch aan de kamertemperatuur (niet kamers in Altijd aan). HeatSmart gaat ervan uit dat een raam open is wanneer dit allemaal waar is:

- de temperatuur is **minstens 2 °C binnen 10 minuten** gedaald, en de laatste drie metingen liggen allemaal minstens zo ver onder de warme (één vreemde meting is niet genoeg)
- de daling is minstens 6 °C per uur, en **minstens zes keer sneller dan de kamer uit zichzelf afkoelt**. HeatSmart kent de eigen afkoeling van de kamer uit wat het heeft geleerd (het verliespercentage maal het verschil met de buitentemperatuur), dus een lekke kamer of een erg koude dag houdt het niet voor de gek
- het is buiten minstens 8 °C kouder dan in de kamer
- HeatSmart heeft de temperatuur de laatste 45 minuten niet zelf verlaagd (de kamer hoort dan te dalen), en de laatste 30 minuten niet verhoogd (de meting van een thermostaat kan springen wanneer de verwarming aanslaat)
- de daling is hooguit 5 °C: meer dan dat in zo weinig minuten is een foute sensormeting, die wordt genegeerd
De kamer wordt dan behandeld als een kamer met een open raam: ze wordt verlaagd naar de raamtemperatuur. Het raam geldt weer als dicht wanneer de temperatuur **minstens 0,5 °C boven het laagste punt is teruggekomen**, of uiterlijk na 30 minuten. Daarna rust de herkenning 30 minuten, zodat de kamer niet heen en weer zwaait.

De reden en het logboek zeggen hoe groot de daling was, bijvoorbeeld "Open raam (temperatuur daalde 1,2° in 4 min)". Krijg je valse alarmen of gemiste ramen, kijk dan naar de grootte van de daling in het logboek, of voeg een raamsensor aan de kamer toe: een sensor wint altijd van de gok.

### Vermogensgrens (capaciteitstarief)

Het tabblad **Energie** heeft hiervoor drie kaders. **Vermogensmeters**: de **vermogensmeter voor het hele huis** is wat de vermogensbewaking leest (zonder die wordt niets uitgeschakeld), en de **vermogensmeter voor de warmtepomp** is optioneel: die wordt alleen gebruikt om te schatten hoeveel kW het uitschakelen van een waterverwarmde kamer vrijmaakt, door het vermogen van de warmtepomp te verdelen over de waterverwarmde kamers die om warmte vragen. Zonder die meter telt een waterverwarmde kamer als 0,4 kW tenzij je haar kW opgeeft. De meter stuurt de warmtepomp niet aan. **Vermogensgrens**: aan of uit, hoever onder de grens het verlagen begint, en de grens voor elke maand. **Netkosten (capaciteitstarief)**: je tariefstappen.

Je netkosten hangen af van het hoogste uurgemiddelde vermogen op de drie hoogste dagen van de maand. Stel de grens per maand in (standaard 10 kW van november tot en met maart en 5 kW de rest van het jaar) en je tariefstappen (de standaardwaarden zijn de prijzen van Lede inclusief btw). Een stap begint bij zijn waarde Vanaf en eindigt vlak onder de volgende.

Wanneer het uur boven de grens dreigt uit te komen, verlaagt HeatSmart kortstondig kamers, schakelt de warmwaterboiler uit en herstelt ze één voor één. **Maximale verlaging (°C)** (standaard 2) en **Maximale verlaagtijd (min)** (standaard 180) begrenzen hoever en hoe lang een kamer wordt verlaagd. Kamers in handmatig, boost, **Altijd aan** of met een open raam worden niet verlaagd. HeatSmart probeert onder de grens te blijven maar kan het niet beloven: het kan alleen de verwarming verlagen en de warmwaterboiler uitschakelen, dus andere verbruikers zoals een autolader of koken kunnen het uur toch erover tillen. Kan verwarming alleen het niet, dan zegt het Overzicht dat en gaat de flow-trigger "Verwarming alleen kan niet onder de vermogensgrens blijven" af.

**De volgorde ligt vast tenzij je haar wijzigt**: eerst kamers waar niemand is (Weg, Reis of Vakantie), dan de warmwaterboiler, dan kamers met **hoge** warmteopslag, dan **gemiddelde**, dan **lage**, en als laatste kamers die beweging volgen met iemand erin. Onder kamers van dezelfde soort worden ze gesorteerd op nadeel per vrijgemaakte kW, wat in de praktijk betekent dat de kamer die het meeste vermogen vrijmaakt als eerste gaat. Alles komt in precies de omgekeerde volgorde terug: lage opslag eerst, de warmwaterboiler als laatste. Een **prioriteit**-getal op een kamer of op de boiler vervangt zijn plaats in de volgorde (kamers lopen van 0,5 tot 5 en een lager getal gaat eerder uit; de boiler is 0,75 wanneer de prioriteit leeg is).

Waterverwarmde vloeren reageren traag: een kamer verlagen haalt het vermogen van de warmtepomp niet meteen omlaag, pas nadat de pomp haar niet meer hoeft te verwarmen. De vertragingsinstelling vertelt de bewaking hoe lang dat duurt. Meet de thermostaat zijn eigen vermogen niet, dan wordt het kW-getal dat je opgeeft gebruikt om te schatten hoeveel een kamer kan besparen.

### Warmwaterboiler

HeatSmart kan het verwarmingselement van je warmwaterboiler een tijdje uitschakelen wanneer het huis te veel vermogen verbruikt. Warm water blijft uren warm, dus het is een betere belasting om af te schakelen dan een kamer. Hij wordt ingesteld op het tabblad Energie, onder de netkosten, en is er altijd: elk huis heeft er een, dus er hoeft niets te worden toegevoegd, en hij heet altijd de warmwaterboiler. Het is geen kamer en staat niet in de lijst met kamers.

Kies de **schakelaar of het stopcontact** die het element voedt; de lijst toont wanneer elk apparaat voor het laatst is gezien. Heeft het element een vermogensmeter, dan kun je die kiezen bij de andere vermogensmeters bovenaan het tabblad Energie. Zonder meter typ je het **vermogen in kW** dat het element opneemt wanneer het verwarmt (standaard 2 kW): HeatSmart gebruikt dat getal om te weten hoeveel uitschakelen bespaart.

**Prioriteit**: leeg (de standaard) betekent dat de boiler direct na de kamers waar niemand is wordt uitgeschakeld en vóór alle kamers die iemand kan gebruiken, en weer wordt ingeschakeld vlak vóór die kamers. Een getal zet hem tussen de kamers, die van 0,5 tot 5 lopen: een lager getal gaat eerder uit.

Twee regels zorgen dat je altijd warm water hebt:

- **Langste tijd uit achter elkaar** (standaard 240 minuten, 4 uur): daarna wordt het element weer ingeschakeld, ook als het vermogen nog hoog is.
- **Hij blijft zo lang aan als hij uit was**: als het element 50 minuten uit is geweest, moet het daarna minstens 50 minuten aan zijn voordat het weer kan worden uitgeschakeld.
HeatSmart schakelt alleen in wat het zelf heeft uitgeschakeld. Schakel je het element met de hand uit, dan wordt het met rust gelaten, en het wordt nooit uitgeschakeld terwijl de schakelaar niet beschikbaar is.

Het Overzicht toont de boiler met zijn toestand en waarom. Is hij uit, dan staat erbij wanneer hij uitging en wat het huis toen verbruikte (nu, het verwachte uurgemiddelde en de grens), en wanneer hij uiterlijk weer aan is. Is hij aan na een stop, dan staat erbij waarom hij aanging en wanneer hij weer uit mag. Elke uit- en inschakeling wordt ook met dezelfde informatie in het Logboek geschreven.

### Prijs, besparing en warmtepomp

Kies **spot**prijs (zone NO1–NO5, prijzen van hvakosterstrommen.no, met btw) of een **vaste** prijs (standaard 0,50 NOK/kWh). Bij een spotprijs slaan kamers met hoge warmteopslag automatisch tot 1 °C warmte op wanneer stroom goedkoop is en teren erop wanneer het duur is; de kamer zegt dat als reden.

**Overige kosten** (netenergiekosten en belastingen, standaard 0,2442 NOK/kWh, de prijzen van Lede inclusief btw) worden gebruikt voor de besparingsschatting. De besparing gebruikt het rendement van de warmtepomp (COP, standaard 3): hoeveel kWh warmte de pomp levert per kWh elektriciteit, meestal 2 tot 4, voor elk soort warmtepomp. Elektrische vloeren tellen altijd als 1. De invoer staat onder **Warmtepomp** op het tabblad Energie en verschijnt zodra je een vermogensmeter voor de warmtepomp hebt gekozen; tot dan wordt 3 gebruikt.

### Handmatige wijzigingen en modusknoppen

Wijzig je de temperatuur rechtstreeks op een thermostaat, dan respecteert HeatSmart dat een aantal uren (standaard 4) en noemt dat als reden. De modusknoppen op een kamer (Auto, Thuis, Weg, Reis, Vakantie, Boost) duren ook een aantal uren (standaard 4); Boost verwarmt 1 °C boven de Thuistemperatuur gedurende zijn uren (standaard 4). De tijden stel je in onder Instellingen.

**Hoe een wijziging met de hand wordt opgemerkt.** HeatSmart merkt elke wijziging van de doeltemperatuur van een thermostaat die het niet zelf heeft gedaan, of je nu aan de knop draaide, de Homey-app gebruikte of een flow het deed. Een waarde die alleen de eigen afronding van de thermostaat is van wat HeatSmart instelde, of een late melding van een eigen commando van HeatSmart (tot 5 minuten later, of tot een uur voor een commando met een time-out, omdat de thermostaat het vaak toch kreeg), is geen wijziging. Een thermostaat die binnen 20 minuten na een commando van HeatSmart terugvalt op de waarde die hij daarvoor had, is dat ook niet: hij heeft het commando niet vastgehouden (een thermostaat op batterijen die het niet ontving, of een die een eigen programma draait), dus niemand heeft iets aangeraakt, en HeatSmart stuurt het commando na een paar minuten opnieuw. Doet hij dat vaker dan drie keer per uur, dan geldt het als een wijziging met de hand. Een waarde die je instelt gaat boven alles, ook boven de raamregel, het voorverwarmen en de vermogensgrens, en alleen het minimum en maximum van de kamer gelden. Ze duurt zoveel uur als onder Instellingen staat, of tot je een modusknop of Auto op de kamer indrukt, en de reden zegt "Buiten HeatSmart gewijzigd". Een met de hand ingestelde temperatuur wordt vergeten als de app opnieuw start.

Bij de knoppen is een gevulde knop met een vinkje jouw keuze en een omlijnde knop met een stip wat Auto nu heeft gekozen. De kamer toont ook haar toestand nu, bijvoorbeeld handmatig, raam open of verlaagd.

### Apparaten: toevoegen en verwijderen

De kamerlijst volgt Homey. Apparaten die niet meer bestaan (thermostaten, raam- en deurcontacten, bewegingssensoren, kamertemperatuursensor) worden uit de kamers gehaald, een thermostaat die naar een andere HeatSmart-kamer is verhuisd, verhuist mee, en een **nieuwe thermostaat in een kamer die HeatSmart aanstuurt, is meteen actief**.

**Nieuwe raam-/deurcontacten en bewegingssensoren worden toegevoegd aan de kamer waarin ze staan.** Een onbekend contact wordt een raam en binnendeuren worden overgeslagen. Een sensor die je uit een kamer haalt, wordt niet opnieuw toegevoegd. Een kamertemperatuursensor wordt nooit automatisch gekozen. De bewegingssensoren van een kamer staan alleen in de kamerinstellingen wanneer de kamer beweging volgt, omdat ze voor niets anders worden gebruikt; ze worden wel op de achtergrond toegevoegd, en een vastzittende sensor wordt alleen gemeld voor een kamer die beweging volgt.

Voeg eventueel het apparaat **HeatSmart-huis** toe in Homey (Apparaten, apparaat toevoegen, HeatSmart, vermeld onder je merken) voor een tegel en flows. Voor het dashboard zijn er ook drie widgets, **Huis** (huismodus en wie er thuis is, met duidelijke knoppen), **Thuiskomst** (laat HeatSmart weten wanneer je thuis bent) en **Kamers** (bewerk een dashboard, voeg een widget toe, kies HeatSmart). Er is geen apparaat per kamer meer: de widget Kamers toont ze allemaal in één tegel. De aansturing werkt ook zonder. **Probleemalarm:** het huisapparaat heeft een alarm Probleem dat aangaat wanneer een thermostaat of sensor 15 minuten of langer niet werkt, zodat je het in flows kunt gebruiken en op de tegel ziet. **Insights:** het apparaat houdt een grafiek bij van zes waarden, zodat je kunt zien hoe de week verliep: **Thuis nu** (hoeveel mensen thuis zijn), **Huisniveau** (0 thuis, 1 weg, 2 reis, 3 vakantie, zodat de grafiek toont wanneer het huis op welk niveau stond), **Verwacht uurgemiddelde** en **Maandpiek** (kW, hoe dicht de uren bij de grens komen onder Vermogen), **Verlaagde kamers** (hoe vaak de vermogensbewaker ingrijpt) en **Geschatte besparing vandaag** (kWh, de stroom die wordt bespaard door de kamers onder Thuis te houden; het is een schatting uit het verwarmingsvermogen van de kamer en het rendement van de warmtepomp, en begint elke dag weer op nul).

### Berichten en alarm

HeatSmart stuurt alleen een bericht naar de Homey-tijdlijn (de bel in de Homey-app) over dingen die het waard zijn om te weten, en nooit steeds hetzelfde. Elke soort kun je uitzetten onder Instellingen, "Berichten in de Homey-app".

- **Een thermostaat reageert niet, of een sensor lijkt vast te zitten:** als het 15 minuten duurt (een thermostaat die een minuut weg is, is geen nieuws). Hetzelfde probleem wordt 12 uur niet opnieuw gemeld.
- **Een raam of deur staat al uren open:** hetzelfde bericht dat de kamer toont, één keer verstuurd.
- **De vermogensbewaker heeft vandaag 3 keer kamers verlaagd:** één keer per dag, met het verwachte vermogen tegenover de grens. Het zegt dat de grens krap is voor jouw gebruik.
- **Het voorverwarmen is begonnen voor een opgegeven aankomst:** één keer per aankomst, wanneer de eerste kamer begint op te warmen.
Het alarm **Probleem** op het huisapparaat gaat aan wanneer een thermostaat of sensor 15 minuten of langer niet werkt, en uit zodra het weer werkt. Gebruik het in een flow, bijvoorbeeld om een lamp aan te zetten, of zie het op de tegel.

### Flowkaarten

**Triggers:**

- De huismodus is veranderd
- Iemand is thuisgekomen, en Iemand is vertrokken (met de persoon en hoeveel er thuis zijn; 0 betekent dat de laatste vertrok)
- Een tijd voor thuiskomst is ingesteld (de tijd, wie en de uren tot dan)
- Een kamer begint voor te verwarmen (de kamer, het doel en wanneer het warm moet zijn; kies een kamer of alle)
- Een kamer veranderde van status of doel
- Begonnen of gestopt met het verlagen van kamers om vermogen te besparen
- Verwarming alleen kan niet onder de grens blijven
- Een nieuwe maandpiek
**Voorwaarden:**

- Het huis is thuis, weg, op reis of op vakantie
- Huismodus is ingesteld op (wat gekozen is: auto, thuis, weg, reis, vakantie)
- Kamerstatus is
- Kamermodus is ingesteld op (wat gekozen is: auto, thuis, weg, reis, vakantie, boost)
- Er wordt een aankomst verwacht (met "Ik ben thuis" is een tijdstip opgegeven)
- Kamers worden verlaagd om vermogen te besparen
- Stroomprijsniveau is goedkoop, normaal of duur
**Acties:**

- Huismodus instellen (eventueel voor een aantal uren)
- De modus van een kamer instellen, voor één kamer of alle kamers (eventueel voor een aantal uren)
- Ik ben thuis op een datum om een tijd, en Ik ben thuis als tekst (voor het hele huis)
- De verwachte aankomst vergeten
- Een kamer voorverwarmen voor een aankomst op een tijdstip
- Een handmatige persoon thuis of weg zetten
- De vermogensgrens van deze maand instellen

### Logboek, back-up en de installatiewizard

Het **Logboek** legt elke verandering van de ingestelde temperatuur van een kamer vast en waarom, elke keer dat de warmwaterboiler wordt uit- of ingeschakeld (met het vermogen van het huis), en problemen bij het schakelen ervan, en kan als CSV worden gedownload. Elke regel zegt wat de temperatuur veranderde: iemand kwam of ging ("Lilje thuis", "Minstens 1 thuis", "Niemand is thuis"), een nieuw uur van de comforttemperaturen ("Nieuwe comforttemperatuur: 21°C"), het weer ("Kouder buiten (-5°C)"), de zon, de prijs, de vermogensgrens, een open raam of een met de hand ingestelde waarde. Daarnaast kun je de **kamergeschiedenis** downloaden (één regel per kamer per uur tot vier maanden: temperatuur, doel, buitentemperatuur, hoeveel van het uur de verwarming aan was, en het zonlicht op de ramen) en de **geschiedenis van de zonnevoorspelling** (direct en diffuus zonlicht per uur) als CSV-bestanden voor een spreadsheet. Met Noors of Nederlands als taal van de app gebruiken de bestanden puntkomma's en decimale komma's, anders komma's en decimale punten; tijden staan in de tijdzone van de Homey. **Instellingen** bevat de instellingen voor weer, aanwezigheid, ramen en handmatige wijzigingen, de installatiewizard (voer hem opnieuw uit wanneer je wilt) en een back-up: download je instellingen, of herstel ze uit een bestand.

<!-- guide:end -->
