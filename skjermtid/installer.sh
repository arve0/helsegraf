#!/usr/bin/env bash
# Bygger garmin-graf-skjermtid og installerer en launchd-jobb som kjører den hver 6. time.
#   ./skjermtid/installer.sh            installer eller oppdater
#   ./skjermtid/installer.sh avinstaller
#
# Etter installasjon: gi Full disktilgang til programmet (stien skrives ut under).
# Bygges programmet på nytt, må tilgangen gis på nytt.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$HOME/.local/bin/garmin-graf-skjermtid"
LABEL="no.garmin-graf.skjermtid"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DEST="$ROOT/data/raw/skjermtid/biome"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if [[ "${1:-}" == "avinstaller" ]]; then
  rm -f "$PLIST" "$BIN"
  echo "Avinstallert. Fjern også garmin-graf-skjermtid fra Full disktilgang."
  exit 0
fi

mkdir -p "$(dirname "$BIN")" "$DEST" "$HOME/Library/LaunchAgents"
xcrun swiftc -O "$ROOT/skjermtid/kopi.swift" -o "$BIN"
codesign --force --sign - --identifier "$LABEL" "$BIN"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$BIN</string><string>$DEST</string></array>
  <key>StartInterval</key><integer>21600</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$ROOT/data/raw/skjermtid/kopi.log</string>
  <key>StandardErrorPath</key><string>$ROOT/data/raw/skjermtid/kopi.log</string>
</dict>
</plist>
EOF
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "Installert. Gi Full disktilgang til:"
echo "  $BIN"
echo "(Systeminnstillinger → Personvern og sikkerhet → Full disktilgang → + → ⌘⇧G og lim inn stien.)"
echo "Test deretter med: launchctl kickstart $DOMAIN/$LABEL && cat $ROOT/data/raw/skjermtid/kopi.log"
