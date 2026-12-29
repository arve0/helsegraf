"""Lager de fiktive testdataene i tests/fixtures/ (deterministisk, samme resultat hver gang).

    uv run python tests/fixtures/lag_testdata.py

Dataene dekker 120 dager (2026-01-01 – 2026-04-30) i samme form som Garmin Personal API
og klokkeappene leverer, med innplantede tilfeller som testene sjekker:

- sykdom 5.–12. mars: lav HRV, høy hvilepuls, høy pust, dårlig søvn (dårlig periode)
- hull i HRV 1.–4. februar der bare 7-dagers snittet finnes (HRV estimeres)
- Treningslogg-økter: én med ekte app-id, én med app-id som bare nuller
- Dagbok-hendelser rundt 13.–20. februar, en reise 19.–21. mars, og en slettet hendelse
- en vanlig yoga-økt (FIT uten appfelt) som skal hoppes over
- skjermtid 20.–25. april på iPhone og Mac, med en bilapp som ikke skal telles
- events.csv med kommentarer, sitattegn og store bokstaver i kategori

Endrer du noe her, kjør skriptet og deretter `mise run test:oppdater-fasit` for å lage ny
fasit i tests/expected/, og se over endringene i git før du sjekker dem inn.
"""

from __future__ import annotations

import datetime as dt
import json
import random
import shutil
import struct
from pathlib import Path
from zoneinfo import ZoneInfo

from garmin_fit_sdk import Encoder, Profile

HERE = Path(__file__).resolve().parent
RAW = HERE / "raw"
BIOME = HERE / "biome"
GARMIN = HERE / "garmin"  # det falske Garmin-API-et serverer FIT-filene herfra
OSLO = ZoneInfo("Europe/Oslo")
UTC = dt.timezone.utc
START = dt.date(2026, 1, 1)
DAYS = 120
SICK = (dt.date(2026, 3, 5), dt.date(2026, 3, 12))
HRV_GAP = (dt.date(2026, 2, 1), dt.date(2026, 2, 4))
APP_TRENINGSLOGG = "bdacccddef4447808d72ddfa8e0865a6"
APP_DAGBOK = "b6c891139cdd46cdb8a67be31d7c968a"
MESG = Profile["mesg_num"]
EPOCH_2001 = dt.datetime(2001, 1, 1, tzinfo=UTC)


def local(d: dt.date, h: int, m: int = 0) -> dt.datetime:
    return dt.datetime(d.year, d.month, d.day, h, m, tzinfo=OSLO)


def ms(t: dt.datetime) -> int:
    return int(t.timestamp() * 1000)


def ms_local(t: dt.datetime) -> int:
    """Garmins «Local»-tidsstempel: lokal veggklokketid regnet som om den var UTC."""
    return ms(t.replace(tzinfo=UTC)) if t.tzinfo is None else ms(t.astimezone(OSLO).replace(tzinfo=UTC))


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


# ---------- Helsedata ----------

def health() -> dict[str, list]:
    rnd = random.Random(20260101)
    hrv_true: list[int] = []
    hrv, sleep, stress, bb, summaries = [], [], [], [], []
    for i in range(DAYS):
        d = START + dt.timedelta(days=i)
        sick = SICK[0] <= d <= SICK[1]
        good = dt.date(2026, 4, 6) <= d <= dt.date(2026, 4, 16)
        lift = -1.0 if sick else (0.6 if good else 0.0)
        h = round(34 + 10 * lift + rnd.choice([-3, -2, -1, 0, 1, 2, 3]))
        hrv_true.append(h)
        week = hrv_true[-7:]
        iso = d.isoformat()
        rec = {
            "calendarDate": iso,
            "weeklyAvg": round(sum(week) / len(week)),  # k/7 gir aldri .5
            "lastNightAvg": h,
            "baseline": {"lowUpper": 26, "balancedLow": 29, "balancedUpper": 40, "markerValue": 0.5},
            "status": "UNBALANCED" if sick else "BALANCED",
        }
        if HRV_GAP[0] <= d <= HRV_GAP[1]:
            del rec["lastNightAvg"]  # natta ble aldri synket, men snittet finnes
        hrv.append(rec)

        rhr = 56 + (8 if sick else (-2 if good else 0)) + rnd.choice([-1, 0, 1])
        resp = 15 + (3 if sick else 0) + rnd.choice([0, 0, 1])
        # Innsovning mellom 22:30 og 00:30 natta før, i hele minutter.
        bed = local(d - dt.timedelta(days=1), 22, 30) + dt.timedelta(minutes=rnd.randrange(0, 121))
        asleep_min = (6 * 60 if sick else 7 * 60) + rnd.randrange(0, 91)
        awake_min = 10 + rnd.randrange(0, 31) + (25 if sick else 0)
        wake = bed + dt.timedelta(minutes=asleep_min + awake_min)
        deep = 60 + rnd.randrange(-20, 31)
        rem = 90 + rnd.randrange(-25, 31)
        score = max(30, min(95, 78 - (22 if sick else 0) + (6 if good else 0) + rnd.randrange(-6, 7)))
        sleep.append({
            "calendarDate": iso,
            "sleepTimeSeconds": asleep_min * 60,
            "sleepStartTimestampGMT": ms(bed),
            "sleepEndTimestampGMT": ms(wake),
            "sleepStartTimestampLocal": ms_local(bed),
            "sleepEndTimestampLocal": ms_local(wake),
            "deepSleepSeconds": deep * 60,
            "lightSleepSeconds": (asleep_min - deep - rem) * 60,
            "remSleepSeconds": rem * 60,
            "awakeSleepSeconds": awake_min * 60,
            "awakeCount": (3 if sick else 1) + rnd.choice([-1, 0, 0, 1]),
            "averageSpO2Value": 97 - (2 if sick else 0) + rnd.choice([-1, 0, 1]),
            "lowestSpO2Value": 90 - (3 if sick else 0) + rnd.choice([-2, -1, 0, 1, 2]),
            "averageRespirationValue": float(resp),
            "avgSleepStress": 18 + (10 if sick else 0),
            "sleepScores": {"overall": {"value": score, "qualifierKey": "FAIR"}},
        })
        st = 28 + (14 if sick else 0) + (-4 if good else 0) + rnd.choice([-3, -2, 0, 2, 3])
        stress.append({"calendarDate": iso, "values": {"overallStressLevel": st, "restStressDuration": 30000}})
        hi = max(10, min(100, 78 - (28 if sick else 0) + (8 if good else 0) + rnd.randrange(-5, 6)))
        lo = max(5, hi - 55 - rnd.randrange(0, 11))
        bb.append({
            "date": iso, "charged": hi - lo + 5, "drained": hi - lo + 8,
            "bodyBatteryValuesArray": [[ms(local(d, 7)), hi], [ms(local(d, 22)), lo]],
        })
        summaries.append({
            "calendarDate": iso,
            "movement": {"steps": {"goal": 8000, "value": 6000 + rnd.randrange(0, 6001)}},
            "heartRate": {"minValue": rhr - 2, "maxValue": 150, "restingValue": rhr},
            "stress": {"avgLevel": st, "maxLevel": 90},
            "bodyBattery": {"minValue": lo, "maxValue": hi, "chargedValue": hi - lo + 5, "drainedValue": hi - lo + 8},
        })
    return {"hrv": hrv, "sleep": sleep, "stress": stress, "body_battery": bb, "summaries": summaries}


# ---------- Aktiviteter og FIT ----------

def activity(aid: int, name: str, type_key: str, start: dt.datetime, seconds: int, **extra: object) -> dict:
    return {
        "activityId": aid,
        "activityName": name,
        "startTimeLocal": start.astimezone(OSLO).strftime("%Y-%m-%d %H:%M:%S"),
        "startTimeGMT": start.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S"),
        "activityType": {"typeId": 1, "typeKey": type_key, "parentTypeId": 17},
        "duration": float(seconds),
        "elapsedDuration": float(seconds),
        "movingDuration": float(seconds),
        **extra,
    }


def fit_header(e: Encoder, t: dt.datetime) -> None:
    e.on_mesg(MESG["FILE_ID"], {"type": "activity", "manufacturer": "development", "product": 0,
                                "time_created": t, "serial_number": 1})


def fit_dagbok(start: dt.datetime, text: str) -> bytes:
    """Som Dagbok-appen: økt på 2 s med utviklerfeltet «hendelser» på session."""
    e = Encoder()
    did = {"developer_data_index": 0, "application_id": list(bytes.fromhex(APP_DAGBOK))}
    fds = [
        {"developer_data_index": 0, "field_definition_number": 0, "fit_base_type_id": 7, "field_name": "hendelser"},
        {"developer_data_index": 0, "field_definition_number": 1, "fit_base_type_id": 2, "field_name": "versjon"},
    ]
    fit_header(e, start)
    e.on_mesg(MESG["DEVELOPER_DATA_ID"], did)
    for i, fd in enumerate(fds):
        e.on_mesg(MESG["FIELD_DESCRIPTION"], fd)
        e.add_developer_field(i, did, fd)
    e.on_mesg(MESG["RECORD"], {"timestamp": start, "heart_rate": 60})
    e.on_mesg(MESG["SESSION"], {"timestamp": start + dt.timedelta(seconds=2), "start_time": start,
                                "sport": "generic", "total_timer_time": 2.0,
                                "developer_fields": {0: text, 1: 1}})
    return bytes(e.close())


def fit_treningslogg(start: dt.datetime, sub_sport: str, plan: list[tuple[int, int]], names: list[str],
                     app_id: str = APP_TRENINGSLOGG) -> bytes:
    """Som Treningslogg: «ovelser» på session og «ovelse_nr» på hvert sekund (record).

    plan: [(øvelsesnummer, sekunder)], 0 = ingen øvelse valgt. En pause på 2 min legges
    inn etter første blokk, og skal ikke telles med.
    """
    e = Encoder()
    did = {"developer_data_index": 0, "application_id": list(bytes.fromhex(app_id))}
    fds = [
        {"developer_data_index": 0, "field_definition_number": 1, "fit_base_type_id": 7, "field_name": "ovelser"},
        {"developer_data_index": 0, "field_definition_number": 2, "fit_base_type_id": 2, "field_name": "ovelse_nr"},
    ]
    fit_header(e, start)
    e.on_mesg(MESG["DEVELOPER_DATA_ID"], did)
    for i, fd in enumerate(fds):
        e.on_mesg(MESG["FIELD_DESCRIPTION"], fd)
        e.add_developer_field(i, did, fd)
    t, total = start, 0
    for block, (nr, secs) in enumerate(plan):
        for _ in range(secs):
            e.on_mesg(MESG["RECORD"], {"timestamp": t, "heart_rate": 110, "developer_fields": {1: nr}})
            t += dt.timedelta(seconds=1)
            total += 1
        if block == 0:
            t += dt.timedelta(minutes=2)
    e.on_mesg(MESG["RECORD"], {"timestamp": t, "heart_rate": 100, "developer_fields": {1: 0}})
    e.on_mesg(MESG["SESSION"], {"timestamp": t, "start_time": start, "sport": "training", "sub_sport": sub_sport,
                                "total_timer_time": float(total), "developer_fields": {0: ",".join(names)}})
    return bytes(e.close())


def fit_plain(start: dt.datetime) -> bytes:
    """En vanlig økt fra klokka uten appfelt (skal hoppes over)."""
    e = Encoder()
    fit_header(e, start)
    e.on_mesg(MESG["RECORD"], {"timestamp": start, "heart_rate": 80})
    e.on_mesg(MESG["SESSION"], {"timestamp": start + dt.timedelta(minutes=30), "start_time": start,
                                "sport": "training", "sub_sport": "yoga", "total_timer_time": 1800.0})
    return bytes(e.close())


def activities_and_fit() -> tuple[list[dict], dict[int, bytes], set[int]]:
    """Gir (aktivitetsliste, FIT-filer per id, id-er som skal ligge i raw/fit)."""
    rnd = random.Random(42)
    acts: list[dict] = []
    fits: dict[int, bytes] = {}
    for i in range(0, DAYS, 3):
        d = START + dt.timedelta(days=i)
        if SICK[0] <= d <= SICK[1]:
            continue
        minutes = 30 + rnd.randrange(0, 31)
        acts.append(activity(
            700000 + i, "Løping", "running", local(d, 17, 15), minutes * 60,
            distance=float(minutes * 165 + rnd.randrange(0, 50) * 10 + 3),
            activityTrainingLoad=float(60 + rnd.randrange(0, 80)),
            aerobicTrainingEffect=round(2.0 + rnd.randrange(0, 20) / 10, 1),
        ))

    # Treningslogg med ekte app-id: 4 min roing, 5 min knebøy (pause og 0 telles ikke).
    t = local(dt.date(2026, 2, 10), 18, 0)
    acts.append(activity(800001, "Styrke", "strength_training", t, 600, activityTrainingLoad=35.0))
    fits[800001] = fit_treningslogg(t, "strength_training", [(1, 240), (2, 300), (0, 60)], ["Roing", "Knebøy"])
    # Treningslogg der klokka skrev app-id som bare nuller (sideloadet app).
    t = local(dt.date(2026, 4, 22), 7, 30)
    acts.append(activity(800002, "Kondisjon inne", "indoor_cardio", t, 420, activityTrainingLoad=20.0))
    fits[800002] = fit_treningslogg(t, "cardio_training", [(1, 180), (2, 240)], ["Sykkel", "Hengende beinhev"],
                                    app_id="00" * 16)
    # Vanlig yoga-økt uten appfelt.
    t = local(dt.date(2026, 3, 25), 19, 0)
    acts.append(activity(800003, "Yoga", "yoga", t, 1800))
    fits[800003] = fit_plain(t)

    # Dagbok: én aktivitet per hendelse (navn etter hendelsen), pluss et eldre
    # format med flere hendelser i samme aktivitet.
    dagbok = [
        # id, navn, sendt (lokal tid), tekst
        (900001, "Alkohol 3 enh.", local(dt.date(2026, 2, 14), 8, 0), "a3-660"),       # kl. 21:00 13.2. → natt til 14.2.
        (900002, "Våknet 03:10", local(dt.date(2026, 2, 14), 3, 10), "v1-0"),          # → 14.2.
        (900003, "Våknet 23:40", local(dt.date(2026, 2, 15), 23, 40), "v1-0"),         # etter kl. 18 → 16.2.
        (900004, "Hodepine middels", local(dt.date(2026, 2, 15), 10, 30), "h2-30"),    # 10:00
        (900005, "Hodepine lett", local(dt.date(2026, 2, 15), 18, 0), "h1-0"),         # verste samme dag = 2
        (900006, "Veldig trøtt", local(dt.date(2026, 2, 20), 14, 0), "t3-0"),
        (900007, "Hytta 3 dager", local(dt.date(2026, 3, 20), 12, 0), "r103-1440"),    # startet 19.3., 3 dager
        (900008, "Dagbok", local(dt.date(2026, 4, 25), 21, 0), "h1-30,a2-0,x9-0"),     # gammelt format, ukjent kode
    ]
    for aid, name, t, text in dagbok:
        acts.append(activity(aid, name, "other", t, 2))
        fits[aid] = fit_dagbok(t, text)
    # Slettet i Garmin Connect: FIT-fila ligger lokalt, men aktiviteten finnes ikke lenger.
    deleted = 900099
    fits[deleted] = fit_dagbok(local(dt.date(2026, 2, 18), 12, 0), "h3-0")

    keep = {a for a in fits if a != 800003}  # yoga-økta blir .skip, ikke .fit
    return sorted(acts, key=lambda a: a["startTimeGMT"]), fits, keep


# ---------- Skjermtid ----------

def screen_time(sleep: list[dict]) -> list[dict]:
    """Bruksperioder som garmin-graf skjermtid lagrer dem (sekunder siden 2001, UTC)."""
    def s2001(t: dt.datetime) -> float:
        return round((t - EPOCH_2001).total_seconds(), 1)

    rows = []
    starts = {s["calendarDate"]: dt.datetime.fromtimestamp(s["sleepStartTimestampGMT"] / 1000, UTC) for s in sleep}
    for day in range(20, 26):
        d = dt.date(2026, 4, day)
        for dev, app, h, minutes in (("iphone", "com.apple.mobilesafari", 8, 40), ("iphone", "com.example.chat", 12, 25),
                                     ("mac", "com.apple.Safari", 9, 90), ("mac", "com.microsoft.VSCode", 13, 120)):
            t = local(d, h, 5)
            rows.append({"s": s2001(t), "e": s2001(t + dt.timedelta(minutes=minutes)), "app": app, "dev": dev})
        # Kart i bilen telles ikke på iPhonen (CarPlay).
        t = local(d, 16, 0)
        rows.append({"s": s2001(t), "e": s2001(t + dt.timedelta(minutes=35)), "app": "com.apple.Maps", "dev": "iphone"})
        # Kveldsbruk: iPhone 21:00–22:00 og Mac 21:45–22:15 (overlapp telles én gang),
        # med siste bruk 20 min før innsovning neste natt.
        asleep = starts[(d + dt.timedelta(days=1)).isoformat()]
        t = local(d, 21, 0)
        rows.append({"s": s2001(t), "e": s2001(t + dt.timedelta(minutes=60)), "app": "com.example.chat", "dev": "iphone"})
        t = local(d, 21, 45)
        rows.append({"s": s2001(t), "e": s2001(t + dt.timedelta(minutes=30)), "app": "com.apple.Safari", "dev": "mac"})
        last = asleep - dt.timedelta(minutes=20)
        rows.append({"s": s2001(last - dt.timedelta(minutes=10)), "e": s2001(last), "app": "com.apple.mobilesafari", "dev": "iphone"})
    return sorted(rows, key=lambda r: (r["s"], r["dev"]))


# Biome-strømmen App.InFocus som macOS lagrer den (local/ og remote/<id>/), laget fra
# periodene over pluss feller: hjemskjerm og låseskjerm (ignoreres, men viser at enheten
# er en iPhone), en annen Mac (ignoreres), en periode over 3 timer, en slutt uten start,
# to starter før én slutt, samme post i to filer, tidspunkt utenfor gyldig område og en
# fil som ikke er SEGB.
IPHONE_ID = "1A2B3C4D-0000-4000-8000-000000000001"
OTHER_MAC_ID = "1A2B3C4D-0000-4000-8000-000000000002"


def segb_record(start: int, ts: float, app: str) -> bytes:
    name = app.encode()
    return b"\x10\x01\x18" + bytes([start]) + b"!" + struct.pack("<d", ts) + b"2" + bytes([len(name)]) + name


def segb(records: list[tuple[int, float, str]]) -> bytes:
    out = bytearray(b"SEGB" + b"\x00" * 28)
    for start, ts, app in records:
        out += b"\xff\xff\xff\xff" + segb_record(start, ts, app) + b"\xfe" * 6
    return bytes(out)


def biome(periods: list[dict]) -> dict[str, bytes]:
    """Filer i strømmen: {relativ sti: innhold}."""
    by_dev: dict[str, list[tuple[int, float, str]]] = {"iphone": [], "mac": []}
    for p in periods:
        by_dev[p["dev"]] += [(1, p["s"], p["app"]), (0, p["e"], p["app"])]
    first = min(p["s"] for p in periods)
    phone, mac = by_dev["iphone"], by_dev["mac"]
    phone += [(1, first - 600, "com.apple.springboard"), (0, first - 590, "com.apple.springboard"),
              (1, first - 500, "com.apple.SleepLockScreen"), (0, first - 400, "com.apple.SleepLockScreen"),
              (0, first - 300, "com.example.bare-slutt"),
              (1, first - 7200, "com.example.dobbel"), (1, first - 7000, "com.example.dobbel"), (0, first - 6400, "com.example.dobbel"),
              (1, 1e9, "com.example.feil-tid"), (0, 1e9 + 60, "com.example.feil-tid")]
    mac += [(1, first - 20000, "com.example.glemt"), (0, first - 20000 + 4 * 3600, "com.example.glemt"),
            (1, first - 900, "com.apple.loginwindow"), (0, first - 800, "com.apple.loginwindow")]
    half = len(phone) // 2
    return {
        "local/798000000000001": segb(sorted(mac)),
        f"remote/{IPHONE_ID}/798000000000002": segb(sorted(phone)[:half + 1]),
        f"remote/{IPHONE_ID}/798000000000003": segb(sorted(phone)[half:]),  # én post i begge filene
        f"remote/{IPHONE_ID}/798000000000004": b"ikke SEGB" + segb_record(1, first, "com.example.x"),
        f"remote/{IPHONE_ID}/tombstone": segb([(1, first, "com.example.y"), (0, first + 60, "com.example.y")]),
        f"remote/{OTHER_MAC_ID}/798000000000005": segb([(1, first + 30, "com.apple.Safari"), (0, first + 90, "com.apple.Safari")]),
    }


EVENTS_CSV = """# Fiktive hendelser for testene. Linjer som starter med # er kommentarer.
start,slutt,kategori,beskrivelse
2026-01-15,,jobb,Prosjektstart
2026-03-05,2026-03-12,Sykdom,Influensa
2026-04-10,2026-04-14,ferie,"Påske, på fjellet"
"""


def write_biome(periods: list[dict]) -> None:
    for rel, blob in biome(periods).items():
        (BIOME / rel).parent.mkdir(parents=True, exist_ok=True)
        (BIOME / rel).write_bytes(blob)
    # Kontroll: Python-versjonen skal lese ut nøyaktig periodene igjen.
    import tempfile
    from garmin_graf.skjermtid import collect_from
    with tempfile.TemporaryDirectory() as tmp:
        store = Path(tmp) / "perioder.json"
        collect_from(BIOME, store)
        got = json.loads(store.read_text(encoding="utf-8"))
    # Forventet: periodene, pluss «dobbel» (to starter før én slutt gir perioden fra siste start).
    first = min(p["s"] for p in periods)
    expected = sorted(periods + [{"s": first - 7000, "e": first - 6400, "app": "com.example.dobbel", "dev": "iphone"}],
                      key=lambda p: p["s"])
    assert got == expected, "Biome-testdataene gir ikke de forventede periodene"
    write_json(HERE.parent / "expected" / "skjermtid.json", expected)


def main() -> None:
    for d in (RAW, GARMIN, BIOME):
        if d.exists():
            shutil.rmtree(d)
    data = health()
    span = f"{START.isoformat()}_{(START + dt.timedelta(days=DAYS - 1)).isoformat()}"
    write_json(RAW / "hrv" / f"{span}.json", {"hrvSummaries": data["hrv"], "userProfilePk": 1})
    write_json(RAW / "sleep" / f"{span}.json", data["sleep"])
    write_json(RAW / "stress" / f"{span}.json", data["stress"])
    write_json(RAW / "body_battery" / f"{span}.json", data["body_battery"])
    write_json(RAW / "summaries" / f"{span}.json", {"data": data["summaries"]})
    acts, fits, keep = activities_and_fit()
    write_json(RAW / "activities" / f"{span}.json", acts)
    (RAW / "fit").mkdir(parents=True)
    (GARMIN / "fit").mkdir(parents=True)
    for aid, blob in sorted(fits.items()):
        (GARMIN / "fit" / f"{aid}.fit").write_bytes(blob)
        if aid in keep:
            (RAW / "fit" / f"{aid}.fit").write_bytes(blob)
    (RAW / "fit" / "800003.skip").touch()
    periods = screen_time(data["sleep"])
    write_json(RAW / "skjermtid" / "perioder.json", periods)
    write_biome(periods)
    (HERE / "events.csv").write_text(EVENTS_CSV, encoding="utf-8")
    print(f"Skrev testdata til {RAW.relative_to(HERE.parent.parent)} og {GARMIN.relative_to(HERE.parent.parent)}")


if __name__ == "__main__":
    main()
