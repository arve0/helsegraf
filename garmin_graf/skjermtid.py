"""Skjermtid fra iPhone og denne Macen, lest fra macOS sin Biome-database.

macOS logger hvilken app som er i forgrunnen i Biome-strømmen App.InFocus:
  local/         denne Macen
  remote/<id>/   andre enheter, f.eks. iPhonen når «Del på tvers av enheter» er på

Mappa er beskyttet (krever Full disktilgang). Programmet skjermtid/kopi.swift,
installert som launchd-jobb med skjermtid/installer.sh, kopierer strømmen til
data/raw/skjermtid/biome/ hver 6. time. Bare det programmet trenger tilgang.

Formatet (SEGB med protobuf-poster) er udokumentert, så vi leser det med et mønster:
  felt 3 (varint): 1 = appen kom i forgrunnen, 0 = den forlot forgrunnen
  felt 4 (double): tidspunkt, sekunder siden 2001-01-01 UTC
  felt 6 (tekst):  app-id (bundle id)

Bruksperiodene samles i data/raw/skjermtid/perioder.json (publiseres aldri). Bare
sammendrag per dag havner i site/data/daily.json.
"""

from __future__ import annotations

import json
import logging
import os
import re
import struct
import subprocess
import time as systime
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

log = logging.getLogger(__name__)

LABEL = "no.garmin-graf.skjermtid"
EPOCH = datetime(2001, 1, 1, tzinfo=UTC)
TZ = ZoneInfo("Europe/Oslo")
RECORD = re.compile(rb"\x10([\x00-\x01])\x18([\x00-\x01])!(.{8})2(.)", re.S)
MAX_INTERVAL = 3 * 3600  # lengre perioder er nesten alltid en manglende «slutt»-post
EVENING = time(21, 30)

# Skjermer som ikke er reell bruk: låseskjerm, skjermtid-sperre, hjemskjerm, Macens
# innloggingsvindu og skjermsparer.
IGNORE = (
    "com.apple.sleeplockscreen", "com.apple.screentimeunlock", "com.apple.springboard",
    "com.apple.loginwindow", "com.apple.screensaver", "com.apple.screensaver.engine",
)
# Apper som typisk brukes i bilen via CarPlay. Biome skiller ikke CarPlay fra vanlig
# bruk, så disse telles ikke med i skjermtid på iPhonen.
CAR_APPS = (
    "com.apple.Maps", "com.google.Maps", "com.waze.iphone",
    "com.spotify.client", "com.apple.Music", "com.apple.podcasts",
    "fm.overcast.overcast", "au.com.shiftyjelly.podcasts", "com.audible.iphone",
)


def _events(folder: Path) -> list[tuple[float, int, str]]:
    out: set[tuple[float, int, str]] = set()
    for f in folder.glob("[0-9]*"):
        b = f.read_bytes()
        if not b.startswith(b"SEGB"):
            continue
        for m in RECORD.finditer(b):
            ts = struct.unpack("<d", m.group(3))[0]
            if not 5e8 < ts < 9e8:
                continue
            n = m.group(4)[0]
            out.add((ts, m.group(2)[0], b[m.end():m.end() + n].decode("utf-8", "replace")))
    return sorted(out)


def _device(name: str, events: list[tuple[float, int, str]]) -> str | None:
    """«mac» for denne Macen, «iphone» for iOS-enheter, None for andre Macer."""
    if name == "local":
        return "mac"
    if any(bid.lower().startswith(("com.apple.sleeplockscreen", "com.apple.springboard")) for _, _, bid in events):
        return "iphone"
    return None


def _intervals(events: list[tuple[float, int, str]], dev: str) -> list[dict[str, Any]]:
    out, open_ = [], {}
    for ts, start, bid in events:
        if start:
            open_[bid] = ts
        elif bid in open_:
            s = open_.pop(bid)
            if not bid.lower().startswith(IGNORE) and 0 < ts - s < MAX_INTERVAL:
                out.append({"s": round(s, 1), "e": round(ts, 1), "app": bid, "dev": dev})
    return out


def _refresh_copy(folder: Path) -> None:
    """Be launchd-jobben kopiere nå, og vent til den er ferdig (maks 20 s)."""
    domain = f"gui/{os.getuid()}"
    logfile = folder / "kopi.log"
    before = logfile.stat().st_mtime if logfile.exists() else 0
    if subprocess.run(["launchctl", "kickstart", f"{domain}/{LABEL}"], capture_output=True).returncode != 0:
        log.info("skjermtid     launchd-jobben er ikke installert – kjør ./skjermtid/installer.sh")
        return
    for _ in range(40):
        systime.sleep(0.5)
        if logfile.exists() and logfile.stat().st_mtime > before:
            break
    last = logfile.read_text(encoding="utf-8", errors="replace").strip().splitlines()[-1:] if logfile.exists() else []
    if last and "Ingen tilgang" in last[0]:
        log.warning("skjermtid     %s – gi garmin-graf-skjermtid Full disktilgang", last[0])


def _device_dirs(biome: Path) -> list[Path]:
    """Enhetsmappene i en Biome-strøm. Støtter både macOS sin egen struktur
    (local/ og remote/<id>/) og kopien fra kopi.swift (local/ og <id>/)."""
    out = []
    for p in sorted(x for x in biome.iterdir() if x.is_dir()):
        if p.name == "remote":
            out += sorted(x for x in p.iterdir() if x.is_dir())
        else:
            out.append(p)
    return out


def collect_from(biome: Path, store: Path) -> tuple[int, int]:
    """Les bruksperioder fra en Biome-strøm og slå dem sammen med dem i `store`.
    Gir (nye, totalt)."""
    known = json.loads(store.read_text(encoding="utf-8")) if store.exists() else []
    for x in known:
        x.setdefault("dev", "iphone")  # eldre perioder var bare iPhone
    seen = {(x["s"], x["app"], x["dev"]) for x in known}
    added = 0
    for device in _device_dirs(biome):
        events = _events(device)
        dev = _device(device.name, events) if events else None
        if not dev:
            continue
        for iv in _intervals(events, dev):
            key = (iv["s"], iv["app"], iv["dev"])
            if key not in seen:
                known.append(iv)
                seen.add(key)
                added += 1
    known.sort(key=lambda x: x["s"])
    store.parent.mkdir(parents=True, exist_ok=True)
    tmp = store.with_suffix(".tmp")
    tmp.write_text(json.dumps(known, ensure_ascii=False), encoding="utf-8")
    tmp.replace(store)
    return added, len(known)


def collect(raw_dir: Path) -> int:
    """Oppdater kopien av Biome og slå nye bruksperioder sammen med de gamle."""
    folder = raw_dir / "skjermtid"
    folder.mkdir(parents=True, exist_ok=True)
    _refresh_copy(folder)
    biome = folder / "biome"
    if not biome.exists():
        return 0
    added, total = collect_from(biome, folder / "perioder.json")
    log.info("skjermtid     %d nye bruksperioder, totalt %d", added, total)
    return added


def _local(ts: float) -> datetime:
    return (EPOCH + timedelta(seconds=ts)).astimezone(TZ)


def _union(iv: list[tuple[datetime, datetime]]) -> list[tuple[datetime, datetime]]:
    out: list[tuple[datetime, datetime]] = []
    for s, e in sorted(iv):
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def _minutes(iv: list[tuple[datetime, datetime]], a: datetime, b: datetime) -> float:
    return sum(max(0.0, (min(e, b) - max(s, a)).total_seconds()) for s, e in iv) / 60


def daily_fields(raw_dir: Path, sleep_start: dict[str, datetime]) -> dict[str, dict[str, Any]]:
    """Sammendrag per dato. Bilapper (CAR_APPS) på iPhonen telles ikke.

    phoneMin:     skjermtid på iPhonen den dagen (minutter)
    macMin:       skjermtid på denne Macen den dagen
    screenEveMin: bruk av iPhone eller Mac fra kl. 21:30 kvelden før til innsovning
                  (samtidig bruk telles én gang; lagres på søvndatoen)
    screenGapMin: minutter fra siste bruk av iPhone eller Mac til innsovning
    """
    store = raw_dir / "skjermtid" / "perioder.json"
    if not store.exists():
        return {}
    rows = [x for x in json.loads(store.read_text(encoding="utf-8"))
            if not (x.get("dev", "iphone") == "iphone" and x["app"] in CAR_APPS)]
    if not rows:
        return {}
    by_dev: dict[str, list[tuple[datetime, datetime]]] = {}
    for x in rows:
        by_dev.setdefault(x.get("dev", "iphone"), []).append((_local(x["s"]), _local(x["e"])))
    span = {dev: (iv[0][0].date(), max(e for _, e in iv).date()) for dev, iv in by_dev.items()}
    both = _union([p for iv in by_dev.values() for p in iv])
    # Kveldstall krever at begge enhetene var med i hele perioden.
    eve_from = max(a for a, _ in span.values())
    out: dict[str, dict[str, Any]] = {}
    first = min(a for a, _ in span.values())
    last = max(b for _, b in span.values())
    d = first
    while d <= last:
        row: dict[str, Any] = {}
        start = datetime.combine(d, time(0), TZ)
        for dev, key in (("iphone", "phoneMin"), ("mac", "macMin")):
            a, b = span.get(dev, (None, None))
            # Første og siste dag er ufullstendige og får ikke dagssum.
            if a and a < d < b:
                row[key] = round(_minutes(by_dev[dev], start, start + timedelta(days=1)))
        asleep = sleep_start.get(d.isoformat())
        evening = datetime.combine(d - timedelta(days=1), EVENING, TZ)
        if asleep and evening.date() >= eve_from and evening < asleep <= datetime.combine(d, time(6), TZ):
            row["screenEveMin"] = round(_minutes(both, evening, asleep))
            before = [min(e, asleep) for s, e in both if s < asleep and e > evening - timedelta(hours=3)]
            if before:
                row["screenGapMin"] = max(0, round((asleep - max(before)).total_seconds() / 60))
        if row:
            out[d.isoformat()] = row
        d += timedelta(days=1)
    return out


def sleep_starts(sleep_records: list[dict[str, Any]]) -> dict[str, datetime]:
    out = {}
    for s in sleep_records:
        ts, day = s.get("sleepStartTimestampGMT"), s.get("calendarDate")
        if ts and day:
            out[day] = datetime.fromtimestamp(ts / 1000, UTC).astimezone(TZ)
    return out
