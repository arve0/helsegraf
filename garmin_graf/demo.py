"""Lager syntetiske rådata i samme form som Garmin-API-et, for å prøve appen uten nøkkel.

Dataene har innplantede perioder (sykdom, jobbstress, ferie, treningsblokk) slik
at periodeanalysen har noe å finne. Alt skrives til data/demo-raw/.
"""

from __future__ import annotations

import json
import math
import random
import shutil
from datetime import date, timedelta

from . import ROOT

DEMO_DIR = ROOT / "data" / "demo-raw"


def _effects(day: date, start: date) -> tuple[float, float, str | None]:
    """Returnerer (helseeffekt -1..1, treningsfaktor, hendelse) for en dag."""
    n = (day - start).days
    plans = [
        (60, 75, -0.6, 1.0, "jobb"),     # prosjektinnspurt
        (140, 148, -1.0, 0.0, "sykdom"),  # forkjølelse
        (200, 221, 0.7, 0.6, "liv"),      # sommerferie
        (300, 342, -0.2, 1.8, "trening"), # maratonblokk
        (343, 346, -0.6, 0.0, "trening"), # maraton + restitusjon
        (420, 470, -0.5, 0.8, "liv"),     # flytting / småbarn
        (560, 580, 0.6, 1.0, "liv"),      # ferie
    ]
    for a, b, eff, train, cat in plans:
        if a <= n <= b:
            return eff, train, cat
    return 0.0, 1.0, None


def generate(days: int = 730, seed: int = 42) -> None:
    rnd = random.Random(seed)
    if DEMO_DIR.exists():
        shutil.rmtree(DEMO_DIR)
    for k in ("hrv", "sleep", "stress", "body_battery", "summaries", "activities"):
        (DEMO_DIR / k).mkdir(parents=True)

    today = date.today()
    start = today - timedelta(days=days - 1)
    hrv, sleep, stress, bb, summ, acts = [], [], [], [], [], []
    state = 0.0
    hrv_hist: list[float] = []
    aid = 10_000_000_000
    for i in range(days):
        d = start + timedelta(days=i)
        eff, train, _ = _effects(d, start)
        state = 0.8 * state + 0.2 * eff + rnd.gauss(0, 0.08)  # treg respons
        season = 0.15 * math.sin(2 * math.pi * i / 365)
        h = 52 + 9 * state + 3 * season + rnd.gauss(0, 4)
        hrv_hist.append(h)
        week = hrv_hist[-7:]
        iso = d.isoformat()
        hrv.append({
            "calendarDate": iso,
            "weeklyAvg": round(sum(week) / len(week)),
            "lastNightAvg": round(h),
            "baseline": {"balancedLow": 46, "balancedUpper": 60},
            "status": "BALANCED" if 46 <= sum(week) / len(week) <= 60 else ("LOW" if h < 46 else "UNBALANCED"),
        })
        wkend = d.weekday() >= 5
        score = max(20, min(98, 76 + 14 * state + (4 if wkend else 0) + rnd.gauss(0, 7)))
        secs = max(4, 7.3 + 0.6 * state + (0.6 if wkend else 0) + rnd.gauss(0, 0.6)) * 3600
        sleep.append({
            "calendarDate": iso,
            "sleepTimeSeconds": round(secs),
            "deepSleepSeconds": round(secs * (0.17 + 0.03 * state)),
            "remSleepSeconds": round(secs * 0.22),
            "awakeSleepSeconds": round(rnd.uniform(600, 2400) - 600 * state),
            "sleepScores": {"overall": {"value": round(score)}},
        })
        st = max(8, min(80, 30 - 12 * state + rnd.gauss(0, 5)))
        stress.append({"calendarDate": iso, "values": {"overallStressLevel": round(st)}})
        hi = max(20, min(100, 78 + 18 * state + rnd.gauss(0, 7)))
        bb.append({"date": iso, "charged": round(hi - 15), "drained": round(hi - 10),
                   "bodyBatteryHighestValue": round(hi), "bodyBatteryLowestValue": round(max(5, hi - 60))})
        summ.append({"calendarDate": iso, "restingHeartRate": round(46 - 4 * state + rnd.gauss(0, 1.2)),
                     "totalSteps": round(max(1500, rnd.gauss(9000, 3000)))})
        # Trening: ca. 4–5 økter i uka, mer i treningsblokker.
        if train > 0 and rnd.random() < min(0.95, 0.6 * train):
            kind = rnd.choice(["running", "running", "running", "cycling", "strength_training"])
            mins = rnd.uniform(30, 70) * (1.3 if train > 1.5 and wkend else 1)
            acts.append({
                "activityId": aid + i,
                "activityName": {"running": "Løping", "cycling": "Sykling", "strength_training": "Styrke"}[kind],
                "startTimeLocal": f"{iso} 17:30:00",
                "activityType": {"typeKey": kind},
                "duration": mins * 60,
                "distance": mins * (180 if kind == "running" else 450 if kind == "cycling" else 0),
                "activityTrainingLoad": mins * rnd.uniform(1.2, 2.4) * (1.2 if train > 1.5 else 1),
                "aerobicTrainingEffect": round(rnd.uniform(2, 4.2), 1),
            })

    for k, rows in (("hrv", {"hrvSummaries": hrv}), ("sleep", sleep), ("stress", stress),
                    ("body_battery", bb), ("summaries", {"data": summ}), ("activities", acts)):
        (DEMO_DIR / k / "all.json").write_text(json.dumps(rows), encoding="utf-8")

    def ev(a: int, b: int, cat: str, text: str) -> str:
        return f"{start + timedelta(days=a)},{start + timedelta(days=b)},{cat},{text}"

    (DEMO_DIR / "demo-events.csv").write_text("\n".join([
        "start,slutt,kategori,beskrivelse",
        ev(60, 75, "jobb", "Prosjektinnspurt (demo)"),
        ev(140, 147, "sykdom", "Forkjølelse (demo)"),
        ev(200, 221, "liv", "Sommerferie (demo)"),
        ev(300, 342, "trening", "Maratonblokk (demo)"),
        ev(343, 343, "trening", "Maraton (demo)"),
        ev(420, 470, "liv", "Flytting (demo)"),
        ev(560, 580, "reise", "Ferietur (demo)"),
    ]) + "\n", encoding="utf-8")
