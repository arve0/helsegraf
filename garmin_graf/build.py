"""Normaliserer rådata i data/raw/ til kompakte JSON-filer for nettsiden.

Utdata (site/data/):
  daily.json       – én rad per dag med alle metrikker
  activities.json  – én rad per aktivitet
  events.json      – livshendelser fra events.csv
  meta.json        – tidspunkt for bygg, datoperiode, om dataene er demo

Garmin dokumenterer ikke alle feltnavn like godt, så uttrekket er bevisst
tolerant: `find()` leter rekursivt etter første kjente feltnavn. Får du tomme
kolonner, se i en rådatafil og legg til feltnavnet i listene under.
"""

from __future__ import annotations

import csv
import json
import logging
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from . import EVENTS_CSV, RAW_DIR, SITE_DATA_DIR
from .fit import DAGBOK_NAME, dagbok_fields, dagbok_ids, dagbok_trips, watch_events
from .skjermtid import daily_fields as screen_fields, sleep_starts

log = logging.getLogger(__name__)

DATE_KEYS = ("calendarDate", "date", "calendarDateStr", "summaryDate")


def find(obj: Any, *keys: str, depth: int = 0) -> Any:
    """Finn første numeriske verdi for et av feltnavnene, søk rekursivt i dict/list."""
    if depth > 5:
        return None
    if isinstance(obj, dict):
        for k in keys:
            if k in obj:
                v = obj[k]
                if isinstance(v, dict) and "value" in v:
                    v = v["value"]
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    return v
        for v in obj.values():
            if isinstance(v, (dict, list)):
                r = find(v, *keys, depth=depth + 1)
                if r is not None:
                    return r
    elif isinstance(obj, list):
        for v in obj:
            r = find(v, *keys, depth=depth + 1)
            if r is not None:
                return r
    return None


def find_str(obj: dict[str, Any], *keys: str) -> str | None:
    for k in keys:
        v = obj.get(k)
        if isinstance(v, str) and v:
            return v
    return None


def records(payload: Any) -> list[dict[str, Any]]:
    """Plukk ut listen med dagsobjekter uansett om svaret er liste eller innpakket."""
    if isinstance(payload, list):
        return [r for r in payload if isinstance(r, dict)]
    if isinstance(payload, dict):
        if any(k in payload for k in DATE_KEYS):
            return [payload]
        for v in payload.values():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                return [r for r in v if isinstance(r, dict)]
    return []


def day_of(rec: dict[str, Any]) -> str | None:
    d = find_str(rec, *DATE_KEYS)
    if d is None:
        for sub in rec.values():
            if isinstance(sub, dict):
                d = find_str(sub, *DATE_KEYS)
                if d:
                    break
    return d[:10] if d else None


_raw_dir: Path = RAW_DIR


def load(kind: str) -> list[dict[str, Any]]:
    folder = _raw_dir / kind
    out: list[dict[str, Any]] = []
    for path in sorted(folder.glob("*.json")) if folder.exists() else []:
        out.extend(records(json.loads(path.read_text(encoding="utf-8"))))
    return out


def rnd(v: Any, nd: int = 1) -> float | int | None:
    if v is None:
        return None
    return round(float(v)) if nd == 0 else round(float(v), nd)


def hours(seconds: Any) -> float | None:
    return None if seconds is None else round(float(seconds) / 3600, 2)


def build_daily() -> list[dict[str, Any]]:
    days: dict[str, dict[str, Any]] = defaultdict(dict)

    def put(d: str | None, key: str, value: Any, overwrite: bool = True) -> None:
        if d is None or value is None:
            return
        if overwrite or days[d].get(key) is None:
            days[d][key] = value

    for r in load("hrv"):
        d = day_of(r)
        put(d, "hrv", rnd(find(r, "lastNightAvg", "lastNightAverage", "avgOvernightHrv"), 0))
        put(d, "hrvWeekly", rnd(find(r, "weeklyAvg", "weeklyAverage"), 0))
        base = r.get("baseline") or {}
        put(d, "hrvLow", rnd(find(base, "balancedLow"), 0))
        put(d, "hrvHigh", rnd(find(base, "balancedUpper", "balancedHigh"), 0))
        status = r.get("status") or r.get("hrvStatus")
        if isinstance(status, str):
            put(d, "hrvStatus", status)

    for r in load("sleep"):
        d = day_of(r)
        put(d, "sleepScore", rnd(find(r, "overallSleepScore", "overall", "sleepScore", "sleepScoreValue"), 0))
        put(d, "sleepH", hours(find(r, "sleepTimeSeconds", "sleepTimeInSeconds", "totalSleepTimeInSeconds", "durationInSeconds")))
        put(d, "deepH", hours(find(r, "deepSleepSeconds", "deepSleepDurationInSeconds")))
        put(d, "remH", hours(find(r, "remSleepSeconds", "remSleepInSeconds", "remSleepDurationInSeconds")))
        put(d, "awakeH", hours(find(r, "awakeSleepSeconds", "awakeDurationInSeconds")))
        put(d, "awakeCount", find(r, "awakeCount"))
        put(d, "spo2", rnd(r.get("averageSpO2Value"), 0))
        put(d, "spo2Low", rnd(r.get("lowestSpO2Value"), 0))
        put(d, "resp", rnd(r.get("averageRespirationValue"), 1))
        # Innsovning som timer fra midnatt (23:30 = −0,5, 00:45 = 0,75), lagret på søvndatoen.
        local = r.get("sleepStartTimestampLocal")
        if isinstance(local, (int, float)):
            h = (local / 1000 % 86400) / 3600
            put(d, "bedH", round(h - 24 if h > 15 else h, 2))
        put(d, "hrv", rnd(find(r, "avgOvernightHrv"), 0), overwrite=False)
        put(d, "rhr", rnd(find(r, "restingHeartRate"), 0), overwrite=False)

    for r in load("stress"):
        d = day_of(r)
        put(d, "stress", rnd(find(r, "overallStressLevel", "averageStressLevel", "avgStressLevel"), 0))

    for r in load("body_battery"):
        d = day_of(r)
        hi = find(r, "bodyBatteryHighestValue", "highestValue", "maxBodyBattery")
        lo = find(r, "bodyBatteryLowestValue", "lowestValue", "minBodyBattery")
        arr = r.get("bodyBatteryValuesArray")
        if (hi is None or lo is None) and isinstance(arr, list):
            vals = [p[1] for p in arr if isinstance(p, list) and len(p) > 1 and isinstance(p[1], (int, float))]
            if vals:
                hi = max(vals) if hi is None else hi
                lo = min(vals) if lo is None else lo
        put(d, "bbHigh", rnd(hi, 0))
        put(d, "bbLow", rnd(lo, 0))
        put(d, "bbCharged", rnd(find(r, "charged", "bodyBatteryChargedValue"), 0))
        put(d, "bbDrained", rnd(find(r, "drained", "bodyBatteryDrainedValue"), 0))

    # Daglige sammendrag (v2) er nøstet: heartRate.restingValue, bodyBattery.maxValue,
    # stress.avgLevel, movement.steps.value. De gir hele døgnets min/maks for Body Battery,
    # som er mer presist enn de glisne punktene fra Body Battery-endepunktet.
    for r in load("summaries"):
        d = day_of(r)
        hr = r.get("heartRate") if isinstance(r.get("heartRate"), dict) else {}
        bb = r.get("bodyBattery") if isinstance(r.get("bodyBattery"), dict) else {}
        st = r.get("stress") if isinstance(r.get("stress"), dict) else {}
        put(d, "rhr", rnd(find(hr, "restingValue") or find(r, "restingHeartRate", "restingHeartRateInBeatsPerMinute"), 0))
        put(d, "stress", rnd(find(st, "avgLevel") or find(r, "averageStressLevel", "avgStressLevel"), 0), overwrite=False)
        put(d, "bbHigh", rnd(find(bb, "maxValue") or find(r, "bodyBatteryHighestValue"), 0))
        put(d, "bbLow", rnd(find(bb, "minValue") or find(r, "bodyBatteryLowestValue"), 0))
        put(d, "bbCharged", rnd(find(bb, "chargedValue"), 0), overwrite=False)
        put(d, "bbDrained", rnd(find(bb, "drainedValue"), 0), overwrite=False)
        put(d, "steps", find(r, "totalSteps", "steps"))
        put(d, "sleepH", hours(find(r, "sleepingSeconds")), overwrite=False)

    for a in build_activities():
        if a.get("dagbok"):
            continue
        d = a["date"]
        put(d, "load", round((days[d].get("load") or 0) + (a.get("load") or 0), 0))
        put(d, "activeMin", round((days[d].get("activeMin") or 0) + (a.get("min") or 0), 0))

    # Skjermtid fra iPhone (bare når den er samlet inn lokalt med `garmin-graf skjermtid`).
    for d, fields in screen_fields(_raw_dir, sleep_starts(load("sleep"))).items():
        for k, v in fields.items():
            put(d, k, v)

    # Dagbok fra klokka: hodepine, trøtthet, alkohol og oppvåkninger.
    for d, fields in dagbok_fields(_raw_dir, max(days) if days else None, activity_ids()).items():
        for k, v in fields.items():
            put(d, k, v)

    estimate_missing_hrv(days)
    return [{"date": d, **v} for d, v in sorted(days.items()) if d]


def estimate_missing_hrv(days: dict[str, dict[str, Any]]) -> int:
    """Regn ut manglende HRV-netter fra Garmins 7-dagers snitt (weeklyAvg).

    Klokka regner ut weeklyAvg av de 7 siste nettene selv om enkeltnettene aldri
    ble synket. Ettersom W(d) = snitt av v(d-6..d), gir differansen mellom to
    påfølgende dager v(d) − v(d−7) = 7·(W(d) − W(d−1)), altså

        v(d) = v(d+7) − 7·(W(d+7) − W(d+6))

    Det gir de 6 siste nettene i et hull (de som dekkes av synkede snitt etter
    hullet). Test mot kjente netter: median feil 2 ms, maks 7 ms, på grunn av
    avrunding til hele tall hos Garmin. Verdiene merkes med hrvEst=True.
    """
    def get(d: date, key: str) -> Any:
        return days.get(d.isoformat(), {}).get(key)

    count = 0
    for key in sorted(days):
        if not key or days[key].get("hrv") is not None:
            continue
        d = date.fromisoformat(key)
        a, b = d + timedelta(days=7), d + timedelta(days=6)
        v7, w7, w6 = get(a, "hrv"), get(a, "hrvWeekly"), get(b, "hrvWeekly")
        if None in (v7, w7, w6) or days.get(a.isoformat(), {}).get("hrvEst"):
            continue
        est = round(v7 - 7 * (w7 - w6))
        if est > 0:
            days[key]["hrv"] = est
            days[key]["hrvEst"] = True
            count += 1
    if count:
        log.info("Regnet ut %d manglende HRV-netter fra Garmins 7-dagers snitt", count)
    return count


_activities_cache: list[dict[str, Any]] | None = None


def build_activities() -> list[dict[str, Any]]:
    global _activities_cache
    if _activities_cache is not None:
        return _activities_cache
    seen: set[Any] = set()
    starts: dict[Any, str] = {}
    out = []
    for a in load("activities"):
        aid = a.get("activityId")
        if aid in seen:
            continue
        seen.add(aid)
        start = find_str(a, "startTimeLocal", "startTimeGMT") or ""
        starts[aid] = start
        atype = a.get("activityType")
        type_key = atype.get("typeKey") if isinstance(atype, dict) else atype
        duration = find(a, "duration", "movingDuration", "elapsedDuration")
        out.append({
            "id": aid,
            "date": start[:10],
            "name": a.get("activityName") or type_key or "Aktivitet",
            "type": type_key or "other",
            "min": rnd(duration / 60 if duration else None, 0),
            "km": rnd((find(a, "distance") or 0) / 1000, 1) or None,
            "load": rnd(find(a, "activityTrainingLoad", "trainingLoad"), 0),
            "aerobicTE": rnd(find(a, "aerobicTrainingEffect"), 1),
        })
    # Dagbok-aktivitetene (ca. 2 sekunder) bærer bare hendelser. De merkes og holdes
    # utenfor treningstallene, men trengs for å laste ned FIT-fila.
    dagbok = dagbok_ids(_raw_dir)
    for a in out:
        if a["name"] == DAGBOK_NAME or str(a["id"]) in dagbok:
            a["dagbok"] = True
    out = [a for a in out if a["date"]]
    # Sortert på starttid (ikke bare dato), så rekkefølgen ikke avhenger av hvordan Garmin
    # leverer aktivitetene samme dag.
    out.sort(key=lambda a: (starts.get(a["id"], a["date"]), str(a["id"])))
    _activities_cache = out
    return out


def activity_ids() -> set[str]:
    """Id-ene til alle aktiviteter som finnes i Garmin Connect (også Dagbok)."""
    return {str(a["id"]) for a in build_activities()}


def build_events(path: Path = EVENTS_CSV) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    out = []
    for row in csv.DictReader(lines):
        start = (row.get("start") or "").strip()
        if not start:
            continue
        out.append({
            "start": start,
            "end": (row.get("slutt") or "").strip() or start,
            "category": (row.get("kategori") or "annet").strip().lower(),
            "label": (row.get("beskrivelse") or "").strip(),
        })
    return out


CSV_FIELDS = ("start", "slutt", "kategori", "beskrivelse")
CATEGORIES = ("trening", "jobb", "liv", "sykdom", "reise", "ferie", "familie", "annet")


def write_events_csv(events: list[dict[str, Any]], path: Path = EVENTS_CSV) -> None:
    """Skriv hendelser til events.csv. Kommentarlinjene øverst i fila beholdes."""
    header: list[str] = []
    if path.exists():
        for ln in path.read_text(encoding="utf-8").splitlines():
            if not ln.lstrip().startswith("#"):
                break
            header.append(ln)
    rows = sorted(events, key=lambda e: (e["start"], e["end"], e["label"]))
    tmp = path.with_suffix(".csv.tmp")
    with tmp.open("w", encoding="utf-8", newline="") as f:
        for ln in header:
            f.write(ln + "\n")
        w = csv.writer(f, lineterminator="\n")
        w.writerow(CSV_FIELDS)
        for e in rows:
            w.writerow([e["start"], "" if e["end"] == e["start"] else e["end"], e["category"], e["label"]])
    tmp.replace(path)


def write_events_json() -> list[dict[str, Any]]:
    """Oppdater site/data/events.json fra events.csv, og behold demo- og klokkehendelser."""
    demo: list[dict[str, Any]] = []
    existing = SITE_DATA_DIR / "events.json"
    if existing.exists():
        demo = [e for e in json.loads(existing.read_text(encoding="utf-8")) if e.get("demo") or e.get("watch")]
    events = build_events()
    write("events.json", events + demo)
    return events


def find_gaps(daily: list[dict[str, Any]], key: str, min_days: int = 3) -> list[tuple[str, str, int]]:
    """Perioder på min_days+ dager uten verdi, etter første dag med verdi."""
    by_date = {r["date"]: r for r in daily}
    have = [r["date"] for r in daily if r.get(key) is not None]
    if not have:
        return []
    cur, end = date.fromisoformat(have[0]), date.fromisoformat(daily[-1]["date"])
    gaps, start = [], None
    while cur <= end:
        missing = by_date.get(cur.isoformat(), {}).get(key) is None
        if missing and start is None:
            start = cur
        if not missing and start is not None:
            n = (cur - start).days
            if n >= min_days:
                gaps.append((start.isoformat(), (cur - timedelta(days=1)).isoformat(), n))
            start = None
        cur += timedelta(days=1)
    return gaps


def write(name: str, data: Any) -> None:
    SITE_DATA_DIR.mkdir(parents=True, exist_ok=True)
    (SITE_DATA_DIR / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build(raw_dir: Path = RAW_DIR, demo: bool = False) -> None:
    global _activities_cache, _raw_dir
    _activities_cache = None
    _raw_dir = raw_dir
    daily = build_daily()
    activities = build_activities()
    events = build_events() + watch_events(activities, raw_dir) + dagbok_trips(raw_dir, activity_ids())
    if demo:
        events += [{**e, "demo": True} for e in build_events(raw_dir / "demo-events.csv")]
    write("daily.json", daily)
    write("activities.json", [a for a in activities if not a.get("dagbok")])
    write("events.json", events)
    write("meta.json", {
        "built": datetime.now(UTC).isoformat(timespec="seconds"),
        "from": daily[0]["date"] if daily else None,
        "to": daily[-1]["date"] if daily else None,
        "demo": demo,
    })
    filled = defaultdict(int)
    for row in daily:
        for k in row:
            filled[k] += 1
    log.info("Bygget %d dager, %d aktiviteter, %d hendelser", len(daily), sum(not a.get("dagbok") for a in activities), len(events))
    log.info("Dager med verdi per felt: %s", ", ".join(f"{k}={v}" for k, v in sorted(filled.items()) if k != "date"))
    for key, label in (("hrv", "HRV"), ("sleepScore", "søvnscore"), ("rhr", "hvilepuls")):
        gaps = find_gaps(daily, key)
        if gaps:
            log.info("Hull i %s (3+ dager uten verdi fra Garmin): %s", label,
                     ", ".join(f"{a}–{b} ({n} d)" for a, b, n in gaps))
