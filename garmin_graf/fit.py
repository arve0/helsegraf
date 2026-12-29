"""Data fra klokkeappene «Treningslogg» og «Dagbok» (mappen klokke/).

Treningslogg:

Appen skriver øvelsene i egne FIT-felt (developer fields): «ovelser» er lista for hele
økta, og «ovelse_nr» per sekund sier hvilken øvelse som pågår (første versjon brukte
én runde per øvelse med navnet i «ovelse»). Personal API gir den originale FIT-fila
(/download-service/files/activity/{id}), så vi laster ned fila for aktuelle
aktivitetstyper og leser feltene derfra.

Dagbok: hver hendelse (hodepine, trøtthet, alkohol, oppvåkning, reise) sendes som en egen
aktivitet på ca. 2 sekunder, oppkalt etter hendelsen («Hodepine lett»). Feltet «hendelser»
inneholder f.eks. «h2-145»: kode, verdi og minutter før aktiviteten startet (eldre versjoner
kunne ha flere, kommaseparert). Disse aktivitetene holdes utenfor treningstallene.

Filene lagres i data/raw/fit/<id>.fit. En tom <id>.skip betyr at fila er lastet
ned før og ikke kom fra appen, så den hentes ikke igjen.
"""

from __future__ import annotations

import io
import logging
import re
import time
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from garmin_fit_sdk import Decoder, Stream

log = logging.getLogger(__name__)

# Samme id som i klokke/*/manifest.xml.
APP_ID = "bdacccddef4447808d72ddfa8e0865a6"         # Treningslogg
DAGBOK_ID = "b6c891139cdd46cdb8a67be31d7c968a"      # Dagbok
APPS = {APP_ID: "treningslogg", DAGBOK_ID: "dagbok"}
FIELD_APPS = {"ovelser": "treningslogg", "ovelse": "treningslogg", "ovelse_nr": "treningslogg", "hendelser": "dagbok"}
DAGBOK_NAME = "Dagbok"

# Aktivitetstyper appen kan lage (sport training med ulike undersporter).
# Andre typer lastes ikke ned.
FIT_TYPES = {"strength_training", "indoor_cardio", "flexibility_training", "training", "mobility", "yoga", "other", "generic"}


def fit_dir(raw_dir: Path) -> Path:
    return raw_dir / "fit"


def fetch_fit(client: Any, activities: list[dict[str, Any]], raw_dir: Path, pause: float = 0.5) -> None:
    """Last ned original FIT-fil for aktiviteter som kan komme fra klokkeappen."""
    folder = fit_dir(raw_dir)
    folder.mkdir(parents=True, exist_ok=True)
    new = 0
    for a in activities:
        aid = a.get("id")
        if not aid or (a.get("type") not in FIT_TYPES and a.get("name") != DAGBOK_NAME):
            continue
        fit, skip = folder / f"{aid}.fit", folder / f"{aid}.skip"
        if fit.exists() or skip.exists():
            continue
        try:
            content = client.download_activity(aid)
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                name = next(n for n in zf.namelist() if n.lower().endswith(".fit"))
                data = zf.read(name)
        except Exception as exc:  # noqa: BLE001 – én feil skal ikke stoppe resten
            log.warning("Kunne ikke hente FIT for aktivitet %s: %s", aid, exc)
            continue
        if parse_fit(data) is not None:
            fit.write_bytes(data)
        else:
            skip.touch()
        new += 1
        time.sleep(pause)
    log.info("fit           hentet %d nye aktivitetsfiler", new)


def parse_fit(data: bytes) -> dict[str, Any] | None:
    """Les en FIT-fil fra klokkeappene. Gir None hvis fila ikke kommer fra dem.

    Treningslogg: {app, sport, minutes, exercises}. Dagbok: {app, events}.
    """
    messages, errors = Decoder(Stream.from_byte_array(bytearray(data))).read()
    if errors:
        log.debug("FIT-feil: %s", errors)
    # Appene kjennes igjen på feltnavnene. Klokka skriver app-id-en som bare nuller for
    # apper som er lagt inn selv (ikke fra Connect IQ Store), så den kan ikke brukes alene.
    ours: dict[Any, str] = {}
    for m in messages.get("developer_data_id_mesgs", []):
        app = APPS.get(bytes(m.get("application_id") or []).hex())
        if app:
            ours[m.get("developer_data_index")] = app
    for d in messages.get("field_description_mesgs", []):
        app = FIELD_APPS.get(d.get("field_name"))
        if app:
            ours.setdefault(d.get("developer_data_index"), app)
    if not ours:
        return None
    app = next(iter(ours.values()))
    names = {
        i: d.get("field_name")
        for i, d in enumerate(messages.get("field_description_mesgs", []))
        if d.get("developer_data_index") in ours
    }

    def dev(msg: dict[str, Any], field: str) -> Any:
        for key, value in (msg.get("developer_fields") or {}).items():
            if names.get(key) == field:
                return value
        return None

    session = (messages.get("session_mesgs") or [{}])[0]
    if app == "dagbok":
        return {"app": app, "events": _dagbok_events(dev(session, "hendelser") or "", session.get("start_time"))}
    listed = [n.strip() for n in (dev(session, "ovelser") or "").split(",") if n.strip()]
    exercises: dict[str, float] = {}
    # Nyere versjon: hvert sekund (record) har «ovelse_nr», 1 = første navn i «ovelser».
    # Tiden telles som avstanden til neste record, maks 5 s, så pauser ikke telles med.
    records = [r for r in messages.get("record_mesgs", []) if r.get("timestamp")]
    for r, nxt in zip(records, records[1:]):
        nr = dev(r, "ovelse_nr")
        if not nr:
            continue
        name = listed[nr - 1] if nr <= len(listed) else f"Øvelse {nr}"
        step = min((nxt["timestamp"] - r["timestamp"]).total_seconds(), 5.0)
        exercises[name] = exercises.get(name, 0.0) + step
    # Første versjon: én runde (lap) per øvelse, med navnet i «ovelse».
    for lap in messages.get("lap_mesgs", []):
        name = (dev(lap, "ovelse") or "").strip()
        if name:
            exercises[name] = exercises.get(name, 0.0) + float(lap.get("total_timer_time") or 0)
    # Øvelser uten registrert tid (f.eks. avkortet fil) tas med fra samlelista.
    for name in listed:
        exercises.setdefault(name, 0.0)
    return {
        "app": app,
        "sport": str(session.get("sub_sport") or session.get("sport") or ""),
        "minutes": round(float(session.get("total_timer_time") or 0) / 60),
        "exercises": [{"name": n, "min": round(s / 60)} for n, s in exercises.items()],
    }


SPORT_LABEL = {"strength_training": "Styrke", "flexibility_training": "Mobilitet", "cardio_training": "Kondisjon inne"}


def watch_events(activities: list[dict[str, Any]], raw_dir: Path) -> list[dict[str, Any]]:
    """Gjør økter fra klokkeappen om til hendelser (kategori trening, skrivebeskyttet)."""
    folder = fit_dir(raw_dir)
    if not folder.exists():
        return []
    by_id = {str(a["id"]): a for a in activities}
    out = []
    for path in sorted(folder.glob("*.fit")):
        act = by_id.get(path.stem)
        info = parse_fit(path.read_bytes())
        if not act or not info or info["app"] != "treningslogg":
            continue
        names = [e["name"] for e in info["exercises"]]
        label = f"{SPORT_LABEL.get(info['sport'], 'Trening')} {info['minutes']} min"
        if names:
            label += ": " + ", ".join(names)
        out.append({
            "start": act["date"], "end": act["date"], "category": "trening", "label": label,
            "watch": True, "activityId": act["id"], "exercises": info["exercises"],
        })
    return out


# ---------- Dagbok ----------

DAGBOK_CODES = {"h": "headache", "t": "fatigue", "a": "alcohol", "v": "wakeup", "r": "travel"}
# Reise: verdien er kategori × 100 + antall dager (samme som klokke/dagbok/source/Hendelser.mc).
TRAVEL_KINDS = {1: "Hytta", 2: "Familie", 3: "Hotell"}
OSLO = ZoneInfo("Europe/Oslo")


def _dagbok_events(text: str, start: Any) -> list[dict[str, Any]]:
    """«h2-145,a3-30» → [{kind, value, time}], time i lokal tid (Europe/Oslo)."""
    if not isinstance(start, datetime):
        return []
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    out = []
    for part in text.split(","):
        m = re.fullmatch(r"([a-z])(\d+)-(\d+)", part.strip())
        if not m or m[1] not in DAGBOK_CODES:
            continue
        t = (start - timedelta(minutes=int(m[3]))).astimezone(OSLO)
        out.append({"kind": DAGBOK_CODES[m[1]], "value": int(m[2]), "time": t})
    return out


def dagbok_events(raw_dir: Path, keep: set[str] | None = None) -> list[dict[str, Any]]:
    """Alle hendelser fra Dagbok-aktivitetene som er lastet ned, sortert på tid.

    `keep` er id-ene som fortsatt finnes i Garmin Connect. Er en Dagbok-aktivitet slettet
    der, hoppes den lokale FIT-fila over – slik fjerner man hendelser.
    """
    folder = fit_dir(raw_dir)
    events = []
    for path in sorted(folder.glob("*.fit")) if folder.exists() else []:
        if keep is not None and path.stem not in keep:
            continue
        info = parse_fit(path.read_bytes())
        if info and info["app"] == "dagbok":
            events += info["events"]
    return sorted(events, key=lambda e: e["time"])


def dagbok_ids(raw_dir: Path) -> set[str]:
    """Aktivitets-id-er som er Dagbok-aktiviteter (holdes utenfor treningstallene)."""
    folder = fit_dir(raw_dir)
    ids = set()
    for path in sorted(folder.glob("*.fit")) if folder.exists() else []:
        info = parse_fit(path.read_bytes())
        if info and info["app"] == "dagbok":
            ids.add(path.stem)
    return ids


def dagbok_trips(raw_dir: Path, keep: set[str] | None = None) -> list[dict[str, Any]]:
    """Reiser fra Dagbok som hendelser i kategori «reise», fra startdag og antall dager."""
    out = []
    for e in dagbok_events(raw_dir, keep):
        if e["kind"] != "travel":
            continue
        kind, n = divmod(e["value"], 100)
        start = e["time"].date()
        end = start + timedelta(days=max(n, 1) - 1)
        label = f"{TRAVEL_KINDS.get(kind, 'Reise')} ({n} {'dag' if n == 1 else 'dager'})"
        out.append({"start": start.isoformat(), "end": end.isoformat(), "category": "reise",
                    "label": label, "watch": True})
    return out


def dagbok_fields(raw_dir: Path, last_day: str | None = None, keep: set[str] | None = None) -> dict[str, dict[str, Any]]:
    """Dagsverdier fra Dagbok.

    - headache, fatigue: verste nivå den kalenderdagen.
    - alcohol: enheter som påvirker natta, lagt på datoen natta slutter (samme dato
      som søvn og HRV for den natta). Drikke før kl. 06 regnes til kvelden før.
    - wakeups: antall registrerte oppvåkninger, lagt på datoen natta slutter
      (registrert etter kl. 18 → neste dato).

    Fra første registrering fylles dager uten registreringer med 0, så korrelasjoner
    og snitt blir riktige (forutsetter at du registrerer det som skjer).
    """
    events = dagbok_events(raw_dir, keep)
    if not events:
        return {}
    days: dict[str, dict[str, Any]] = {}

    def add(d: date, key: str, value: int, how: str) -> None:
        f = days.setdefault(d.isoformat(), {})
        f[key] = max(f.get(key, 0), value) if how == "max" else f.get(key, 0) + value

    for e in events:
        t = e["time"]
        if e["kind"] in ("headache", "fatigue"):
            add(t.date(), e["kind"], e["value"], "max")
        elif e["kind"] == "alcohol":
            add((t - timedelta(hours=6)).date() + timedelta(days=1), "alcohol", e["value"], "sum")
        elif e["kind"] == "wakeup":
            add((t + timedelta(hours=6)).date(), "wakeups", 1, "sum")
    first = min(date.fromisoformat(d) for d in days)
    last = max([date.fromisoformat(d) for d in days] + ([date.fromisoformat(last_day)] if last_day else []))
    d = first
    while d <= last:
        f = days.setdefault(d.isoformat(), {})
        for key in ("headache", "fatigue", "alcohol", "wakeups"):
            f.setdefault(key, 0)
        d += timedelta(days=1)
    return days
