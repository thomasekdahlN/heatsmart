# HeatSmart

Varme for Homey Pro som gjør at hvert rom er varmt **på klokkeslettet du velger**, ikke bare begynner å varme da. HeatSmart legger seg oppå termostatene du allerede har, lærer hvor fort hvert rom varmes opp og kjøles ned, følger hvem som er hjemme, prøver å holde huset under månedlig effektgrense (kapasitetsleddet) og forklarer hver beslutning.

Engelsk versjon: [README.md](README.md).

## Dette gjør den annerledes

- **Varmt i tide, fordi den lærer.** Hvert rom får sin egen varmemodell, tilpasset ut fra rommets temperatur, ønsket temperatur og utetemperaturen over en glidende måned. Et rom bruker startverdiene for varmetypen til det har en måned med egne data, og romoppsettet viser hvor langt det har kommet. Klokkeslettet i tabellen er når rommet skal *være* varmt: HeatSmart starter i god tid, og når en forvarming først er i gang, holdes den til tidspunktet den gjelder, så termostaten ikke skrus ned og opp igjen underveis. En graf på hvert rom viser modellen mot virkeligheten, så du kan kontrollere den.
- **Den viser regnestykket.** Hvert rom viser temperaturen som et regnestykke, for eksempel *Hjemme-plan 21° − 0,9° (mildt vær) = 20,1°C*, under «Hvorfor denne temperaturen?», og Loggen sier hvorfor hver endring ble gjort.
- **Den bruker sola.** Si hvilken vei vinduene i et rom vender, så lærer den hvor mye sol som varmer rommet, og bruker en timesprognose for sol til å starte varmen senere eller slippe av når sola er i ferd med å gjøre jobben. Prognosen hentes høyst hver 6. time, og er den nede, kjører HeatSmart bare uten den og sier fra.
- **En effektvakt som skåner komforten.** Når timen er på vei over grensen, senker den rom ingen er i først, slår så av **varmtvannsberederen**, og senker deretter rom etter hvor lenge de holder på varmen, lengst først, og tar alt tilbake i motsatt rekkefølge. Berederen får alltid varmt vann: den er aldri av lenger enn du tillater, og står på minst like lenge som den var av.
- **Den vet hvem som er hjemme.** Vi anbefaler appen **Smart Presence** for å registrere det; Homey-brukere, tilstedeværelsesenheter eller personer satt for hånd fungerer også, en husmodus (Hjemme, og tre nivåer for når ingen er hjemme: Borte, Reise, Ferie, hvert et antall grader under komforttemperaturen) og **opphold etter et mønster**, for eksempel annenhver uke for barn som bor i to hjem, med forhåndsvisning. Rom kan følge huset, bestemte personer eller bevegelse.
- **Smart med strømprisen.** Lagrer varme i rom med tunge gulv når spotprisen er lav og koser seg på den når den er høy, og anslår hva du sparer.
- **Åpne vinduer, med eller uten sensor.** Rom uten vindussensor oppdager et plutselig temperaturfall, vurdert mot rommets egen lærte nedkjøling, og Loggen sier hvor stort fallet var.
- **Den følger Homey.** En ny termostat eller sensor i et rom legges til av seg selv, og fjernede enheter forsvinner fra rommene.
- **Den holder seg unna.** HeatSmart setter bare ønsket temperatur, så termostatene dine styrer fortsatt oppvarmingen. HeatSmart merker en endring gjort for hånd, på termostaten, i Homey eller fra en flow, og lar den være i noen timer (du velger hvor lenge). En termostat som bare faller tilbake til forrige verdi etter HeatSmarts kommando, tas ikke for deg: kommandoen sendes på nytt. Et rom kan tas ut når som helst for å få den opprinnelige innstillingen tilbake.
- **En Hjelp-fane** i innstillingene og denne README-en (norsk, engelsk og nederlandsk) beskriver alt.

## Kom i gang

1. Installer appen og åpne innstillingene. Oppsettguiden lister soner med termostater, personene dine og strømmåleren.
2. Legg eventuelt til **HeatSmart hus**-enheten og en **Rom**-enhet per rom (Enheter, legg til enhet, HeatSmart).
3. HeatSmart styrer rommene du har lagt til så snart appen er installert. Oversikten viser hva hvert rom er satt til og hvorfor.

## Brukerveiledning

Samme tekst finnes under fanen **Hjelp** i innstillingene. Den er skrevet i `lib/help.ts`, og `npm run docs` kopierer den hit.

<!-- guide:start -->

### Slik virker HeatSmart

HeatSmart ligger oppå termostatene du allerede har og setter bare **måltemperaturen** på dem. Den slår aldri varmen av eller på selv, med ett unntak: kolben i en varmtvannsbereder, som den kan slå av en stund for å holde huset under effektgrensen (se «Varmtvannsbereder»). Hvert minutt (og når noe endrer seg) regner den ut riktig temperatur for hvert rom og forklarer hvorfor.

Ønsket temperatur starter med hvem som er hjemme, rommets egen tabell for klokketimen og været, og justeres så for forvarming før ankomst, billig eller dyr strøm, åpne vinduer, effektgrensen og alt du har satt manuelt.

HeatSmart varmer bare opp. Er et rom varmere enn ønsket, varmes det ikke, og det står i forklaringen. Det finnes ingen nedkjøling.

HeatSmart sender så få kommandoer til en termostat som mulig, fordi mange termostater går på batteri og hver kommando koster litt. En **endring av tilstand** (noen kommer eller drar, forvarming starter, et vindu åpnes, effektgrensen griper inn) og en **verdi du setter selv** sendes med en gang. Når ønsket temperatur bare forskyver seg litt innenfor samme tilstand (været, sola eller prisen flytter den), holdes den tilbake til den avviker minst **0,4 °C** fra det termostaten står på og det har gått **30 minutter** siden forrige kommando. En endring på **1 °C eller mer**, for eksempel neste time i tabellen, venter aldri. Verdien rundes til termostatens eget steg, en verdi termostaten ikke tok imot (for eksempel fordi den bare tar hele grader) gjentas ikke på **2 timer**, og en termostat som ikke svarer får være i fred i 5 minutter. En termostat kan derfor avvike noen tiendedeler fra tallet under «Hvorfor denne temperaturen?» uten at noe er galt.

Under «Hvorfor denne temperaturen?» regnes temperaturen ut som et **regnestykke**, én linje per steg: planen fra tabellen, så det været, prisen, effektgrensen eller et vindu la til eller trakk fra, og resultatet som settes på termostaten. Mildt vær senker planen og kaldt vær hever den, etter værkurven under Oppsett. Planen får navn etter det som avgjorde den: **Hjemme-plan**, **Borte-plan**, **Ferie-plan**, eller **Bevegelse-plan** for et rom som følger bevegelse (Borte-plan, ingen bevegelse når det ikke er noen). Bare det regnestykket ikke allerede sier står ved siden av, for eksempel hvem som er hjemme for et rom som følger personer, en husmodus du har satt selv, eller en modus du har valgt på rommet.

**Oversikt** starter med tre kort: **Modus** (de fem valgene og hva Auto har valgt), **Hvem er hjemme** og **Kommer hjem** (velg dato og klokkeslett, og hvem; Sett og Fjern). Så viser den strømsituasjonen, besparelser og varmtvannsberederen (tilstand og hvorfor), ett kort per rom med temperatur nå, ønsket temperatur og en kort årsak. Åpne «Hvorfor denne temperaturen?» for hele kjeden.

### Personer og husmodus

Alle du legger til under Personer teller for huset. En person får tilstedeværelse fra en **Homey-bruker**, en **tilstedeværelsesenhet** (for eksempel Smart Presence) eller er **manuell** (settes på Personer-fanen eller fra en flow og beholder verdien). **Vi anbefaler appen Smart Presence** (fra Homey App Store) for å registrere hvem som er hjemme: den lager én tilstedeværelsesenhet per person, som HeatSmart leser direkte sammen med når personen sist ble sett. En Homey-bruker fungerer også, men en tilstedeværelsesenhet er den sikreste kilden. Smart Presence er treg med å si at noen har dratt, og derfor er standard «borte etter»-tid bare et kvarter.

Den som drar regnes som hjemme i «borte etter»-tiden (standard 0,25 t), så en kort tur ikke spiller noen rolle, deretter som **borte** (noen timer: jobb, skole). Etter «reise etter»-tiden (standard 12 t) regnes personen som på **reise** (ett til to døgn), og etter «ferie etter»-tiden (standard 36 t) som på **ferie**. En person uten kilde som gir verdi regnes ikke med og merkes.

**Husmodus** er den som er mest til stede: Hjemme slår Borte slår Reise slår Ferie. Uten personer regnes huset som hjemme.

Husknappene på Oversikt lar deg bestemme selv. Hjemme varer så mange timer som er satt (standard 6) og slutter når noen kommer; Borte, Reise og Ferie varer til du endrer. Auto gir avgjørelsen tilbake til personene. En fylt knapp er ditt valg; en knapp med ramme er det Auto har valgt.

### Opphold: ankomst og avreise

Legg til et opphold på en person som kommer og går etter et mønster, for eksempel barn som er hos deg annenhver uke. Et opphold har ankomst (ukedag og klokkeslett), avreise (ukedag og klokkeslett) og hvilke uker det gjelder: hver uke, oddetallsuker eller partallsuker. Ukenummeret er ISO-uka ankomsten skjer i.

Avreisen er første ukedag og klokkeslett som passer etter ankomsten. Ankomst søndag 19:00 i oddetallsuker og avreise søndag 19:00 gir et opphold på nøyaktig én uke. Siden viser kommende opphold så du kan kontrollere mønsteret.

Datounntak legger til eller fjerner tilstedeværelse for en periode (for eksempel en ferieuke).

Opphold brukes til å **forvarme** rommene som følger personen før ankomst. Selve tilstedeværelsen kommer alltid fra kilden.

### Si fra til HeatSmart når du kommer hjem

Når du vet når du kommer hjem, for eksempel fra ferie, kan du si fra til HeatSmart. Alle rom som følger huset og er senket (Borte, Reise eller Ferie) blir da på sitt nivå til de må begynne å varme, og begynner i god tid så de er varme til det tidspunktet (høyst 48 timer før, regnet ut for hvert rom ut fra det HeatSmart har lært om det). **I det øyeblikket du oppgir et tidspunkt, regnes alle som er borte som på ferie fram til da** (alle rom går til Ferie-nivået med en gang, uten å vente på Reise- og Ferie-tidene), og loggen sier hvorfor: «Hjemme igjen fre 18:00: Ferie til da». Oppgir du hvem som kommer, regnes bare den personen som på ferie. Tidspunktet glemmes når noen kommer hjem, eller 2 timer etter det, og rommene går tilbake til nivået de hadde. Det er fire enkle måter å gi det på:

- **Oversikt:** kortet «Kommer hjem»: velg dato og klokkeslett (og hvem, hvis du vil) og trykk Sett. Fjern tar det bort.
- **Dashbord-widget:** widgeten **Ankomst** fra HeatSmart: knapper for å stille dagen (−7, −1, +1, +7 dager) og klokkeslettet (hele timer: −6, −1, +1, +6), knapper for hvem som kommer og en Sett-knapp som viser hva som blir satt. Den har hurtigknapper (i morgen 18:00, om 3 dager, om en uke) og en fjern-knapp, og viser tidspunktet som er satt. Ingen liste eller kalender fra telefonen brukes, så det du har valgt står alltid på skjermen.
- **Flow-kort:** «Jeg er hjemme [dato] kl. [klokkeslett]», eller «Jeg er hjemme [tekst]» som leser tekst som 18:00, fre 18:00, i morgen 7:00, 20.12 18:00, 2026-12-20 18:00, om 3 dager eller om 40 min (nederlandske ord som vrijdag og morgen fungerer også; en dato uten klokkeslett betyr kl. 12:00). «Glem den ventede ankomsten» fjerner det, og betingelsen «En ankomst er ventet» sier om noe er satt. Tekstkortet tar en token, så svaret på et spørsmål eller starten på en kalenderhendelse kan gå rett inn.
- **Homey spør deg** (Homey Pro, firmware 12.10 eller nyere): lag en Advanced Flow som starter med utløseren «Husmodus endret seg», med betingelsene «Huset er på reise» og «En ankomst er ikke ventet», så kortet Mobil, «Still et spørsmål» med teksten «Når er du hjemme?», og til slutt «Jeg er hjemme [tekst]» med svaret som tekst. Homey spør da på telefonen når huset har vært tomt like lenge som Reise-nivået begynner (standard 12 timer), og du svarer med for eksempel «fre 18:00». Svarer du ikke, endres ingenting.
**Hvilke rom forvarmes.** Rom som følger huset gjør det. Et rom for **bestemte personer** gjør det bare når du sier hvem som kommer («hvem»-valget på Oversikt og i widgeten, eller den valgfrie personen på flow-kortene): den personens rom forvarmes da også, og uten navn følger de sin egen plan, siden HeatSmart ikke vet hvem som kommer. Rom for **minst N personer** og **bevegelsesrom** holdes utenfor: én ankomst sier ikke hvor mange som kommer, og et bevegelsesrom varmes opp av at noen går inn. **Alltid på**-rom senkes ikke i det hele tatt.

Rommet blir på Reise eller Ferie til forvarmingen må begynne, så dagene borte koster minst mulig. Uten tidspunkt begynner rommene å varme når noen kommer hjem, som før.

### Rom og hvem de følger

Et rom er en Homey-sone med minst én termostat plassert direkte i seg. Legg til rom under Rom med **Legg til rom**; Frakoblings-ikonet (en brutt lenke) nederst i romoppsettet (trykk igjen for å bekrefte) stopper HeatSmart fra å styre rommet og gir termostaten tilbake sin opprinnelige temperatur, og innstillingene beholdes hvis du legger det til igjen. Under **Romtemperatur** bruker et rom termostaten (vist med sitt eget navn, standard) eller en egen temperatursensor i rommet; sensorene vises med navn. Fjern rommene (eller slå dem av) før du avinstallerer appen: HeatSmart kan ikke skille en avinstallering fra en omstart, så en termostat som akkurat da er senket (åpent vindu, effektgrensen) ellers blir stående på den lave temperaturen. Det samme gjelder en termostat du slår av i et rom: den får sin egen temperatur tilbake med en gang.

Hvert rom følger én regel: huset (standard), bestemte personer, minst N personer, **bevegelse i rommet**, eller **Alltid på** (Hjemme-kalenderen for dagen uansett hvem som er hjemme, ingenting smart; se Temperaturer). Med **bestemte personer** er rommet Hjemme når minst en av de valgte personene er hjemme; med **minst N personer** er det Hjemme når N eller flere av alle personene er hjemme. Ellers er rommet Borte, eller Ferie etter lang fravær; det er ingenting å stille inn for det. Med bevegelsesregelen er rommet Hjemme så lenge det er bevegelse (pluss en holdetid) og ellers Borte, men bevegelse overstyrer aldri huset: når ingen er hjemme følger rommet huset.

En bevegelsessensor som har meldt bevegelse i mer enn 30 minutter uten å slippe regnes som fastlåst. Den ignoreres, og for et rom som følger bevegelse merkes den med en advarsel på Oversikt og i romoppsettet, så du vet hvilken sensor du skal se på. Sensorer som ikke brukes meldes ikke.

### Temperaturer

**Hjemme** har en temperatur for hver time i døgnet i en **kalender**. Hvert rom starter med to: én for ukedager (man–fre) og én for helg (lør–søn). Du kan legge til flere kalendere (for eksempel en egen fredag eller en hjemmekontor-onsdag): huk av ukedagene hver kalender gjelder for (et søppelkasse-ikon ved kalenderen fjerner den). En dag kan bare være i én kalender, så å huke den av i en annen kalender flytter den dit. En dag som ikke er i noen kalender bruker den første. **Klokkeslettet i tabellen er når rommet skal ha temperaturen, ikke når oppvarmingen starter**: HeatSmart starter i god tid, så rommet er varmt akkurat da. Fargene går fra kaldeste time (blå) til varmeste (rød). Standard: Hjemme 21 °C på dagen og 19 °C om natten.

Når ingen er hjemme finnes det tre nivåer: **Borte** (noen timer: jobb, skole), **Reise** (ett til to døgn) og **Ferie** (lengre). **Borte og Reise er et antall grader under Hjemme-kalenderen for den timen**, så natten er lavere enn dagen og rommet aldri kommer langt fra det du ønsker. **Ferie er én fast temperatur**, dag og natt. Grunnen til forskjellen: ved et kort fravær sier ingen når de er tilbake, og et rom som er senket mye bruker timer på å bli varmt igjen, et vannbårent gulv aller mest, så et nivå som følger kalenderen litt lavere gjør at rommet er varmt kort tid etter at du kommer inn. Ved et langt fravær er det ingenting å vinne på å følge kalenderen opp og ned hver dag, bare varme å tape, så rommet holdes stille på én lav temperatur; gi ankomstdatoen (Ankomst, se under), så varmer HeatSmart opp huset i tide til du er tilbake. Standard er −1 og −2 °C for Borte og Reise og 16 °C for Ferie, så med Hjemme 21 °C på dagen og 19 °C om natten er Borte 20 og 18 og Reise 19 og 17. Når Reise og Ferie begynner, settes under Oppsett (12 og 36 timer). Når HeatSmart ikke vet når noen kommer hjem, senker den aldri et rom for Borte mer enn rommet kan hente inn på 4 timer med full varme (regnet ut fra det den har lært om rommet; under hvert nivå viser romoppsettet hvor lang tid rommet bruker på å bli varmt igjen fra det nivået når det er 0 °C ute, en fin pekepinn, og Hvorfor-listen sier fra når grensen gjelder). Når ankomsten er kjent (en flow, Ankomst-widgeten eller en oppholdsplan) forvarmes rommet i tide fra alle nivåer. Tidligere innstillinger ble regnet om én gang: før versjon 1.3.0 var Borte og Ferie temperaturer, og Borte ble grader under Hjemme-kalenderen (målt mot ukesnittet) mens Reise fikk midtveien mellom de to; før versjon 2.1 var også Ferie grader under Hjemme-kalenderen, og den ble temperaturen det ga i snitt (ukesnittet av Hjemme-kalenderen minus senkingen, til nærmeste halve grad), som du kan justere.

**Kalenderen til en annen dag** er for en hverdag du likevel er hjemme, med ferie hjemme eller hjemmekontor: hele huset følger da Hjemme-kalenderen til dagen du velger, for eksempel lørdagens, bare på den datoen. Ved midnatt er den vanlige uka tilbake av seg selv. Sett den på oversikten eller i Ankomst-widgeten (velg dagen, så hvilken dags kalender som skal brukes), eller med flow-kortet «Sett huset [dato] til å bruke kalenderen for [dag]»; den kan også settes for dager fram i tid, én dato om gangen. Alt annet går som vanlig: hvem som er hjemme, bortenivåene, været, sola, prisen og effektgrensen. Sett den dagen før, så er et tregt rom (vannbåren gulvvarme) varmt til lørdagstiden om morgenen, fordi forvarmingen ser fram i kalenderen til den datoen.

Hvert rom har minimum og maksimum, og en temperatur som brukes mens et vindu er åpent. Over alle disse står husets **laveste temperatur** (Oppsett, standard 10 °C): ingen rom settes noen gang lavere, uansett hva HeatSmart regner ut (et bortenivå, åpent vindu, effektvakten, prisen eller sola), og den slår også et lavere minimum på rommet. Senk den bare hvis et rom virkelig skal være kaldere.

**Alltid på** er et valg for ethvert rom under **Når skal rommet varmes opp?** i romoppsettet (ved siden av «Når huset er i bruk», «Når bestemte personer er hjemme» og de andre). Rommet følger da Hjemme-kalenderen for dagen, **uansett hvem som er hjemme**, og **ingenting annet: det er ingen smarthet i denne regelen i det hele tatt**. Ingen forvarming, ingen værkurve, ingen sol, ingen prisutnyttelse, ingen regel for åpent vindu (et vindu som åpnes i rommet endrer ingenting) og ingen effektvakt (rommet senkes aldri for å holde seg under grensen, og vakten regner ikke med det). Det som gjelder er det du gjør selv og rommets egne grenser: en temperatur satt for hånd på termostaten vinner i sine timer, en modusknapp du trykker på rommet (Hjemme, Borte, Reise, Ferie, Boost) vinner i sine timer som for alle regler, og rommets minimum og maksimum holder. Det er en innstilling på rommet, ikke en knapp: det varer til du velger en annen regel.

**Værkurven** (Oppsett) hever ønsket temperatur når det er kaldt ute og senker den når det er mildt, ut fra glattet utetemperatur. Sesongskiftet følger 7-dagers snitt. Borte, Reise, Ferie, Boost og Alltid på påvirkes ikke av været (og Borte, Reise og Ferie ikke av sola): været og sola flytter bare Hjemme-temperaturen; Borte og Reise trekkes fra den, og Ferie blir på sin egen temperatur.

Utetemperaturen kommer fra utesensoren du velger, med MET Norge-prognosen (dataene bak Yr) som reserve når sensoren mangler eller er eldre enn tre timer. Prognosen brukes også til høyeste temperatur de neste ti timene.

### Varmetype, forvarming og læring

**Varmetype** sier hva som varmer rommet. HeatSmart foreslår den ut fra enheten (Homey-klassen, en vifte, en ventil, en gulvføler), og du kan endre den i romoppsettet; et nytt rom er en **panelovn** hvis ingenting tilsier noe annet. Typen gir rommet startverdiene for oppvarming og nedkjøling, hvor lenge effektvakten venter før et senket rom trekker mindre, hvordan varmen blir til strøm (for effektgrensen og besparelsen), og om prisutnyttelse gjelder. Bare et gulv lagrer varme som betyr noe, så gulvvarme finnes i to typer: i betong (eller flis på avretting) og i et lett gulv. For de andre typene er det huset som avgjør hvor lenge rommet holder på varmen, og det lærer HeatSmart. Timer for å øke 2 °C med 0 °C ute, til rommet er lært:

- **Panelovn**: rundt 0,6 t. Strøm 1:1.
- **Elektrisk gulvvarme i betong eller flis** (et bad): rundt 1,5 t. Strøm 1:1.
- **Elektrisk gulvvarme under parkett eller laminat** (tynne matter eller kabler): rundt 0,75 t. Strøm 1:1.
- **Luft-til-luft-varmepumpe**: rundt 0,5 t. Strømmen er varmen delt på dens COP: rundt 4 i mildvær, 2 ved -15 °C.
- **Vannbåren gulvvarme i betong**: rundt 5 t, og den holder på varmen et halvt døgn. Strømmen er varmen delt på varmepumpens COP, og effektvakten venter opptil 30 minutter på at pumpa følger etter.
- **Vannbåren gulvvarme i tregulv** (på varmefordelingsplater, vanlig i trehus): rundt 2,5 t. Strøm via varmepumpens COP.
- **Vannbårne radiatorer**: rundt 1,25 t. Strøm via varmepumpens COP.
- **Peis eller ovn** som Homey styrer (pellets, gass eller elektrisk): rundt 0,75 t. Den frigjør ikke strøm og senkes aldri for effektgrensen, med mindre du oppgir effekten (en elektrisk peis). En vedovn som Homey ikke kan styre, hører ikke hjemme i HeatSmart.
- **Annet**: rundt 1,5 t. Strøm 1:1.
Dette er bare utgangspunktet: HeatSmart lærer de ekte verdiene for hvert rom, og når et rom har en måned med egne data tar de lærte verdiene over. **Et rom som holder på varmen** (8 timer eller mer for å miste 2 °C, lært eller fra typen, som vannbåren gulvvarme i betong) lagrer varme når strømmen er billig og senkes først av effektvakten.

**Forvarming** starter tidlig nok til at rommet har ønsket temperatur i tide, alltid og i alle rom, uten noe du må slå på. Den gjelder når noen kommer (fra et opphold, en flow eller «kommer hjem») og når Hjemme-tabellen går opp til høyere temperatur, for eksempel fra 19 °C om natten til 21 °C kl. 06:00: HeatSmart ser opptil 12 timer fram i tabellen (48 timer for en ankomst) og starter når romsmodellen sier at rommet trenger den tiden som er igjen, pluss 10 % og 15 minutter. Rommet skal nå temperaturen det faktisk varmes til: en kald dag er det Hjemme-temperaturen pluss væravviket, så det starter tidligere. En luft-til-luft-varmepumpe gir mindre varme i kulde (rundt 1 % per grad under 0 °C), og det regnes også med. **Hver forvarming sjekkes etterpå:** når rommet er der, sammenligner HeatSmart tiden det faktisk tok med det modellen sa, og når tiden kommer og rommet ikke er der, tiden det ville trengt i det tempoet det holdt. Hvert rom har en faktor fra dette, og neste forvarming starter så mye tidligere eller senere (avviker den tydelig, 25 % eller mer lengre eller 20 % eller mer kortere, sier Hva rommet har lært fra, for eksempel «Forvarmingen starter tidligere enn modellen sier: rommet har brukt 30 % lengre tid de siste gangene»), slik optimal start i en god termostat lærer. En forvarming som effektgrensen holdt igjen, som et åpent vindu eller en temperatur satt for hånd avbrøt, eller som sluttet å stige før målet (en termostat som måler mer enn romføleren), telles ikke. Et tregt rom (vannbåren gulvvarme i betong) starter tidligere enn et raskt, og et rom som allerede er varmt nok starter ikke i det hele tatt. Når en forvarming først er i gang, holdes den til tidspunktet den gjelder, så termostaten ikke skrus ned og opp igjen hvis rommet blir varmt fortere enn ventet. Men hver runde regnes den ut på nytt fra romtemperaturen nå, og når rommodellen sier at den ikke trenger å starte før om mer enn en time (rommet er varmt allerede, eller forvarmingen startet for tidlig), slippes forvarmingen, rommet kjøles litt ned, og den starter igjen når rommodellen sier at det trengs, så rommet ikke varmer eller står på komforttemperaturen i timevis før tiden; den siste timen holdes den alltid. Årsaken står som «Forvarmer til komforttemperaturen kl. 06:00». Et rom i **Alltid på** forvarmer aldri: det har tabellens temperatur på klokkeslettet tabellen sier, og ikke før. Mens et rom venter på tiden sin, sier årsaken når forvarmingen starter («Forvarmer fra kl. 14:30 til ankomst kl. 19:00»). Starten er ulik fra rom til rom, fordi hvert rom har sin egen oppvarmingstid: to rom med samme plan starter til ulik tid, et tregt vannbårent gulv tidlig og en rask panelovn eller luft-til-luft-varmepumpe sent.

**Læring er alltid på og en del av styringen av hvert rom; det er ingenting å slå av.** HeatSmart lærer hvor fort hvert rom varmes opp og kjøles ned, ut fra rommets egen temperatur, ønsket temperatur og utetemperaturen, og bruker det aktivt: til starttidspunktet for all forvarming, til prisutnyttelse og til effektvaktens anslag. Én modell per rom, dT/dt = H·u − k·(T − ute) + S·sol, der T er romtemperaturen, u om rommet varmes, H hvor fort det varmes opp ved full varme, k hvor fort det mister varme og S hvor mye sola varmer rommet (bare for rom med retning, se «Sola»). Hvert tiende minutt lagrer HeatSmart romtemperatur, ønsket temperatur, utetemperatur og om det varmes, og tilpasser modellen hver time. Modellen tilpasses på en **glidende måned**: modellen tilpasses målingene fra de siste 30 dagene, og nyere data teller mer (halveringstid to uker); målingene tas vare på i 60 dager (30 til 90, under Oppsett → Romhistorikk), så det er mer å se tilbake på når noe går galt. Eldre målinger slås sammen til ett sammendrag per time (temperatur, mål, utetemperatur, hvor mye av timen varmen var på, og sollys) og lagres i **fire måneder** i et rullerende vindu, sammen med timesprognosen for sol i samme periode. Alt blir på din Homey og tar noen få megabyte. **Et rom må samle en måned med data først.** Startverdiene for varmetypen brukes til målingene dekker 28 dager og inneholder minst 48 timer med varmen på (halvtimer der varmen er på minst halve tiden, så en rask panelovn som slår seg av og på også teller) og 48 timer med den av, fordelt på minst 10 ulike dager hver: en uke er én ukes vær og vaner, og sier for lite om rommet. **Så må modellen bevise seg:** den tilpasses på nytt uten den siste uken, og den må treffe oppvarmingen og nedkjølingen i den uken minst omtrent like godt som startverdiene. En modell som ikke gjør det (en føler som ikke ser varmen, eller et rom der noe annet varmer), eller som havner på grensene for et rom som er troverdig, brukes ikke, og romoppsettet sier fra. Romoppsettet viser hvor langt det har kommet («Samler data: 12 av 28 dager»). Deretter glir vinduet videre, og modellen følger rommet og årstidene. Hvis den siste måneden ikke lenger har nok av begge deler (en varm sommer uten oppvarming), beholdes den siste gode modellen til en måned som har det, tar over.

Grafene på et rom (**Siste 24 timer**, og **Hva rommet har lært** over 48 timer) tegner disse linjene:

- **Rom** (hel linje): målt temperatur.
- **Mål** (stiplet blå): temperaturen HeatSmart har satt på termostaten.
- **Ute** (tynn grå): utetemperaturen.
- **Modell** (stiplet lilla, 48-timersgrafen): det romsmodellen spådde ut fra varmen og utetemperaturen, startet på nytt fra den ekte temperaturen hver 3. time. Jo nærmere den følger den hele linjen, desto bedre er modellen.
- **Varme på** (den gule stolpen nederst): periodene da rommet ber om varme. Den kommer fra termostatens eget signal når den har ett (av/på eller varmetilstand, eller en gulvtermostat som trekker effekt). Gir termostaten ikke signal, regnes en periode som varme på når rommet er mer enn 0,3 °C under målet. Den måler ikke hvor mye varme som leveres, bare om det er bedt om varme.
**Alle grafer kan forstørres:** klikk på den (den lille «⤢» i hjørnet) for å åpne den stor. I den store visningen zoomer du med musehjulet eller to fingre (knappene + og − og tastene + og − gjør det samme), flytter deg langs tidsaksen ved å dra (eller med pilknappene og piltastene), og dobbeltklikker for å zoome inn på et sted. Tidene på aksen følger zoomen, fra hver dag for en uke ned til hvert tiende minutt. Hold pekeren over grafen (eller trykk med en finger) for å lese de nøyaktige verdiene for hver linje i det øyeblikket; over en søyle blir søylen markert, og boksen viser perioden (for eksempel man. 14:00–15:00) og nøyaktig verdi, som timens effekt eller pris. I de små grafene sier en søyle det samme når du holder pekeren over den. **⇕** tilpasser høyden til det som vises, så en liten endring blir synlig; **⟲** viser alt igjen; Esc eller ✕ lukker. Dette gjelder alle grafer: pris, timesforbruk, romgrafene, modellgrafene og soloppvarmingsgrafene.

Flate linjer er normalt: når rommet er på målet og varmen er av, går alt rett fram. Den gule stolpen viser når varme brukes, og læringen bruker den til å skille oppvarming fra nedkjøling. Under modellgrafen viser en ny graf hvor mange timer rommet trenger for å varmes opp til 21 °C etter utetemperatur, så du kan vurdere om modellen stemmer.

**En ventil som henger** (vannbåren gulvvarme og radiatorer): ventilmotoren på fordeleren eller radiatorventilen kan henge, så vannet går selv om termostaten er av og rommet blir for varmt, eller ikke går selv om den er på. HeatSmart følger med på rom med vannbåren varmetype og en termostat som sier om den varmer. Når varmen har vært av lenge nok til at gulvet har gitt fra seg det det holdt på (3 timer for betong, 1,5 for tregulv, 1 for radiatorer), skal rommet kjøles slik et slikt rom gjør; gjør det ikke det de neste 3 timene, mens det er en grad eller mer for varmt, uten sol og med samme ønskede temperatur, og det holder seg en time til, viser rommet et varsel («Ventilen ser ut til å henge åpen»), du får en melding, Problem-alarmen på hus-enheten slår til og flowen «En ventil ser ut til å henge» kjører. Det samme snudd rundt for et rom som ikke blir varmere med varmen på. Ser flere vannbårne rom likt ut samtidig, er det varmekilden (varmepumpa, turvannet) og ikke en ventil, og ingen rom varsles. Varselet forsvinner når rommet oppfører seg normalt igjen, for eksempel etter at ventilen er løsnet.

**Ventilbeskyttelse** (vannbåren gulvvarme og radiatorer): en ventil og ventilmotoren som står stille hele sommeren kan sette seg fast. Når varmen i et vannbårent rom ikke har vært på på 7 dager, ber HeatSmart om en høy temperatur (28 °C, eller 3 °C over rommet) i 15 minutter fra klokken 11, så termostaten åpner ventilen, og går så tilbake til det rommet skal ha. I fyringssesongen kommer varmen på hver dag, og da kjører den ikke; den kjører om sommeren, eller i et rom som holdes kjølig. Den venter mens et vindu er åpent, en temperatur satt for hånd gjelder eller effektvakten holder rommet tilbake, og prøver igjen senere samme dag (ikke etter klokken 22). De få minuttene holdes utenfor læringen. Hver gang står i loggen med hvorfor (hvor mange dager siden varmen sist var på) og hvordan det gikk (om termostaten begynte å varme). Slå den av, eller endre antall dager (3 til 30) og klokkeslettet, under Oppsett → Ventilbeskyttelse.

### Sola

Sol gjennom vinduene kan varme opp et rom gratis, og hvor mye avhenger av hvilken vei vinduene vender. Under **Vindusretning (sol)** i et romoppsett velger du nord, nordøst, øst, sørøst, sør, sørvest, vest eller nordvest. Et rom uten valgt retning tar ikke med sola, akkurat som før.

For rom med retning henter HeatSmart en timesvis **solprognose** (direkte og diffust sollys og snødybden, fra Open-Meteo, som ikke trenger konto) og regner ut hvor mye av den som når vinduene til det rommet, ut fra hvor sola står på himmelen hver time: den direkte sola i sin vinkel mot glasset, halvparten av lyset fra himmelen og halvparten av det bakken reflekterer. Med snø på bakken (3 cm eller mer) reflekterer bakken tre ganger så mye, og om vinteren er det en stor del av lyset på et vindu, også ett mot nord. Sol lavere enn 5° over horisonten teller mindre og mindre ned mot 1°, fordi den stort sett er bak terreng, trær og hus. Læringen bruker den lagrede solhistorikken, som senere prognoser har rettet, i stedet for det som var meldt da hver måling ble tatt. Romsmodellen får da ett ledd til: hvor mange grader per time full sol på vinduene varmer **dette** rommet. Det læres fra rommets egen historikk, som resten av modellen, og starter på null. Det brukes først når rommet har en egen modell og minst 60 timer med sol på vinduene, fordelt på minst 14 ulike dager; i en mørk vinter kan det ta tid, og til da kjører rommet som uten sola.

For å se hva et rom har lært om sola, åpne rommet under Rom: **Soloppvarming** viser to grafer fra de siste 7 dagene. Den første spiller modellen av på den virkelige utetemperaturen og det virkelige sollyset, én gang med den sola rommet har lært og én gang uten, mot temperaturen som ble målt; gule stolper langs bunnen er sollyset på vinduene, og gjennomsnittlig avvik for hver modelllinje står under. Er linjen med sol nærmere den målte, har rommet lært noe sant om sola. Den andre grafen viser, for hver styrke på sollyset, hvor mange grader per time rommet varmet seg utover det modellen uten sol forklarer, mot den rette linjen det lærte solleddet tegner. Rom uten retning viser den ikke i det hele tatt; et rom som ikke har sett nok sol ennå, sier hva som mangler.

Når rommet har lært hvordan sola varmer det, bruker HeatSmart prognosen på to måter:

- **Forvarmingen** simuleres time for time med sola som er på vei, så et rom sola vil varme starter varmen senere.
- **Sola gjør jobben:** når prognosen og modellen sier at sola vil løfte rommet over målet de neste tre timene (lenger for et rom som holder på varmen: halvparten av timene det bruker på å miste 2 °C, høyst 8, fordi vannbåren gulvvarme i betong må stoppe timer før sola kommer), senkes målet like mye (maks 1 °C), så varmen ikke brukes når sola er i ferd med å ta jobben. Når målet først er senket, blir det værende til solas løft er nede i 0,1 °C, så målet ikke går opp og ned ved grensen. Årsaken står som «Sol på vei: trenger ikke mer varme», og regnestykket viser den som en linje. Den brukes bare i Hjemme-modus, aldri i Boost, Borte eller Ferie.
Solprognosen hentes **høyst hver 6. time**, også på tvers av omstarter, og bare når minst ett rom har en retning. Bare omtrentlig posisjon (to desimaler) sendes. **Kan ikke prognosen hentes, kjører HeatSmart akkurat som uten den**: ingenting endres i oppvarmingen, en advarsel vises på Oversikt, Loggen sier det og du får en beskjed. Den prøver igjen etter 6 timer og sier fra når den er tilbake.

### Vinduer og dører

Velg hva hver kontaktsensor i et rom er: vindu, ytterdør eller innerdør. Innerdører ignoreres. Når et vindu eller en ytterdør har vært åpen i åpne-forsinkelsen (standard 120 s) senkes rommet til vindustemperaturen (standard 12 °C), og det gjenopprettes etter at det har vært lukket i lukke-forsinkelsen. Et rom i **Alltid på** senkes ikke av et åpent vindu.

**Rom uten vindus- eller ytterdørsensor** oppdager åpent vindu automatisk ut fra romtemperaturen (ikke rom i Alltid på). HeatSmart regner med at et vindu er åpent når alt dette stemmer:

- temperaturen har falt **minst 2 °C på 10 minutter**, og de tre siste målingene er alle minst så langt under den varme (én rar måling er ikke nok)
- fallet er minst 6 °C i timen, og **minst seks ganger raskere enn rommet kjøles ned av seg selv**. HeatSmart kjenner rommets egen nedkjøling fra det den har lært (tapsraten ganger forskjellen til utetemperaturen), så et rom som lekker varme eller en veldig kald dag lurer den ikke
- det er minst 8 °C kaldere ute enn i rommet
- HeatSmart har ikke selv senket temperaturen de siste 45 minuttene (da skal rommet falle), og ikke hevet den de siste 30 minuttene (en termostats måling kan hoppe når varmen slås på)
- fallet er høyst 5 °C: mer enn det på så få minutter er en feil sensormåling, som ignoreres
Rommet behandles da som et rom med åpent vindu: det senkes til vindustemperaturen. Vinduet regnes som lukket igjen når temperaturen er **minst 0,5 °C opp fra bunnen**, eller senest etter 30 minutter. Etter det hviler deteksjonen i 30 minutter, så rommet ikke svinger fram og tilbake.

Årsaken og loggen sier hvor stort fallet var, for eksempel «Åpent vindu (temperaturen falt 1,2° på 4 min)». Får du falske alarmer eller vindu som ikke oppdages, se på størrelsen på fallet i loggen, eller legg til en vindussensor i rommet: en sensor vinner alltid over gjetningen.

### Effektgrense (kapasitetsledd)

Fanen **Strøm** har tre rammer for dette. **Effektmålere**: **effektmåleren for hele huset** er det effektvakten leser (uten den slås ingenting av), og **effektmåleren for varmepumpen** er valgfri: den brukes bare til å anslå hvor mange kW det frigjør å slå av et rom med vannbåren varme, ved å dele varmepumpens effekt på rommene med vannbåren varme som ber om varme. Uten den regnes et slikt rom som 0,4 kW hvis du ikke oppgir kW. Måleren styrer ikke varmepumpen. **Effektgrense**: på eller av, hvor langt under grensen senkingen starter, og grensen for hver måned. **Nettleie (kapasitetsledd)**: trinnene i tariffen din.

Nettleien din avhenger av høyeste timesnitt av effekt på de tre dyreste dagene i måneden. Sett grensen per måned (standard 10 kW november–mars og 5 kW resten av året) og trinnene i tariffen din (standard er Ledes priser inkl. mva). Et trinn begynner ved Fra-verdien og slutter like under neste.

Hvert 15. sekund leser effektvakten måleren, legger det til timen så langt og regner ut hvor timen ender (energien brukt så langt pluss effekten nå for tiden som er igjen). Når timen er på vei over grensen, senker HeatSmart rom en kort stund, slår av varmtvannsberederen og gjenoppretter dem ett om gangen. **Maks senking (°C)** (standard 2) og **Maks senking i (min)** (standard 180) begrenser hvor mye og hvor lenge et rom senkes; et rom som lå under målet da det ble senket (fortsatt på vei opp), kan falle så mye fra der det var. Rom i **Ferie**, manuell, boost, **Alltid på** eller med åpent vindu senkes ikke, og et senket rom som går over i noe av dette, slippes med en gang. HeatSmart prøver å holde seg under grensen, men kan ikke love det: den kan bare senke varmen og slå av varmtvannsberederen, så andre laster som bilbader eller matlaging kan fortsatt presse timen over. Klarer ikke varmen alene det, sier Oversikt fra, og flow-utløseren «Varmen alene klarer ikke holde seg under grensen» utløses.

**Rekkefølgen er fast hvis du ikke endrer den**: først rom ingen er i (Borte eller Reise), så varmtvannsberederen, så rom etter hvor lenge de holder på varmen (**8 timer eller mer** for å miste 2 °C først, som vannbåren gulvvarme i betong, så **4 til 8 timer**, så raskere rom), og sist rom som følger bevegelse med noen i. Blant rom av samme slag sorteres de etter ulempe per frigjort kW, som i praksis betyr at det som frigjør mest effekt går først. Alt kommer tilbake i nøyaktig motsatt rekkefølge: de raskeste rommene først, varmtvannsberederen sist. Et rom kommer bare tilbake når effekten holder seg under grensen med det, både resten av timen og neste time, og rom som er sluppet tilbake men ennå ikke trekker full effekt, regnes med: vannbåren gulvvarme bruker opptil en halvtime før varmepumpen trekker effekten igjen, så neste rom venter til det synes, i stedet for at alle rom kommer tilbake på noen minutter og grensen passeres en halvtime senere. Elektriske rom synes etter et minutt eller to og kommer tilbake like raskt som før (ett hvert 90. sekund). Et **prioritetstall** på et rom eller på berederen erstatter plassen i rekkefølgen (rom går fra 0,5 til 5 og lavere tall går av tidligere; berederen er 0,75 når prioriteten er tom).

Vannbåren gulvvarme og radiatorer reagerer sakte: å senke et rom kutter ikke varmepumpeeffekten med en gang, bare etter at pumpen ikke lenger må varme det. Forsinkelsesinnstillingen forteller vakten hvor lang tid det tar; tom avgjør varmetypen (en panelovn ett minutt, en luft-til-luft-varmepumpe 5 minutter, vannbåren gulvvarme opptil 30). Måler ikke termostaten egen effekt, brukes kW-tallet du oppgir (rommets varmeeffekt) til å anslå hvor mye et rom kan spare, regnet om til strøm etter varmetypen; tomt, en standardverdi for typen (en panelovn 1 kW). En peis uten tall senkes aldri for effektgrensen.

### Varmtvannsbereder

HeatSmart kan slå av kolben i varmtvannsberederen en stund når huset trekker for mye strøm. Varmtvann holder seg i timevis, så den er en bedre last å ta av enn et rom. Den settes opp på fanen Strøm, under nettleien, og er alltid der: alle hus har en, så det er ingenting å legge til, og den heter alltid varmtvannsberederen. Den er ikke et rom og vises ikke sammen med rommene.

Velg **bryteren eller stikket** som gir strøm til kolben; listen viser når hver enhet sist ble sett. Har kolben en effektmåler kan du velge den sammen med de andre effektmålerne øverst på fanen Strøm. Uten måler skriver du inn **effekten i kW** kolben trekker når den varmer (standard 2 kW): HeatSmart bruker tallet til å vite hvor mye det sparer å slå den av.

**Prioritet**: tom (standard) betyr at berederen slås av rett etter rommene ingen er i og før alle rom noen kan bruke, og på igjen like før de rommene. Et tall plasserer den blant rommene, som går fra 0,5 til 5: lavere tall går av tidligere.

To regler sørger for at du alltid har varmt vann:

- **Lengste tid av i strekk** (standard 240 minutter, 4 timer): etter det slås kolben på igjen, selv om effekten fortsatt er høy.
- **Den står på like lenge som den var av**: har kolben vært av i 50 minutter, må den stå på minst 50 minutter før den kan slås av igjen.
HeatSmart slår bare på det den selv har slått av (også når av-kommandoen fikk tidsavbrudd på veien, som Z-Wave-releer av og til gir). Slår du kolben av for hånd, lar HeatSmart den være, og den slås aldri av mens bryteren er utilgjengelig.

Oversikt viser berederen med tilstand og hvorfor. Når den er av, står det når den gikk av og hva huset trakk (nå, ventet timesnitt og grensen), og når den senest er på igjen. Når den er på etter et stopp, står det hvorfor den kom på og når den kan slås av igjen. Hver avslåing og påslåing skrives også til Loggen med samme opplysninger.

### Pris, besparelse og varmepumpe

Velg **spotpris** (sone NO1–NO5, priser fra hvakosterstrommen.no, med mva) eller **fast** pris (standard 0,50 kr/kWh). Med spotpris lagrer rom som holder på varmen (8 timer eller mer for å miste 2 °C, se Varmetype) automatisk opptil 1 °C varme når strømmen er billig og koser seg på det når den er dyr; rommet sier det som årsak.

**Andre kostnader** (nettleie energiledd og avgifter, standard 0,2442 kr/kWh, Ledes priser inkl. mva) brukes til besparelsesanslaget. Besparelsen og effektvakten regner varme om til strøm med virkningsgraden (COP: kWh varme per kWh strøm) **ved dagens utetemperatur**, fordi en varmepumpe gir mindre jo kaldere det er. Under **Varmepumpe** på fanen Strøm (vises alltid) velger du **hva som varmer vannet**: en **luft-til-vann-varmepumpe** (rundt 4,6 ved +10 °C, 3,4 ved +1, 2,6 ved -8 og 1,75 ved -20, for gulvvarme på 30-35 °C), **bergvarme** (rundt 4 hele vinteren) eller en **elkjel** (1). Hver type varmepumpe har sin egen kurve, vist og redigerbar i en egen tabell som utetemperaturkurven (den valgte er merket som i bruk), hvis du kjenner tallene for modellen din (høyere vanntemperatur, som for radiatorer, gir mindre); **Standardkurve** setter den tilbake. Grafen viser COP akkurat nå. En luft-til-luft-varmepumpe i et rom har også sin egen kurve med samme tabell (rundt 4 i mildvær, 2 ved -15 °C), elektrisk oppvarming (panelovner, elektrisk gulvvarme) regnes som 1, og en peis sparer ikke strøm med mindre effekten er oppgitt.

### Manuelle endringer og modusknapper

Endrer du temperaturen direkte på en termostat, respekterer HeatSmart det i et antall timer (standard 4) og sier det som årsak. Modusknappene på et rom (Auto, Hjemme, Borte, Reise, Ferie, Boost) varer også et antall timer (standard 4); Boost varmer 1 °C over Hjemme-temperaturen i sine timer (standard 4). Tidene settes under Oppsett.

**Slik oppdages en endring for hånd.** HeatSmart merker hver endring av en termostats måltemperatur som den ikke har gjort selv, enten du dreide på termostaten, brukte Homey-appen eller en flow gjorde det. En verdi som bare er termostatens egen avrunding av det HeatSmart satte, eller en sen melding om en av HeatSmarts egne kommandoer (opptil 5 minutter etterpå, eller opptil en time for en kommando som fikk tidsavbrudd, siden termostaten ofte fikk den likevel), er ikke en endring. Det er heller ikke en termostat som faller tilbake til verdien den hadde før HeatSmarts kommando, innen 20 minutter etter den: den beholdt ikke kommandoen (en batteritermostat som ikke fikk den, eller en som kjører sitt eget program), så ingen har rørt noe, og HeatSmart sender kommandoen på nytt etter et par minutter. Gjør den det mer enn tre ganger i timen, regnes det som en endring for hånd. En verdi du setter, går foran alt annet, også vindusregelen, forvarmingen og effektgrensen, og bare rommets minimum og maksimum gjelder. Den varer i timene under Oppsett, eller til du trykker en modusknapp eller Auto på rommet, og årsaken sier «Endret utenfor HeatSmart». En temperatur satt for hånd glemmes når appen starter på nytt.

På knappene er en fylt knapp med hake ditt valg og en knapp med ramme og prikk det Auto har valgt akkurat nå. Rommet viser også tilstanden nå, for eksempel manuell, vindu åpent eller senket.

### Enheter: legge til og fjerne

Romlisten følger Homey. Enheter som ikke finnes lenger (termostater, vindus- og dørkontakter, bevegelsessensorer, romtemperatursensor) fjernes fra rommene, en termostat som er flyttet til et annet HeatSmart-rom flytter med, og en **ny termostat i et rom HeatSmart styrer er aktiv fra start**. Varmeovner, radiatorer, peiser og luft-til-luft-varmepumper (enheter Homey ikke kaller termostat) legges aldri til av seg selv: de vises i romoppsettet, og du huker av de HeatSmart skal styre.

**Nye vindus-/dørkontakter og bevegelsessensorer legges til i rommet de står i.** En kontakt som ikke gjenkjennes blir et vindu, og innerdører hoppes over. En sensor du fjerner fra et rom legges ikke til igjen. En romtemperatursensor velges aldri automatisk. Bevegelsessensorene i et rom vises bare i romoppsettet når rommet følger bevegelse, siden de ikke brukes til noe annet; de legges likevel til i bakgrunnen, og en fastlåst sensor pekes bare ut for et rom som følger bevegelse.

Legg eventuelt til **HeatSmart hus**-enheten i Homey (Enheter, legg til enhet, HeatSmart, under «Dine merker») for en flis og flows. For dashbordet finnes tre widgets, **Huset** (husmodus og hvem som er hjemme, med tydelige knapper), **Ankomst** (si når du er hjemme) og **Rom** (rediger et dashbord, legg til en widget, velg HeatSmart). Det finnes ikke lenger en enhet per rom: Rom-widgeten viser alle i én flis. Styringen virker uten noen av dem. **Problem-alarm:** hus-enheten har en Problem-alarm som slår til når en termostat eller en sensor ikke har virket på 15 minutter eller mer, så du kan bruke den i flows og se den på flisen. **Insights:** enheten har en graf for seks verdier, så du kan se hvordan uka gikk: **Hjemme nå** (hvor mange som er hjemme), **Husnivå** (0 hjemme, 1 borte, 2 reise, 3 ferie, så grafen viser når huset var på hvilket nivå), **Forventet timesmiddel** og **Månedstopp** (kW, hvor nær timene kommer grensen under Effekt), **Rom senket** (hvor ofte effektvakten griper inn) og **Estimert besparelse i dag** (kWh, strømmen som spares ved å holde rommene under Hjemme; det er et anslag ut fra rommets varmeeffekt og varmepumpens virkningsgrad, og det starter på null hver dag).

### Meldinger og alarm

HeatSmart sender en melding til Homey-tidslinjen (bjellen i Homey-appen) bare om ting det er verdt å vite, og aldri det samme igjen og igjen. Hver type kan slås av under Oppsett, «Meldinger i Homey-appen».

- **En termostat svarer ikke, eller en sensor ser fastlåst ut:** når det har vart i 15 minutter (en termostat som er borte et minutt er ingen nyhet). En termostat som er der, men ikke svarer når temperaturen settes (tidsavbrudd i Z-Wave eller Zigbee), teller også. Det samme problemet meldes ikke igjen på 12 timer.
**Termostater som ikke svarer:** når det går ut på tid å sette temperaturen, viser rommet et varsel i oversikten og i romoppsettet, HeatSmart prøver igjen hvert 5. minutt, og loggen sier når den sluttet å svare og når den svarer igjen. En termostat som ikke svarte 3 ganger eller mer det siste døgnet, selv om den fikk det til slutt, pekes også ut (uten melding): forbindelsen til Homey er svak, så sjekk dekningen eller batteriet.

- **En ventil ser ut til å henge** i et vannbårent rom: rommet har holdt seg for varmt i timevis med varmen av, eller blir ikke varmere med varmen på. Sendes sammen med termostatmeldingene.
- **Et vindu eller en dør har stått åpent i timevis:** den samme meldingen som rommet viser, sendt én gang.
- **Effektvakten har senket rom 3 ganger i dag:** sendes én gang om dagen, med forventet effekt mot grensen. Den forteller at grensen er stram for bruken din.
- **Forvarmingen har startet til en ankomst som er oppgitt:** sendes én gang for hver ankomst, når det første rommet begynner å varme.
**Problem**-alarmen på hus-enheten slår til når en termostat eller en sensor ikke har virket på 15 minutter eller mer, eller en ventil ser ut til å henge, og av igjen når den virker. Bruk den i en flow, for eksempel for å tenne en lampe, eller se den på flisen.

### Flow-kort

**Utløsere:**

- Husmodus endret seg
- Noen kom hjem, og Noen dro (med personen og hvor mange som er hjemme; 0 betyr at den siste dro)
- Et tidspunkt for hjemkomst ble satt (tidspunktet, hvem og timer til da)
- Et rom begynner å forvarme (rommet, måltemperaturen og når det skal være varmt; velg et rom eller alle)
- En ventil ser ut til å henge (rommet, åpen eller lukket, og hvor langt fra ønsket temperatur; velg et rom eller alle)
- Et rom endret status eller måltemperatur
- Begynte eller sluttet å senke rom for å spare effekt
- Varmen alene klarer ikke holde seg under grensen
- Ny månedstopp
**Betingelser:**

- Huset er hjemme, borte, på reise eller på ferie
- Husmodus er satt til (det som er valgt: auto, hjemme, borte, reise, ferie)
- Rommet har status
- Rommets modus er satt til (det som er valgt: auto, hjemme, borte, reise, ferie, boost)
- En ankomst er ventet (et tidspunkt er satt med «Jeg er hjemme»)
- Rom senkes for å spare effekt
- Strømprisen er billig, normal eller dyr
**Handlinger:**

- Sett husmodus (eventuelt i et antall timer)
- Sett modus for et rom, ett rom eller alle rom (eventuelt i et antall timer)
- Jeg er hjemme på en dato til et klokkeslett, og Jeg er hjemme som tekst (for hele huset)
- Glem den ventede ankomsten
- Forvarm et rom for en ankomst på et klokkeslett
- Sett huset på en dato til å bruke kalenderen til en annen dag (bare den datoen)
- Sett en manuell person hjemme eller borte
- Sett denne månedens effektgrense

### Logg, sikkerhetskopi og oppsettguide

**Logg** viser hver endring av et roms satte temperatur og hvorfor, hver gang varmtvannsberederen slås av eller på (med husets effekt), og feil ved å slå den av eller på, og kan lastes ned som CSV. Hver linje sier hva som endret temperaturen: noen kom eller dro («Lilje er hjemme», «Minst 1 er hjemme», «Ingen er hjemme»), en ny time i komforttemperaturene («Ny komforttemperatur: 21°C»), været («Kaldere ute (-5°C)»), sola, prisen, effektgrensen, et åpent vindu eller en verdi satt for hånd. Ved siden av kan du laste ned **romhistorikken** (én rad per rom per time i opptil fire måneder: temperatur, mål, utetemperatur, hvor mye av timen varmen var på, og sollyset på vinduene) og **historikken for solprognosen** (direkte og diffust sollys per time) som CSV-filer til et regneark. Med norsk som appspråk bruker filene semikolon og desimalkomma, ellers komma og desimalpunktum; tidene er i Homeys tidssone. **Oppsett** inneholder innstillinger for vær, tilstedeværelse, vinduer og manuelle endringer, oppsettguiden (kjør den igjen når du vil) og sikkerhetskopi: last ned innstillingene eller gjenopprett dem fra en fil.

<!-- guide:end -->
