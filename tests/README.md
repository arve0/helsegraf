# Tester

Testene beskriver hva Helsegraf skal gjøre, ikke hvordan koden ser ut. De kjører mot
**fiktive testdata** og starter programmet slik en bruker eller nettleser ville gjort.

```sh
mise run test                       # alle testene: Rust, typesjekk og Playwright
mise run test --project ui          # bare én gruppe (data, ui eller app)
mise run test -g "Dagbok"           # bare tester med «Dagbok» i navnet
mise run test:rust                  # bare Rust-testene
mise run test:rapport               # åpne HTML-rapporten fra siste kjøring
```

Første gang installeres Playwright og Chromium automatisk (via `npm install` og
`npx playwright install chromium`). Alt kjører lokalt; ingen data sendes noe sted.

## Hvordan det henger sammen

```
tests/fixtures/lag_testdata.ts ──► tests/fixtures/raw/        fiktive rådata (som fra Garmin)
                                   tests/fixtures/garmin/fit/  FIT-filer det falske API-et serverer
                                   tests/fixtures/biome/       fiktiv skjermtid fra macOS
                                   tests/fixtures/events.csv   fiktive hendelser
                                          │
              app/cli/build.ts ◄──────────┘
                     │
                     ▼
         tmp/test/…/daily.json ═══ sammenlignes med ═══ tests/expected/*.json   (fasit)
```

| Fil | Hva den tester |
|---|---|
| `spec/data.spec.ts` | **Datatester.** Bygger rådataene og sammenligner `daily.json`, `activities.json` og `events.json` med fasiten. I tillegg én navngitt test per regel: datoregler for Dagbok, HRV-estimat, skjermtid, Treningslogg, `events.csv` osv. |
| `spec/fetch.spec.ts` | **Henting.** Starter et falskt Garmin-API (`support/garmin-fake.ts`) og kjører `app/cli/fetch.ts` mot det. Sjekker innlogging (API-nøkkel → token), at alle dager hentes uten overlapp, hvilke FIT-filer som lastes ned, at ny henting bare tar siste uke, feilmelding ved feil nøkkel, og at henting + bygging gir fasiten. |
| `spec/skjermtid.spec.ts` | **Skjermtid.** Leser en fiktiv Biome-strøm (`fixtures/biome/`, samme struktur som `~/Library/Biome/streams/restricted/App.InFocus`) med Rust-biblioteket i `app/skjermtid` (samme kode som appen, via `cargo run`) og sammenligner `perioder.json` med `expected/skjermtid.json`. Sjekker også at ny innsamling ikke gir duplikater, at eldre perioder beholdes og at en manglende strøm (eller tilgang) gir feil uten å røre fila. |
| `spec/ui.spec.ts` | **Grensesnittet (ende til ende).** Appen i Chromium, logget inn mot det falske Garmin-API-et med `events.csv` og skjermtiden fra testdataene importert (`support/app-side.ts`): alle grafer med ⓘ, tidsrom, verdier og periodefarge i avlesningen, at hendelsesetiketter ikke overlapper, perioder og varseltegn, zoom, korrelasjon, innstillinger og redigering av hendelser. |
| `spec/app.spec.ts` | **Appen:** innlogging med API-nøkkel, henting fra det falske Garmin-API-et via Vite-proxyen, bygging i nettleseren, lagring i IndexedDB, utlogging, import/eksport av hendelser som CSV, klokkepanelet, nøkkelfangsten og skjermtidspanelet (med Tauri-kommandoene byttet ut med svar i siden, siden nettleseren ikke er Tauri). Appen er laget for Tauri-vinduet; i testene kjører samme side i Chromium mot Vite på port 8768, som sender Garmin-kallene videre til det falske API-et på port 8767. |
| `app/klokke/tests/virtuell.rs` | **USB til klokka** (Rust, `mise run test:rust`): installerer, erstatter, lister og sletter filer på en virtuell MTP-klokke (en mappe på disken, fra mtp-rs), og sjekker feilmeldingene. |
| `app/src-tauri/tests/watch.rs` | **Klokkekommandoene i appen** (Rust, bare lokalt): installerer de innebygde `.prg`-filene på den virtuelle klokka og sjekker meldingene panelet viser. |
| `klokke/dagbok/source/TastaturTest.mc` | **Tastaturet i Dagbok** (Connect IQ-enhetstester, `mise run klokke:test`, bare lokalt fordi de trenger SDK og simulator): trykker på skjermen i piksler og sjekker teksten: gjentatte trykk, ÆØÅ-siden, shift, mellomrom, sletting, tall og tegn, maks lengde, og at trykk utenfor tastene ikke lukker tastaturet. Garmin har ingen måte å sende trykk til simulatoren utenfra, så testene kaller samme kode som et ekte trykk når fram til. |
| `support/impl.ts` | Kommandoene testene kjører: `build`, `fetch`, skjermtidsinnsamling og serverne. Det eneste stedet som vet hvordan programmene startes. |
| `support/app-side.ts` | Åpner appen i testene: fast «i dag», innlogging, og appen med testdataene hentet inn. |
| `support/garmin-fake.ts` | Falskt Garmin Personal API som serverer testdataene og logger alle forespørsler. |

## Testdataene

`tests/fixtures/lag_testdata.ts` lager 120 dager (1. januar – 30. april 2026) med innplantede
tilfeller: en sykdom i mars (dårlig periode med alle varseltegn), en god periode i april, et hull
i HRV som estimeres, Dagbok-hendelser rundt dato- og midnattsgrenser, en Dagbok-aktivitet som er
slettet i Garmin Connect, Treningslogg-økter (én med app-id som bare nuller), en vanlig økt uten
appfelt og skjermtid med en bilapp som ikke skal telles. Skjermtiden skrives også som en fiktiv
Biome-strøm med feller (hjemskjerm, en annen Mac, for lange perioder, ødelagte filer); skriptet
sjekker at Rust-biblioteket leser ut nøyaktig de forventede periodene. Skriptet er deterministisk.

Skriptet var opprinnelig skrevet i Python. Det trekker tallene med samme generator som Pythons
`random.Random`, så testdataene ble de samme etter overgangen. Verdiene er valgt slik at avrunding
aldri havner midt mellom to tall, så Pythons regler (bankers rounding, som `pyRound` i
`app/src/core/util.ts` følger) og vanlig avrunding gir samme svar.

## Endre testdata eller oppførsel

1. Endre `tests/fixtures/lag_testdata.ts` og kjør `mise run test:testdata`.
2. Lag ny fasit med `mise run test:oppdater-fasit` (bygger med `app/cli/build.ts`).
3. Se over `git diff tests/`: endringene i fasiten **er** endringen i oppførsel.
4. Oppdater de navngitte testene i `spec/` hvis en regel er endret, og kjør `mise run test`.

## Miljøvariabler

Programmene i `app/cli` (samme logikk som appen, mot filer på disk) leser disse; testene setter dem:

| Variabel | Betydning |
|---|---|
| `HELSEGRAF_RAW` | mappe med rådata (`hrv/`, `sleep/`, …, `fit/`, `skjermtid/`) |
| `HELSEGRAF_OUT` | mappe der `daily.json`, `activities.json`, `events.json` og `meta.json` skrives |
| `HELSEGRAF_EVENTS` | hendelsesfila (CSV: `start,slutt,kategori,beskrivelse`) |
| `HELSEGRAF_TODAY` | «i dag» ved henting (`ÅÅÅÅ-MM-DD`) |
| `HELSEGRAF_PAUSE` | pause mellom kall til Garmin (sekunder) |
| `GARMIN_PERSONAL_API_KEY`, `GARMIN_PERSONAL_API_BASE_URL` | nøkkel og adresse til Garmin Personal API |

`HOME` settes til en midlertidig mappe under henting, så tokenet ikke lagres i din ekte
`~/.config/garmin`.
