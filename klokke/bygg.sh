#!/usr/bin/env bash
# Bygger klokkeappene for Forerunner 955. Hver app ligger i sin egen mappe (treningslogg/, dagbok/).
#   ./klokke/bygg.sh [bygg] [APP]       bygg bin/<App>.prg (uten APP: alle)
#   ./klokke/bygg.sh sim APP            bygg og kjør i simulatoren
#   ./klokke/bygg.sh test [APP]         kjør enhetstestene ((:test)-funksjonene) i simulatoren
#   ./klokke/bygg.sh installer [APP]    bygg og kopier til GARMIN/APPS på klokka over USB
#   ./klokke/bygg.sh avinstaller APP    slett appen fra klokka
set -euo pipefail
cd "$(dirname "$0")"
MODUS="${1:-bygg}"
APPER=("${@:2}")
[[ ${#APPER[@]} -gt 0 ]] || APPER=(treningslogg dagbok)
# Filnavnet på klokka er appnavnet med stor forbokstav: treningslogg → Treningslogg.prg
# Filer kopieres over USB med app/klokke (MTP i Rust), det samme Helsegraf-appen bruker.
klokke() { cargo run --quiet --manifest-path ../app/klokke/Cargo.toml -- "$@"; }
prg() { echo "$(tr '[:lower:]' '[:upper:]' <<<"${1:0:1}")${1:1}.prg"; }

for app in "${APPER[@]}"; do
  [[ -f "$app/manifest.xml" ]] || { echo "Ukjent app: $app (finnes ikke klokke/$app/manifest.xml)"; exit 1; }
done

if [[ "$MODUS" == avinstaller ]]; then
  # Etter frakobling flytter klokka appene inn i sitt interne lager, som ikke kan nås over
  # USB. Da finnes ikke fila lenger, og appen må fjernes på klokka.
  UT=$(for app in "${APPER[@]}"; do klokke slett "GARMIN/APPS/$(prg "$app")"; done)
  echo "$UT"
  if grep -q "^Fantes ikke" <<<"$UT"; then
    echo
    echo "Klokka har allerede tatt appen inn i sitt interne lager, og der kan den ikke slettes over USB."
    echo "Fjern den på klokka: hold inne OPP-knappen (MENU), velg Aktiviteter og apper, velg appen og Fjern."
  fi
  exit
fi

# SDK Manager (GUI) bruker Application Support, kommandolinjeversjonen (mise) bruker ~/.Garmin.
CIQ="${CIQ_HOME:-}"
for d in "$HOME/.Garmin/ConnectIQ" "$HOME/Library/Application Support/Garmin/ConnectIQ"; do
  [[ -z "$CIQ" && -f "$d/current-sdk.cfg" ]] && CIQ="$d"
done
SDK="${CIQ_SDK:-$(cat "$CIQ/current-sdk.cfg" 2>/dev/null || true)}"
SDK="${SDK%/}"
KEY="${CIQ_KEY:-$HOME/.config/garmin/connectiq-developer-key.der}"
DEVICE="${CIQ_DEVICE:-fr955}"
[[ -x "$SDK/bin/monkeyc" ]] || { echo "Fant ikke Connect IQ SDK. Installer SDK Manager og velg en SDK (se README)."; exit 1; }
# Kompilatoren og simulatoren leter bare i Application Support. Bruker vi
# kommandolinjeversjonen, lenker vi enheter og fonter dit.
APPSUP="$HOME/Library/Application Support/Garmin/ConnectIQ"
if [[ "$CIQ" != "$APPSUP" ]]; then
  for sub in Devices Fonts; do
    [[ -d "$CIQ/$sub" ]] || continue
    [[ -d "$APPSUP/$sub" && ! -L "$APPSUP/$sub" ]] && rmdir "$APPSUP/$sub" 2>/dev/null
    [[ -e "$APPSUP/$sub" ]] || { mkdir -p "$APPSUP" && ln -s "$CIQ/$sub" "$APPSUP/$sub"; }
  done
fi
[[ -d "$CIQ/Devices/$DEVICE" ]] || { echo "Mangler enhetsfil for $DEVICE. Last den ned med mise run klokke:sdk."; exit 1; }
if [[ ! -f "$KEY" ]]; then
  echo "Lager utviklernøkkel i $KEY"
  mkdir -p "$(dirname "$KEY")"
  openssl genrsa -out "${KEY%.der}.pem" 4096 2>/dev/null
  openssl pkcs8 -topk8 -inform PEM -outform DER -in "${KEY%.der}.pem" -out "$KEY" -nocrypt
  chmod 600 "${KEY%.der}.pem" "$KEY"
fi

# Trenger <prg> å bygges på nytt? Ja hvis den mangler eller en fil i appmappa (kildekode,
# manifest.xml, monkey.jungle, ressurser) er nyere. Bytte av SDK eller utviklernøkkel
# fanges ikke opp; slett klokke/bin/ for å tvinge fram ny bygging.
utdatert() { [[ ! -f "$2" ]] || [[ -n "$(find "$1" -type f -newer "$2" -print -quit)" ]]; }

# Start simulatoren hvis den ikke kjører (monkeydo trenger den).
start_sim() {
  if ! pgrep -qf "ConnectIQ.app/Contents/MacOS/simulator"; then
    open "$SDK/bin/ConnectIQ.app"
    echo "Venter på at simulatoren starter …"
  fi
  # Vent til simulatoren tar imot apper (lytter på en port i 1234–1238). Prosessen finnes
  # en god stund før det, og et fast antall sekunder var for kort: monkeydo ga opp med
  # «Unable to connect to simulator».
  local pid=""
  for _ in $(seq 60); do
    pid=$(pgrep -f "ConnectIQ.app/Contents/MacOS/simulator" | head -1)
    [[ -n "$pid" ]] && lsof -nP -a -p "$pid" -iTCP:1234-1238 -sTCP:LISTEN >/dev/null 2>&1 && break
    sleep 1
  done
  sleep 1
  # En gammel monkeydo fra forrige kjøring kan henge igjen og stå i veien. Stopp den.
  pkill -f "MonkeyDoDeux -f bin/[A-Za-z-]*\.prg" 2>/dev/null || true
}

mkdir -p bin
if [[ "$MODUS" == test ]]; then
  start_sim
  FEIL=0
  for app in "${APPER[@]}"; do
    ut="bin/${app}-test.prg"
    if utdatert "$app" "$ut"; then
      "$SDK/bin/monkeyc" -f "$app/monkey.jungle" -d "$DEVICE" -y "$KEY" -o "$ut" -w --unit-test
    fi
    LOGG=$("$SDK/bin/monkeydo" "$ut" "$DEVICE" -t 2>&1) || true
    echo "$LOGG"
    # monkeydo gir ikke feilkode når en test feiler; se etter resultatlinja.
    grep -q "^PASSED" <<<"$LOGG" && ! grep -qE "^(FAILED|ERROR)" <<<"$LOGG" || FEIL=1
  done
  exit $FEIL
fi

for app in "${APPER[@]}"; do
  if utdatert "$app" "bin/$(prg "$app")"; then
    "$SDK/bin/monkeyc" -f "$app/monkey.jungle" -d "$DEVICE" -y "$KEY" -o "bin/$(prg "$app")" -w
    echo "Bygget klokke/bin/$(prg "$app")"
  else
    echo "klokke/bin/$(prg "$app") er oppdatert (ingen endringer i klokke/$app/)"
  fi
  # Helsegraf-appen bygger inn denne kopien og installerer den fra panelet «Klokkeapper».
  cp "bin/$(prg "$app")" "../app/src-tauri/klokkeapper/$(prg "$app")"
done

case "$MODUS" in
  bygg) ;;
  sim)
    [[ ${#APPER[@]} -eq 1 ]] || { echo "Velg én app: ./klokke/bygg.sh sim treningslogg|dagbok"; exit 1; }
    start_sim
    "$SDK/bin/monkeydo" "bin/$(prg "${APPER[0]}")" "$DEVICE" &
    MD=$!
    # Hent simulatorvinduet fram, også når simulatoren var åpen fra før.
    sleep 2
    open "$SDK/bin/ConnectIQ.app"
    wait $MD ;;
  installer)
    for app in "${APPER[@]}"; do klokke send "bin/$(prg "$app")" GARMIN/APPS; done ;;
  *) echo "Ukjent valg: $MODUS (bygg, sim, test, installer, avinstaller)"; exit 1 ;;
esac
