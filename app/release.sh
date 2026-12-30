#!/usr/bin/env bash
# Lag en ny versjon av Helsegraf: øk versjonsnummeret, commit, tag og push.
#
#   mise run release [patch|minor|major] [--uten-tester]
#
# Uten argument spør skriptet hvilken del som skal økes. Versjonen står i
# app/src-tauri/tauri.conf.json, app/src-tauri/Cargo.toml og Cargo.lock.
# Den nye versjonen på main starter .github/workflows/release.yml, som bygger appen for
# macOS, Windows og Linux og legger filene i et utkast under GitHub Releases.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
CONF=app/src-tauri/tauri.conf.json
CARGO=app/src-tauri/Cargo.toml
LOCK=app/src-tauri/Cargo.lock

die() { echo "Feil: $*" >&2; exit 1; }

part="" tests=1
for a in "$@"; do
  case "$a" in
    patch|minor|major) part=$a ;;
    --uten-tester) tests=0 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "ukjent argument «$a». Bruk patch, minor eller major." ;;
  esac
done

# Sjekk at det som tagges er det som ligger på origin/main, pluss versjonscommiten.
branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = main ] || die "du står på «$branch». Bytt til main først."
[ -z "$(git status --porcelain)" ] || die "arbeidstreet har endringer som ikke er committet."
git fetch --quiet --tags origin main
[ "$(git rev-list --count HEAD..origin/main)" = 0 ] || die "main ligger bak origin/main. Kjør git pull først."

current=$(node -p "require('./$CONF').version")
[[ "$current" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || die "uventet versjon «$current» i $CONF."
major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]} patch=${BASH_REMATCH[3]}
v_patch="$major.$minor.$((patch + 1))"
v_minor="$major.$((minor + 1)).0"
v_major="$((major + 1)).0.0"

if [ -z "$part" ]; then
  echo "Nåværende versjon: $current"
  echo "  1) patch  → $v_patch   (feilrettinger)"
  echo "  2) minor  → $v_minor   (nye funksjoner)"
  echo "  3) major  → $v_major   (store endringer)"
  read -rp "Velg [1]: " choice
  case "${choice:-1}" in
    1|patch) part=patch ;;
    2|minor) part=minor ;;
    3|major) part=major ;;
    *) die "ugyldig valg «$choice»." ;;
  esac
fi
case "$part" in
  patch) next=$v_patch ;;
  minor) next=$v_minor ;;
  major) next=$v_major ;;
esac
tag="v$next"
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && die "taggen $tag finnes allerede."

ahead=$(git rev-list --count origin/main..HEAD)
echo
echo "Ny versjon: $current → $next ($part)"
echo "Pusher main ($ahead commit(s) som ikke er pushet, pluss versjonscommiten) og taggen $tag."
git --no-pager log --oneline origin/main..HEAD | sed 's/^/  /'
read -rp "Fortsette? [j/N] " ok
[[ "$ok" =~ ^[jJyY]$ ]] || { echo "Avbrutt."; exit 1; }

if [ "$tests" = 1 ]; then
  echo "Kjører testene (hopp over med --uten-tester) …"
  mise run test
fi

# Øk versjonen. Node for JSON, perl for TOML og lockfila (bare helsegraf-pakken).
node -e '
  const fs = require("fs"), [file, v] = process.argv.slice(1);
  const s = fs.readFileSync(file, "utf8");
  const out = s.replace(/("version"\s*:\s*")[^"]*(")/, `$1${v}$2`);
  if (out === s) throw new Error(`fant ikke versjonen i ${file}`);
  fs.writeFileSync(file, out);
' "$CONF" "$next"
perl -0pi -e 's/^(\[package\]\n(?:[^\[]*?\n)?version = ")[^"]*(")/${1}'"$next"'${2}/m or die "fant ikke versjonen i '"$CARGO"'\n"' "$CARGO"
perl -0pi -e 's/(name = "helsegraf"\nversion = ")[^"]*(")/${1}'"$next"'${2}/ or die "fant ikke helsegraf i '"$LOCK"'\n"' "$LOCK"

git add "$CONF" "$CARGO" "$LOCK"
git commit --quiet -m "Versjon $next"
git tag -a "$tag" -m "Helsegraf $next"
# Atomisk: enten kommer både main og taggen opp, eller ingen av dem.
git push --atomic origin main "$tag"

repo=$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')
echo
echo "Ferdig: $tag er pushet."
echo "Byggingen:  https://github.com/$repo/actions/workflows/release.yml"
echo "Utkastet:   https://github.com/$repo/releases"
echo "Når byggingen er ferdig (5–10 min), se over utkastet og trykk «Publish release»."
