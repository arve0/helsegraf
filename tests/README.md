# Tester

Testene beskriver hva garmin-graf skal gjøre, ikke hvordan koden ser ut. De kjører mot
**fiktive testdata** og starter programmet som en bruker eller nettleser ville gjort. Derfor
er de også spesifikasjonen for den nye TypeScript/Tauri-versjonen i `app/`: samme tester skal
passere for begge.

```sh
mise run test                       # alle tester, først mot Python, så mot TypeScript/Tauri
mise run test:python                # bare Python-versjonen
mise run test:ts                    # bare den nye versjonen (app/), inkludert appmodus
mise run test:ts --project ui       # bare én gruppe (data, api, ui eller app)
mise run test:ts -g "Dagbok"        # bare tester med «Dagbok» i navnet
mise run test:rapport               # åpne HTML-rapporten fra siste kjøring
```

Første gang installeres Playwright og Chromium automatisk (via `npm install` og
`npx playwright install chromium`). Alt kjører lokalt; ingen data sendes noe sted.

## Hvordan det henger sammen

```
tests/fixtures/lag_testdata.py ──► tests/fixtures/raw/        fiktive rådata (som fra Garmin)
                                   tests/fixtures/garmin/fit/  FIT-filer det falske API-et serverer
                                   tests/fixtures/events.csv   fiktive hendelser
                                          │
              build (Python eller TS) ◄───┘
                     │
                     ▼
   tmp/test/<impl>/…/daily.json ═══ sammenlignes med ═══ tests/expected/*.json   (fasit)
```

| Fil | Hva den tester |
|---|---|
| `spec/data.spec.ts` | **Datatester.** Bygger rådataene og sammenligner `daily.json`, `activities.json` og `events.json` med fasiten. I tillegg én navngitt test per regel: datoregler for Dagbok, HRV-estimat, skjermtid, Treningslogg, `events.csv` osv. |
| `spec/fetch.spec.ts` | **Henting.** Starter et falskt Garmin-API (`support/garmin-fake.ts`) og kjører `fetch` mot det. Sjekker innlogging (API-nøkkel → token), at alle dager hentes uten overlapp, hvilke FIT-filer som lastes ned, at ny henting bare tar siste uke, feilmelding ved feil nøkkel, og at henting + build gir fasiten. |
| `spec/skjermtid.spec.ts` | **Skjermtid.** Leser en fiktiv Biome-strøm (`fixtures/biome/`, samme struktur som `~/Library/Biome/streams/restricted/App.InFocus`) og sammenligner `perioder.json` med `expected/skjermtid.json`. Sjekker også at ny innsamling ikke gir duplikater, at eldre perioder beholdes og at en manglende strøm (eller tilgang) gir feil uten å røre fila. Python: `collect_from` i `garmin_graf/skjermtid.py`. Ny versjon: Rust-biblioteket i `app/skjermtid` (samme kode som appen) via `cargo run`. |
| `spec/api.spec.ts` | **API** for den lokale serveren (`GET/PUT /api/events`): validering, opphavssjekk og at `events.csv` skrives riktig. Bare Python-versjonen. |
| `spec/ui.spec.ts` | **Nettleser (ende til ende).** Siden med testdata i Chromium: alle grafer med ⓘ, tidsrom, verdier ved musepekeren, at hendelsesetiketter ikke overlapper, perioder og varseltegn, zoom, korrelasjon, innstillinger og redigering av hendelser. |
| `spec/app.spec.ts` | **Appmodus** (bare `GG_IMPL=ts`): innlogging med API-nøkkel, henting fra det falske Garmin-API-et via Vite-proxyen, bygging i nettleseren, lagring i IndexedDB, utlogging, import/eksport av hendelser som CSV og klokkepanelet (med Tauri-kommandoene byttet ut med svar i siden, siden nettleseren ikke er Tauri). Kjører mot en egen Vite-server på port 8768 med proxy til det falske API-et på port 8767. |
| `app/klokke/tests/virtuell.rs` | **USB til klokka** (Rust, `mise run test:rust`): installerer, erstatter, lister og sletter filer på en virtuell MTP-klokke (en mappe på disken, fra mtp-rs), og sjekker feilmeldingene. |
| `app/src-tauri/tests/watch.rs` | **Klokkekommandoene i appen** (Rust, bare lokalt): installerer de innebygde `.prg`-filene på den virtuelle klokka og sjekker meldingene panelet viser. |
| `support/impl.ts` | Kommandoene for hver implementasjon (`GG_IMPL=python` eller `ts`): `build`, `fetch` og `serve`. Det eneste stedet som vet hvordan programmet startes. |
| `support/prepare.ts` | Bygger testsiden i `tmp/test/<impl>/` før nettlesertestene (kjøres av `webServer` i `playwright.config.ts`). |
| `support/garmin-fake.ts` | Falskt Garmin Personal API som serverer testdataene og logger alle forespørsler. |

## Testdataene

`tests/fixtures/lag_testdata.py` lager 120 dager (1. januar – 30. april 2026) med innplantede
tilfeller: en sykdom i mars (dårlig periode med alle varseltegn), en god periode i april, et hull
i HRV som estimeres, Dagbok-hendelser rundt dato- og midnattsgrenser, en Dagbok-aktivitet som er
slettet i Garmin Connect, Treningslogg-økter (én med app-id som bare nuller), en vanlig økt uten
appfelt og skjermtid med en bilapp som ikke skal telles. Skjermtiden skrives også som en fiktiv
Biome-strøm med feller (hjemskjerm, en annen Mac, for lange perioder, ødelagte filer); skriptet
sjekker at Python-versjonen leser ut nøyaktig de forventede periodene. Skriptet er deterministisk.

Verdiene er valgt slik at avrunding aldri havner midt mellom to tall, så Python (bankers
rounding) og JavaScript (`Math.round`) gir samme svar.

## Endre testdata eller oppførsel

1. Endre `tests/fixtures/lag_testdata.py` og kjør `mise run test:testdata`.
2. Lag ny fasit med `mise run test:oppdater-fasit` (bygger med Python-versjonen).
3. Se over `git diff tests/` – endringene i fasiten **er** endringen i oppførsel.
4. Oppdater de navngitte testene i `spec/` hvis en regel er endret, og kjør `mise run test`.

## Grensesnittet en implementasjon må ha

Alle implementasjoner leser samme miljøvariabler (se `garmin_graf/__init__.py`):

| Variabel | Betydning |
|---|---|
| `GARMIN_GRAF_RAW` | mappe med rådata (`hrv/`, `sleep/`, …, `fit/`, `skjermtid/`) |
| `GARMIN_GRAF_OUT` | mappe der `daily.json`, `activities.json`, `events.json` og `meta.json` skrives |
| `GARMIN_GRAF_EVENTS` | hendelsesfila (CSV: `start,slutt,kategori,beskrivelse`) |
| `GARMIN_GRAF_TODAY` | «i dag» ved henting (`ÅÅÅÅ-MM-DD`) |
| `GARMIN_GRAF_PAUSE` | pause mellom kall til Garmin (sekunder) |
| `GARMIN_PERSONAL_API_KEY`, `GARMIN_PERSONAL_API_BASE_URL` | nøkkel og adresse til Garmin Personal API |

`HOME` settes til en midlertidig mappe under henting, så tokenet ikke lagres i din ekte
`~/.config/garmin`.
