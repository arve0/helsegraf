# garmin-graf – Helsegraf

Helsegraf viser søvnkvalitet, HRV og andre helsemetrikker fra Garmin-klokka (laget for Forerunner 955) over tid. Den finner automatisk **gode og dårlige perioder** og legger dem ved siden av **livshendelsene** dine (trening, jobbstress, sykdom, ferie …), slik at det blir enkelt å se sammenhenger.

Helsegraf er en **app for Mac, Windows og Linux** (Tauri). Dataene hentes rett fra Garmin og lagres bare på din maskin. Grafene kan også publiseres som en statisk nettside på GitHub Pages.

> Prosjektet er midt i en overgang fra Python til TypeScript/Tauri. Den nye appen ligger i `app/` og gjør alt den gamle Python-versjonen gjorde. Python-versjonen (`garmin_graf/`, `site/`) virker fortsatt og testes med de samme testene. Se [Utvikling](#utvikling).

---

## Kom i gang

### 1. Installer appen

Last ned siste versjon for ditt operativsystem fra **Releases** på GitHub (`.dmg` for Mac, `.msi`/`.exe` for Windows, `.AppImage`/`.deb` for Linux). Eller bygg den selv med `mise run app:bygg` (se [Utvikling](#utvikling)).

Appen er ikke signert med et Apple-sertifikat ennå. På Mac sier macOS derfor at den «ikke kan åpnes» første gang. Høyreklikk på Helsegraf i Programmer, velg **Åpne** og bekreft. Alternativt: `xattr -dr com.apple.quarantine /Applications/Helsegraf.app`.

### 2. Lag en personlig API-nøkkel hos Garmin

**Enklest:** trykk **Åpne Garmin Connect og hent nøkkelen** på innloggingssiden i appen. Garmin Connect åpnes i et eget vindu; logg inn, velg *Create Key* og godta vilkårene. Når nøkkelen vises (eller du trykker kopier), fyller appen den inn, logger inn og lukker vinduet. Garmin-vinduet har ingen tilgang til resten av appen: et lite skript ser etter nøkkelen på Garmins side og gir den til appen, som sjekker den hos Garmin før den lagres. Virker det ikke (f.eks. hvis Garmin endrer siden), kopier og lim inn selv:

1. Logg inn på [Garmin Connect](https://connect.garmin.com) i nettleseren.
2. Gå til **Innstillinger → Personal API Key** (`connect.garmin.com/app/settings/personalApiToken`).
3. Velg **Create Key**, godta vilkårene og velg varighet (30 dager, 90 dager, 180 dager eller 1 år).
4. Kopier nøkkelen. Den vises bare én gang.

### 3. Logg inn

Start Helsegraf, lim inn nøkkelen og trykk **Logg inn og hent data**. Appen sjekker nøkkelen hos Garmin, lagrer den i **nøkkelringen** på maskinen (macOS-nøkkelringen, Windows Credential Manager eller Secret Service på Linux) og henter 2 år med data. Det tar 1–2 minutter første gang.

- **Oppdater fra Garmin** henter nye dager. Bare de siste 7 dagene hentes på nytt, så det går raskt.
- **Logg ut** sletter nøkkelen og tokenet fra maskinen. Dataene blir liggende.
- **Nøkkelen utløper** etter perioden du valgte (maks 1 år). Da sier appen fra at nøkkelen er ugyldig eller utløpt. Lag en ny i Garmin Connect og logg inn med den.
- **Prøv med demodata** på innloggingssiden viser 2 år med syntetiske data, uten nøkkel.

Rådataene, hendelsene og tokenet lagres i appens lokale lager (IndexedDB i appens datamappe). Appen henter data bare fra `personal.connectapi.garmin.com` (Garmin-vinduet for å lage nøkkel viser Garmin Connect sine egne sider).

### 4. Hendelser og skjermtid i appen

Under **Hendelser** legger du til, redigerer og sletter livshendelser. De lagres i appen. **Importer CSV** henter inn en `events.csv` (samme format som under; like hendelser hoppes over), og **Eksporter CSV** lagrer dem som fil, f.eks. som sikkerhetskopi eller til GitHub Pages.

På Mac kan appen også samle inn **skjermtid** fra iPhone og Mac. Det krever at du gir Helsegraf Full disktilgang; se [Skjermtid](#skjermtid-fra-iphone-og-mac-valgfritt-bare-macos).

### 5. Klokkeappene

Panelet **Klokkeapper** nederst i appen installerer [Treningslogg og Dagbok](#klokkeapper-treningslogg-og-dagbok) på klokka. Koble klokka til med USB-kabel, vent til panelet viser «Koblet til», og trykk **Installer begge**. Koble fra, så ligger appene i aktivitetslista. Vil du fjerne en app, gjør du det på klokka (hold inne OPP-knappen, *Aktiviteter og apper* → appen → *Fjern*). Appene er bygget for Forerunner 955. Du trenger verken Connect IQ SDK eller andre programmer; appene er bygget inn i Helsegraf og kopieres over USB med MTP. Lukk OpenMTP og Garmin Express først, ellers kan de holde klokka. På Linux trenger du kanskje en udev-regel for å få lov til å bruke USB-enheten (se [mtp-rs](https://github.com/vdavid/mtp-rs#linux)).

---

## Utvikling

Alle verktøy (Node, Rust, uv, Java for klokkeappene) installeres isolert i prosjektet med [mise](https://mise.jdx.dev):

```sh
mise install          # første gang
mise tasks            # se alle oppgaver
```

| Kommando | Hva den gjør |
|---|---|
| `mise run dev` | Appen i vanlig nettleser på http://127.0.0.1:5173. Endringer i TypeScript, HTML og CSS vises med en gang (Vite) |
| `mise run app:dev` | Appen i Tauri-vinduet. Vite som over; endringer i Rust (`app/src-tauri/src/`) bygges og startes på nytt automatisk (ca. 2 s) |
| `mise run app:bygg` | Installerbar app i `app/src-tauri/target/release/bundle/` (`.app` og `.dmg` på Mac) |
| `mise run app:demo` | Demodata i nettleseren, i statisk modus som på GitHub Pages |
| `mise run hent` | Kommandolinje: hent rådata til `data/raw/` med nøkkelen i `~/.config/garmin/` |
| `mise run bygg` | Kommandolinje: bygg JSON fra `data/raw/` og `events.csv` og vis dem i nettleseren |
| `mise run test` | Alle testene mot begge versjonene (se [Tester](#tester)) |

**Hvordan nettleseren når Garmin:** Garmin tillater ikke kall fra nettsider (CORS). Under `mise run dev` går kallene derfor via en proxy i Vite: siden spør `/garmin/…` på localhost, og Vite sender videre til `personal.connectapi.garmin.com` uten nettsidens Origin. I Tauri-appen går kallene direkte via Tauri sin HTTP-plugin, som bare får lov til å snakke med Garmins domene. I nettleseren lagres nøkkelen i IndexedDB for `127.0.0.1:5173`, ikke i nøkkelringen.

**Hvor koden ligger:**

```
app/
  index.html, src/style.css   siden
  src/ui/app.js               grafer, analyse, perioder, korrelasjon, hendelser
  src/main.ts                 oppstart: statisk modus (data/meta.json finnes) eller appmodus
  src/app.ts                  appmodus: innlogging, henting, lagring, CSV
  src/platform.ts             forskjeller mellom Tauri og nettleser (HTTP, nøkkellagring)
  src/store.ts                lokalt lager (IndexedDB)
  src/core/                   ren logikk, brukes av både appen og kommandolinja:
    garmin.ts                   klient for Garmin Personal API
    sync.ts                     henting i biter, FIT-nedlasting
    build.ts, fit.ts,           normalisering til daily/activities/events
    screen.ts, events.ts
    demo.ts                     demodata
  cli/                        kommandolinje (Node): fetch.ts, build.ts
  src-tauri/                  Rust-skallet: vindu, HTTP-plugin, nøkkelring (src/lib.rs),
                              skjermtid og bakgrunnsjobb (src/screen.rs),
                              klokkeappene over USB (src/watch.rs, filene i klokkeapper/)
  skjermtid/                  Rust-bibliotek som leser skjermtid fra Biome, + kommandolinje
  klokke/                     Rust-bibliotek for filer på klokka over USB (MTP), + kommandolinje
  vite.config.ts              utviklingsserver, proxy til Garmin
```

---

## Publisering

### Publiser appen (GitHub Releases)

1. Kjør `mise run release` fra main. Skriptet (`app/release.sh`) lar deg velge **patch**, **minor** eller **major** (eller gi det som argument: `mise run release patch`), og så:
   - sjekker at arbeidstreet er rent og at main ikke ligger bak origin,
   - kjører `mise run test` (hopp over med `--uten-tester`),
   - øker versjonen i `app/src-tauri/tauri.conf.json`, `Cargo.toml` og `Cargo.lock` og committer «Versjon X.Y.Z»,
   - lager taggen `vX.Y.Z` og pusher main og taggen sammen.

   Det spør før noe endres eller pushes.
2. Arbeidsflyten `.github/workflows/release.yml` bygger appen for macOS (Apple Silicon og Intel), Windows og Linux og legger filene i et **utkast** under Releases. Se over utkastet og trykk **Publish release**.

Appene er ikke signert. For å slippe advarselen på Mac trengs et Apple Developer-medlemskap: legg sertifikatet og innloggingen inn som secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) og send dem som `env` til `tauri-action`. Se [Tauri: macOS Code Signing](https://v2.tauri.app/distribute/sign/macos/).

### Publiser grafene på GitHub Pages

> ⚠️ **Personvern:** GitHub Pages-sider er offentlige, også fra private repoer (unntatt på GitHub Enterprise). Helsedataene og hendelsene dine blir lesbare for alle som har lenken.

1. Push repoet til GitHub.
2. Under **Settings → Secrets and variables → Actions**, legg til secret `GARMIN_PERSONAL_API_KEY` med nøkkelen din.
3. Under **Settings → Pages**, velg **Source: GitHub Actions**.
4. Kjør arbeidsflyten **«Oppdater data og publiser»** manuelt én gang (Actions-fanen → Run workflow).

Arbeidsflyten (`.github/workflows/pages.yml`) kjører hver morgen, ved push til `main` og manuelt. Den bygger appen med Vite, henter nye data med `node app/cli/fetch.ts`, bygger JSON-filene til `dist/data/` og publiserer `dist/`. Siden ser `data/meta.json` og starter i statisk modus: samme grafer, men uten innlogging, og nye hendelser lagres bare i nettleseren. Rådata caches mellom kjøringer, så helsedata sjekkes **ikke** inn i repoet. Mangler secreten, publiseres demodata. Valgfritt: sett repo-variabelen `GARMIN_DAYS` for å hente lenger historikk. Husk å oppdatere secreten når nøkkelen utløper.

Hendelser fra appen kommer med hvis du eksporterer dem til `events.csv` og sjekker inn fila (den er ignorert av git som standard, fordi den er personlig).

### Eldre Python-versjon

Python-versjonen gjør det samme fra kommandolinja, med en lokal server som skriver rett til `events.csv`. Den samler inn skjermtid via et eget Swift-program (`skjermtid/`); appen gjør dette selv.

```sh
uv run garmin-graf demo       # demodata
uv run garmin-graf update     # hent + skjermtid + bygg (nøkkel i ~/.config/garmin/connect-personal-api-key)
uv run garmin-graf serve      # http://localhost:8000
```

Nøkkelen leses fra `~/.config/garmin/connect-personal-api-key` (eller `GARMIN_PERSONAL_API_KEY`). Samme fil og tokenbuffer brukes av `mise run hent`.

---

## Funksjoner

### Livshendelser

I appen redigeres hendelsene under **Hendelser** (se over). Med Python-versjonen (`uv run garmin-graf serve`) skrives de rett til `events.csv`. Under **Hendelser** kan du:

- **legge til** en hendelse (startdato, valgfri sluttdato, kategori og beskrivelse),
- **redigere** en hendelse (den fylles inn i skjemaet; trykk «Lagre endring»),
- **slette** en hendelse med ✕ (med «Angre» rett etterpå).

Endringene skrives direkte til `events.csv`, og grafene og periodeanalysen oppdateres med en gang. Du trenger ikke kjøre `build`.

Du kan også redigere `events.csv` for hånd:

```csv
start,slutt,kategori,beskrivelse
2026-03-02,2026-03-20,jobb,Leveranse til kunde
2026-05-14,,sykdom,Forkjølelse
2026-10-04,,trening,Oslo maraton
```

Kategorier: `trening`, `jobb`, `liv`, `sykdom`, `reise`, `ferie`, `familie`, `annet`. Tom `slutt` betyr én dag. Kommentarlinjer øverst (`#`) beholdes når siden skriver til fila. Etter manuelle endringer viser `serve` dem med en gang. For den publiserte siden må du kjøre `uv run garmin-graf build` eller pushe.

**På den publiserte siden** (GitHub Pages) finnes det ingen server som kan skrive fila. Da lagres nye hendelser bare i nettleseren (localStorage) og merkes med kilde «nettleser». Bruk «Kopier nettleserhendelser som CSV» og lim inn i `events.csv`. Åpner du siden lokalt via `serve` senere, får du en knapp for å flytte dem rett inn i `events.csv`.

Treningsøkter fra klokka hentes automatisk og vises som treningsbelastning per dag. Du trenger ikke legge dem inn som hendelser, men det kan være nyttig å merke treningsblokker og konkurranser. Økter fra klokkeappen under blir hendelser automatisk.

### Klokkeapper: Treningslogg og Dagbok

Mappa `klokke/` inneholder to små Connect IQ-apper for Forerunner 955, hver i sin mappe: **Treningslogg** (`klokke/treningslogg/`) for løse treningsøkter og **Dagbok** (`klokke/dagbok/`) for hendelser som hodepine og alkohol. Begge sender data via Garmin Connect, så du trenger ingen egen server.

#### Treningslogg

**Treningslogg** er laget for økter uten fast opplegg: du starter en økt, velger øvelser underveis hvis du vil, og lagrer. Det er ingen sett eller repetisjoner.

**Bruk på klokka:**

1. Åpne *Treningslogg* og velg *Styrke*, *Mobilitet* eller *Kondisjon inne*. Tidtakingen starter med en gang.
2. **BACK/LAP** velger øvelse. Gruppene er oppvarming (roing, sykling …), stang, frivekt, maskin, kroppsvekt og mobilitet. Øvelser du allerede har gjort i økta, ligger øverst, så det er raskt å veksle i supersett. Klokka gir et kort vibrasjonsblipp som kvittering. Hvert sekund merkes med øvelsen som pågår, så du får tid per øvelse. (Runder brukes ikke, fordi klokka vibrerer lenge ved hver ny runde.)
3. **START/STOP** gir pausemeny: *Fortsett*, *Lagre* eller *Forkast*.

Økta lagres som en vanlig aktivitet (sport *training*, f.eks. undersport *strength_training*), med puls, og synkroniseres via Garmin Connect. `garmin-graf fetch` laster ned den originale FIT-fila for slike aktiviteter og leser øvelsene. I appen blir økta en hendelse i kategori *trening*, f.eks. «Styrke 43 min: Sykling, Knebøy, Benkpress», med kilde «klokke».

Øvelseslista står i `klokke/treningslogg/source/Ovelser.mc` og kan endres fritt. Bygg appen på nytt etterpå.

#### Dagbok

**Dagbok** registrerer hendelser som kan påvirke helsa:

| Hendelse | Nivåer | Graf i appen |
|---|---|---|
| Våknet | ingen, registreres med én gang | *Registrerte oppvåkninger* per natt |
| Hodepine | Lett, Middels, Sterk (1–3) | *Hodepine (høyeste nivå per dag)*, se ⓘ i grafen |
| Trøtthet | Litt trøtt, Trøtt, Veldig trøtt, Utslitt (1–4) | *Trøtthet (høyeste nivå per dag)*, se ⓘ i grafen |
| Alkohol | 1–10 enheter | *Alkohol før natta*, sum per natt |
| Reise | Hytta, Familie, Hotell, så når den startet (i dag … 3 dager siden) og antall dager (1–14) | Hendelse i kategori *reise* over dagene, f.eks. «Hytta (3 dager)» |

**Bruk på klokka:** Åpne *Dagbok*, velg hendelse og nivå, og så når det skjedde (*Nå*, *15 min siden* … *12 t siden*). Blir du stående på et nivå for hodepine eller trøtthet i 1,5 sekund, vises en kort beskrivelse av nivået. *Våknet* registreres med en gang, så det går raskt midt på natta. Klokka gir et kort blipp, sender hendelsen (ca. 2 sekunder) og lukker appen.

**Hvordan det sendes:** Hver hendelse blir en egen aktivitet på ca. 2 sekunder med sport *annet*, oppkalt etter hendelsen: «Hodepine lett», «Veldig trøtt», «Alkohol 3 enh.», «Våknet 03:10», «Hytta 4 dager». Klokka lagrer aktiviteten og synkroniserer den med Garmin Connect som en vanlig økt: over Bluetooth til Connect-appen på telefonen, eller over wifi hvis det er satt opp på klokka. Er telefonen utenfor rekkevidde, ligger aktiviteten på klokka til neste synkronisering. Selve hendelsen ligger i et eget FIT-felt (`hendelser`), f.eks. `h2-145`: hodepine 2 for 145 minutter siden. For reise er verdien kategori × 100 + antall dager, så `r103-1440` er hytta i 3 dager, startet i går. `garmin-graf fetch` laster ned FIT-fila, og Dagbok-aktivitetene holdes utenfor treningstallene. Blir appen avbrutt før hendelsen er sendt, sendes den neste gang du åpner appen (eller med *Send nå*).

**Fjerne hendelser:** Slett aktiviteten i Garmin Connect (appen: *Aktiviteter* → åpne aktiviteten → *⋯* → *Slett aktivitet*). Navnet viser hvilken hendelse det er. Neste `mise run oppdater` ser at aktiviteten er borte og hopper over den lokale FIT-fila. Sletter du en hendelse som er eldre enn 7 dager, må aktivitetslista hentes på nytt så langt tilbake: `uv run garmin-graf fetch --refresh-days 30`.

**Hvilken dato hendelsen havner på:** Hodepine og trøtthet havner på kalenderdagen. Alkohol og oppvåkninger havner på natta de hører til, altså samme dato som søvnen og HRV-en den natta (Garmin bruker datoen du våkner): alkohol drukket fra kl. 06 til midnatt teller for natta etter, og oppvåkninger registrert etter kl. 18 teller for neste dato. Fra første registrering får dager uten registreringer verdien 0, så snitt og korrelasjoner blir riktige. Det forutsetter at du registrerer alt. Bruk korrelasjonsmodusen, f.eks. *Alkohol før natta* mot *HRV (natt)*.

Hendelsestypene står i `klokke/dagbok/source/Hendelser.mc` og `garmin_graf/fit.py` (`DAGBOK_CODES`). Endrer du dem, oppdater begge.

#### Installasjon (én gang)

Vil du bare bruke appene, installerer du dem fra Helsegraf-appen (se [Klokkeappene](#5-klokkeappene)). Stegene under er for å endre og bygge dem selv.

1. Installer verktøyene med [mise](https://mise.jdx.dev/): `mise install` (Java 17, Rust, uv og en kommandolinjeversjon av SDK Manager, se `mise.toml`). Les og godta lisensavtalen (`mise run klokke:avtale`, deretter `connect-iq-sdk-manager agreement accept --agreement-hash=<hash>`), logg inn (`connect-iq-sdk-manager login`, åpner Garmins innlogging i nettleseren) og last ned SDK og enhetsfil med `mise run klokke:sdk`. Alternativt: last ned [Connect IQ SDK Manager](https://developer.garmin.com/connect-iq/sdk/) med grafisk grensesnitt, installer nyeste SDK og enheten *Forerunner 955*.
2. Bygg begge appene: `mise run klokke:bygg` (eller `./klokke/bygg.sh`). Alle `klokke:`-oppgavene tar valgfritt et appnavn, f.eks. `mise run klokke:installer dagbok`. Appnavnet kan fullføres med Tab (fish får mise-fullføring fra Homebrew automatisk; i zsh/bash, se `mise completion --help`). Skriptet lager en utviklernøkkel i `~/.config/garmin/connectiq-developer-key.der` første gang. Nøkkelen skal ikke inn i git. Byggingen kopierer også `.prg`-filene til `app/src-tauri/klokkeapper/`, som Helsegraf-appen bygger inn. Commit dem når appene er endret, så får neste versjon av appen dem med (filene inneholder bare signaturen, ikke nøkkelen).
3. Test i simulatoren (valgfritt): `mise run klokke:sim treningslogg` eller `mise run klokke:sim dagbok`.
4. Koble klokka til med USB og kjør `mise run klokke:installer`. Det bygger appene og kopierer dem til `GARMIN/APPS` på klokka (klokka flytter dem inn i sitt eget lager, så filene forsvinner fra mappa). Mac ser ikke klokka som disk (den er en MTP-enhet, som en Android-telefon), så filene kopieres med `app/klokke`, et lite Rust-program oppå [mtp-rs](https://github.com/vdavid/mtp-rs) (MTP i ren Rust, ingen libmtp eller OpenMTP). Det er det samme Helsegraf-appen bruker. Koble fra, så ligger appene i aktivitetslista. **Fjerne en app** gjør du på klokka: hold inne OPP-knappen (MENU), velg *Aktiviteter og apper*, velg appen og *Fjern*. Over USB går det ikke, fordi klokka har tatt appen inn i sitt interne lager, som ikke vises over MTP. `mise run klokke:avinstaller` sletter bare filer som ligger og venter i `GARMIN/APPS` (før du har koblet fra), og forteller ellers hvordan du fjerner appen på klokka. Andre kommandoer: `mise run klokke:logg` henter krasjlogger til `tmp/klokke-logg`, og `mise run klokke:filer GARMIN/APPS` lister filer. Har et annet program (OpenMTP, Garmin Express) klokka åpen, kan det holde den opptatt.

Appen må ikke publiseres i Connect IQ Store for å virke. Vil du slippe USB ved oppdateringer, kan den lastes opp som en beta-app som bare du ser.

### Skjermtid fra iPhone og Mac (valgfritt, bare macOS)

macOS logger hvilken app som er i forgrunnen i den lokale Biome-databasen, både for denne Macen og, når **«Del på tvers av enheter»** er på under Skjermtid på iPhonen, for telefonen. Databasen er beskyttet og krever **Full disktilgang**. Helsegraf leser den selv (Rust-biblioteket i `app/skjermtid`), så det er bare appen som trenger tilgangen.

**Oppsett i appen (én gang):**

1. Slå på «Del på tvers av enheter» under Skjermtid på iPhonen.
2. Åpne panelet **Skjermtid fra iPhone og Mac** nederst i Helsegraf og trykk **Åpne Full disktilgang**. Slå på Helsegraf i lista (eller legg den til med **+** fra Programmer).
3. Avslutt og start Helsegraf på nytt. Appen samler inn hver gang den starter, og med **Samle inn nå**.
4. Kryss av for **Samle inn hver 6. time, også når appen er lukket**. Det installerer en launchd-jobb (`~/Library/LaunchAgents/no.garmingraf.helsegraf.skjermtid.plist`) som starter Helsegraf uten vindu med `--samle-skjermtid`. Skru av med samme avkrysning.

macOS tar bare vare på iPhone-dataene i rundt en uke, så bakgrunnsjobben er det som gir lang historikk. Bruksperiodene lagres i appens datamappe (`~/Library/Application Support/no.garmingraf.helsegraf/skjermtid/perioder.json`) og forlater aldri maskinen; grafene viser bare summer per dag. Har du historikk fra Python-versjonen, henter **Importer perioder.json** inn `data/raw/skjermtid/perioder.json` (perioder som finnes fra før, hoppes over).

**Om tilgangen:** macOS knytter Full disktilgang til akkurat denne versjonen av appen. Etter en oppdatering (eller `mise run app:bygg`) kan du måtte slå den på igjen. Under utvikling (`mise run app:dev`) er appen ikke en .app-pakke, og da gir macOS tilgangen til programmet som startet den, altså terminalen (f.eks. Ghostty). Panelet viser stien til programmet som trenger tilgangen.

**Python-versjonen** samler inn med et eget lite Swift-program: `./skjermtid/installer.sh` bygger `~/.local/bin/garmin-graf-skjermtid` og en launchd-jobb som kopierer strømmen til `data/raw/skjermtid/biome/` hver 6. time, og `uv run garmin-graf skjermtid` (og `update`) leser kopien. Bruker du appen, trenger du ikke dette; avinstaller med `./skjermtid/installer.sh avinstaller` og fjern `garmin-graf-skjermtid` fra Full disktilgang.

Siden får fire ekstra grafer når det finnes data:

| Graf | Betydning |
|---|---|
| Skjermtid iPhone | Timer i bruk per dag, uten bilapper (se under) |
| Skjermtid Mac | Timer med en app i forgrunnen på denne Macen per dag |
| Skjerm etter kl. 21:30 | Timer med bruk av iPhone eller Mac fra kl. 21:30 til innsovning (Garmins søvnstart), lagret på søvndatoen. Samtidig bruk telles én gang |
| Skjermfri før søvn | Minutter fra siste bruk av iPhone eller Mac til innsovning |

**Bilbruk:** Biome logger bare at CarPlay kobles til (`com.apple.CarPlaySplashScreen`), ikke når det kobles fra, så bilturer kan ikke avgrenses. Bruk på bilskjermen ser i liten grad ut til å bli logget som forgrunnsbruk på telefonen. For sikkerhets skyld telles kart-, musikk- og podkastapper på iPhonen ikke med (Apple Kart, Google Maps, Waze, Spotify, Apple Music, Podkaster, Overcast, Pocket Casts, Audible). Lista er `CAR_APPS` i `app/src/core/screen.ts` (og `garmin_graf/skjermtid.py`).

**Forbehold:** formatet er udokumentert og leses med et enkelt mønster, så det kan slutte å virke etter en macOS-oppdatering. På Macen teller tid med en app i forgrunnen, også om du har gått fra maskinen uten at skjermen er låst. GitHub-arbeidsflyten har ikke tilgang til Macen din, så skjermtid kommer ikke med på GitHub Pages.

### Les grafene

- **Hendelser** øverst, fargekodet etter kategori. Hver hendelse vises også som et svakt farget bånd med tydelige kanter gjennom alle grafene, så du kan se helsedataene før, under og etter.
- **Helsescore** er et samlet mål på hvordan dagen var sammenlignet med din egen normal (0 = normal, positivt = bedre). De stiplede linjene viser terskelen.
- **HRV, søvnscore, søvntid, dyp søvn og REM-søvn (minutter), hvilepuls, stress, Body Battery og treningsbelastning** vises som små grafer med samme tidsakse. Prikkene er dagsverdier og linjen er et sentrert glidende snitt (standard 7 dager, velges med «Snittvindu»). Det grå båndet i HRV-grafen er Garmins egen baseline. *Oppvåkninger (klokka)* er Garmins egen telling av våkenperioder per natt (`awakeCount`, finnes fra august 2025). Den registreres automatisk, i motsetning til *Registrerte oppvåkninger* fra Dagbok. *Oksygen (SpO2)* (snitt og laveste) og *Pust* (åndedrag per minutt) kommer fra søvnmålingen og finnes fra august 2025. *Leggetid (avvik fra normal)* viser hvor mange timer tidligere (−) eller senere (+) du sovnet enn medianen i et glidende vindu like langt som «Snittvindu»; hold over grafen for klokkeslettet. Hver graf har en **ⓘ-knapp** som forklarer hva tallet er, hvor det kommer fra og hvilken dato det havner på.
- **Røde bånd** markerer dårlige perioder og går gjennom alle grafene. **Grønne bånd** markerer gode perioder, der snittet ligger minst én terskel over normalen og ingen varseltegn er aktive. De kan slås av med «Vis gode perioder».
- Hold musepekeren over en graf for å se alle verdier og aktiviteter for den dagen.
- **Klikk og dra** over en graf for å markere en periode og zoome inn på den. **Dobbeltklikk**, **Esc** eller **← Tilbake** går tilbake til forrige utsnitt. Knappene for 1 mnd–Alt nullstiller.

Innstillinger øverst:

| Innstilling | Hva den gjør |
|---|---|
| Tidsrom | 1 mnd – alt |
| Terskel | Hvor langt under normalen (i robuste standardavvik) snittet må falle før en dårlig periode starter (standard 1,0). Perioden slutter først når snittet er tilbake over halve terskelen. |
| Min. lengde | Korteste periode som vises |
| Snittvindu | Antall dager i det glidende snittet for linjene og periodene (1–30, 1 = av). Kortere vindu gir flere og kortere perioder, lengre vindu viser de store trendene. |
| Referanse | Hvordan normalen regnes. *Siste 180 dager, uten dårlige dager* (standard) følger sesong og form over tid. *Hele datasettet, uten dårlige dager* gir én fast normal. I begge holdes dårlige dager utenfor, så en lang dårlig periode ikke blir «normal». |
| Varseltegn | Slår av/på de fem varseltegnene (HRV under baseline, hvilepuls ≥ 5 over normalen, søvnscore under 60, pust ≥ 2 over normalen, 3+ oppvåkninger). To tegn samtidig gir en dårlig dag, uansett score. |
| Vis gode perioder | Markerer gode perioder (på som standard): de starter ved snitt ≥ +terskel uten varseltegn og varer til snittet er under +terskel/2. |
| Metrikker i score | Velg hvilke metrikker som teller i helsescoren |

Under grafene finner du:

- **Perioder**: kort for hver dårlig eller god periode med hva som utløste den (lav score og/eller varseltegn), hvor mange dager hvert varseltegn var aktivt, de tre metrikkene som avvek mest, treningsbelastning sammenlignet med normalen og hendelser i eller rett før perioden. Klikk for å zoome inn.
- **Hendelser**: tabell med gjennomsnittlig helsescore 2 uker før, under og 2 uker etter hver hendelse. Her ser du for eksempel om en jobbinnspurt faktisk slo ut, og hvor lang tid du brukte på å hente deg inn.

### Korrelere to metrikker

1. Trykk **Korrelasjon metrikker**.
2. Klikk på grafen som skal være **y-aksen**, altså det du vil forklare (for eksempel Helsescore).
3. Klikk på grafen som skal være **x-aksen** (for eksempel Treningsbelastning).

Da erstattes grafene av korrelasjonsvisningen for utsnittet du har valgt (1 mnd–Alt eller zoom):

- **Punktdiagram** med én prikk per dag. Fargen går fra lys (eldre) til mørk (nyere), og den svarte linja er regresjonslinja. Hold over en prikk for å se dagen.
- **r** (Pearson), **ρ** (Spearman, tåler uteliggere bedre), **R²** og antall dager, med en tolkning i ord.
- **Gjennomsnittsvindu** (1–42 dager): begge metrikkene glattes med et bakoverskuende snitt. Treningsbelastning virker over tid, så et vindu på 1–4 uker gir ofte et tydeligere bilde enn dag mot dag.
- **Forsinkelse** (−21 til +21 dager): sammenligner x på en dag med y så mange dager senere. Positiv betyr at y kommer etter x, for eksempel helsescore en uke etter treningen.
- **Korrelasjon ved ulike forsinkelser**: viser r for hver forsinkelse, så du ser hvor sammenhengen er sterkest. Klikk en stolpe for å velge den.
- **Over tid**: begge metrikkene som avvik fra snittet (σ), så de kan sammenlignes på samme skala.
- **⇄ Bytt akser** bytter x og y. **✕ Tilbake til grafer** (eller Esc) nullstiller og går tilbake til vanlig visning.

Treningsbelastning regnes som 0 på dager uten økt, men bare etter første registrerte økt. Før det er den ukjent. Husk at glidende snitt gjør nabodager avhengige av hverandre: r sier noe om hvor sterk sammenhengen er, men ikke hvor sikker den er.

---

## Slik fungerer det

```
Garmin Personal API ──sync──▶ rådata (urørte API-svar i biter + FIT-filer fra klokkeappene)
                                 appen: IndexedDB     kommandolinja: data/raw/<type>/<fra>_<til>.json
                                       │
hendelser ─────────────────────── build ──▶ daily     (én rad per dag)
(appen eller events.csv)               ├──▶ activities (én rad per økt)
                                       ├──▶ events
                                       └──▶ meta
                                               │
                    grafer og analyse ◀────────┘  (app.js, i appen eller på GitHub Pages)
```

Appen gjør alt dette selv. Kommandolinja (og GitHub Pages) skriver resultatet som JSON-filer som siden leser i statisk modus.

### Prosjektstruktur

| Fil | Innhold |
|---|---|
| `garmin_graf/` | Python-versjonen: |
| `garmin_graf/fetch.py` | Henter rådata i biter, med gjenforsøk ved 429/5xx og hopper over biter som allerede er hentet |
| `garmin_graf/build.py` | Normaliserer rådata til dagsrader. Tolerant uttrekk av feltnavn (se under) |
| `garmin_graf/skjermtid.py` | Leser skjermtid for iPhone og Mac fra kopien av Biome og lager sammendrag per dag |
| `skjermtid/` | Python-versjonens kopieringsprogram (`kopi.swift`) og `installer.sh` for launchd-jobben. Appen bruker `app/skjermtid` i stedet |
| `garmin_graf/fit.py` | Laster ned og leser FIT-filer fra klokkeappene (øvelser med tid per øvelse, Dagbok-hendelser) |
| `klokke/` | Connect IQ-appene *Treningslogg* og *Dagbok* (Monkey C) og byggeskriptet `bygg.sh`. Filoverføringen over USB ligger i `app/klokke` |
| `garmin_graf/demo.py` | Syntetiske data i samme form som API-et |
| `garmin_graf/cli.py` | Kommandoene `fetch`, `build`, `update`, `demo`, `serve` |
| `garmin_graf/server.py` | Lokal webserver med API for å lese og skrive `events.csv` (`GET`/`PUT /api/events`) |
| `app/` | Den nye appen (TypeScript, Vite, Tauri). Se [Utvikling](#utvikling) |
| `site/` | Siden for Python-versjonen. Ingen byggesteg; grafene er håndskrevet SVG |
| `events.csv` | Livshendelsene dine |
| `.github/workflows/pages.yml` | Planlagt henting og publisering til GitHub Pages |
| `.github/workflows/release.yml` | Bygger appen for macOS, Windows og Linux når en `v*`-tag pushes |
| `.github/workflows/test.yml` | Kjører testene ved hver push |
| `tests/` | Tester med fiktive testdata (Playwright): data, henting mot et falskt Garmin-API, API og nettleser. Se [tests/README.md](tests/README.md) |
| `playwright.config.ts`, `package.json` | Testoppsett |

### Tester

```sh
mise run test
```

kjører alle testene mot fiktive testdata i `tests/fixtures/`, først mot Python-versjonen og så mot
den nye appen (`mise run test:python` / `mise run test:ts` for én av dem). Tar under et halvt minutt,
uten å røre dine egne data eller kontakte Garmin. For appen testes også innlogging, henting via
Vite-proxyen, lagring, CSV-import/-eksport og klokkepanelet (`tests/spec/app.spec.ts`). Rust-testene
(`mise run test:rust`) kjører USB-overføringen mot en virtuell klokke, en mappe på disken. Testene sammenligner byggeresultatet med en fasit i
`tests/expected/`, henter fra et falskt Garmin-API og klikker seg gjennom siden i Chromium. De er
skrevet som spesifikasjon, slik at en ny implementasjon kan testes med de samme testene. Se
[tests/README.md](tests/README.md) for hvordan de henger sammen og hvordan du endrer testdata.

### Garmin Personal API

Appen bruker **Garmin Connect Personal API**, som Garmin åpnet for privatpersoner i oktober 2026 som en del av Connect Developer Program. Tidligere krevde Garmins offisielle Health/Activity API at man søkte som bedrift, og private prosjekter måtte bruke uoffisielle biblioteker som etterlignet innloggingen i Garmin Connect-appen (f.eks. `garth`, som nå er avviklet).

Det viktigste å vite om Personal API:

- **Selvbetjent:** nøkkelen lages direkte i Garmin Connect, uten søknad eller godkjenning.
- **Bare egne data, bare til eget bruk:** nøkkelen gir tilgang til din egen konto, og vilkårene sier at den bare skal brukes i verktøy du lager eller drifter selv. Den skal ikke deles.
- **Bare lesing (pull):** du ber om data når du trenger dem. Det finnes ingen webhooks.
- **Autentisering:** nøkkelen sendes som `Authorization: ApiKey <nøkkel>` til tokenendepunktet og byttes mot et kortlivet bearer-token (JWT, ca. 24 timer). Tokenet brukes som `Authorization: Bearer <token>` mot data-endepunktene. Det finnes ingen refresh-token; man henter et nytt token med nøkkelen. Garmins klient cacher tokenet i `~/.config/garmin/connect-personal-api-bearer-token.json`.
- **Nøkkelens levetid:** 30, 90, 180 eller 365 dager. Man kan bare ha én nøkkel om gangen.
- **Begrensninger:** Garmin publiserer ingen faste rate limits, men forbeholder seg retten til å strupe. Appen venter 0,5 s mellom kall og prøver på nytt ved HTTP 429. Det finnes også grenser for hvor mange dager ett kall kan dekke (ca. 28–31 dager for søvn, stress og Body Battery), så appen henter i biter på 28 dager.

Appen bruker Garmins offisielle Python-klient [`garmin-connect-personal-api-python`](https://github.com/garmin/connect-personal-api-python). Basis-URL er `https://personal.connectapi.garmin.com`.

| Data | Endepunkt | Metode i klienten | Bitstørrelse |
|---|---|---|---|
| Token | `POST /personalapitoken-service/personal-api/personal-api-key/token` | `PersonalApiAuthenticator.obtain_token` | – |
| HRV (nattsnitt, ukesnitt, baseline, status) | `GET /hrv-service/hrv/daily/{fra}/{til}` | `get_daily_hrv_summaries` | 28 d |
| Søvn (score, varighet, faser) | `GET /sleep-service/sleep/dailySleepSummariesByDate?startDate&endDate` | `get_daily_sleep_summaries` | 28 d |
| Stress | `GET /usersummary-service/stats/stress/daily/{fra}/{til}` | `get_daily_stress` | 28 d |
| Body Battery | `GET /wellness-service/wellness/bodyBattery/reports/daily?startDate&endDate` | `get_daily_body_battery` | 28 d |
| Daglig sammendrag (hvilepuls, skritt m.m.) | `GET /usersummary-service/v2/dailysummaries?startDate&endDate` | `get_daily_summaries` | 180 d |
| Aktiviteter | `GET /activitylist-service/activities/search/activities` | `search_activities` | 90 d, sider à 100 |
| Original FIT-fil (bare trenings- og styrkeøkter og Dagbok, for klokkeappene) | `GET /download-service/files/activity/{id}` | `download_activity` | én gang per aktivitet |

API-et har flere endepunkter som ikke brukes ennå (SpO2, VO2 maks, vekt, hydrering, fitnessalder, pulssoner). Mer om API-et: [Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) og [Swagger-dokumentasjonen](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/).

### Normalisering av data

`build.py` leser alle rådatafilene og lager én rad per dag med feltene `hrv`, `hrvWeekly`, `hrvLow`/`hrvHigh` (Garmins baseline), `sleepScore`, `sleepH`, `deepH`, `remH`, `rhr`, `stress`, `bbHigh`/`bbLow`, `steps`, `load` (sum treningsbelastning) og `activeMin`.

Garmin dokumenterer ikke alle feltnavn i svarene like godt. Derfor bruker uttrekket en tolerant funksjon `find()`, som leter rekursivt etter første kjente feltnavn (for eksempel `overallSleepScore`, `sleepScores.overall.value` eller `sleepScore`). Etter bygging skriver kommandoen hvor mange dager hvert felt har verdi. Er en kolonne tom, åpne en fil i `data/raw/<type>/`, finn riktig feltnavn og legg det til i listen i `build.py`.

### Manglende HRV-netter

Garmin-klokka har en fast grense for antall filer per datatype, ikke for lagringsplass. De detaljerte HRV-filene ser ut til å holde bare rundt 10 netter. Synkroniserer du sjeldnere enn det, overskrives de eldste nettene før de kommer til Garmin Connect, selv om klokka viser 4 uker med HRV-trend. **Synk minst hver uke.**

Noen av de tapte nettene kan regnes ut. Klokka regner selv ut Garmins 7-dagers snitt (`weeklyAvg`), og det blir synket selv om enkeltnettene ikke ble det. Siden `W(d)` er snittet av nettene `d−6 … d`, er

```
v(d) = v(d+7) − 7 · (W(d+7) − W(d+6))
```

Det gir de 6 siste nettene i hvert hull. Testet mot 1 554 kjente netter er medianfeilen 2 ms (maks 7 ms), fordi Garmin runder av til hele tall. Utregnede netter får `hrvEst: true` og vises som hule prikker i HRV-grafen. De teller med i helsescoren. Nettene tidligere i et hull kan ikke regnes ut og vises som skraverte hull.

### Analysen

Alt regnes ut i nettleseren (`analyse()` i `site/app.js`), så du kan justere innstillingene og se resultatet med en gang. Den fullstendige beskrivelsen med formler finner du bak ⓘ-ikonet ved «Helsescore».

1. **Normalen er din vanlige hverdag:** median og MAD per metrikk over de siste 180 dagene, **uten dager som er markert dårlige**. Beregningen går i to runder: første runde finner dårlige dager, andre runde regner normalen uten dem. Da blir ikke en lang dårlig periode «den nye normalen», og du får ikke en falsk god periode når du er tilbake.
2. **Robust z-avvik per metrikk:** `z = retning × (verdi − median) / (1,4826 × MAD)`, begrenset til ±3. Retningen er +1 for HRV, søvnscore og Body Battery og −1 for hvilepuls og stress.
3. **Helsescore** for en dag er snittet av tilgjengelige z-avvik (minst to metrikker).
4. **Glatting:** sentrert glidende snitt over «Snittvindu» dager (standard 7, 1 = av). Minst halvparten av dagene i vinduet må ha verdi.
5. **Varseltegn**, hvert vurdert over de siste 3 dagene:
   - HRV-snitt under Garmins nedre baseline-grense
   - hvilepuls-snitt ≥ normal + 5 slag/min
   - søvnscore under 60 minst 2 av 3 netter
   - pust minst 2 åndedrag/min over normalen minst 2 av 3 netter, fra august 2025
   - 3 eller flere oppvåkninger (Garmins `awakeCount`) minst 2 av 3 netter, fra august 2025
6. **Dårlige perioder med hysterese:** starter når snittet er ≤ −terskel *eller* minst 2 varseltegn er aktive, og varer til snittet er over −terskel/2 *og* færre enn 2 tegn er aktive. Opphold på inntil 3 dager slås sammen, og perioder kortere enn minimumslengden forkastes. **Gode perioder** er speilbildet: de starter ved snitt ≥ +terskel uten varseltegn og varer til snittet er under +terskel/2 eller et varseltegn slår ut.
7. **Kobling mot hendelser:** for hver periode vises hendelser som overlapper eller starter inntil 14 dager før, og treningsbelastning sammenlignet med snittet. For hver hendelse vises snittscoren før, under og etter.

Valgene er testet på egne data. Med terskel 1,0 blir 18 % av dagene markert dårlige, mot 27 % med den første metoden (symmetrisk ±0,5 rundt medianen). I en simulert dårlig periode på 120 dager holder den nye metoden perioden markert hele veien (100/100/80 % i hver tredjedel) uten falske gode dager etterpå. En glidende 90-dagers normal mistet perioden gradvis (88/63/18 %) og fant 48 «gode» dager rett etter.

Dette er et verktøy for egen refleksjon og mønstergjenkjenning, ikke en medisinsk vurdering.

### Personvern

- I appen ligger API-nøkkelen i nøkkelringen på maskinen, og dataene i appens lokale lager. Tauri-appen får bare lov til å kontakte `personal.connectapi.garmin.com` (HTTP-pluginen og CSP).
- For kommandolinja ligger nøkkelen i `~/.config/garmin/`, og som GitHub-secret i CI. Den sjekkes aldri inn.
- `data/raw/` og `site/data/*.json` er ignorert av git.
- Den lokale serveren lytter bare på `127.0.0.1`, og skriving til `events.csv` godtas bare fra siden selv (Origin-sjekk), så andre nettsider du har åpne kan ikke endre fila.
- Det du publiserer på GitHub Pages er offentlig.
