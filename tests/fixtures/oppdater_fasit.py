"""Lag ny fasit i tests/expected/ ved å bygge testdataene med Python-versjonen.

    mise run test:oppdater-fasit

Fasiten er spesifikasjonen andre implementasjoner (TypeScript/Tauri) testes mot.
Se alltid over endringene med `git diff tests/expected` før du sjekker dem inn.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "tmp" / "test" / "fasit"
EXPECTED = ROOT / "tests" / "expected"

env = {**os.environ, "GARMIN_GRAF_RAW": str(ROOT / "tests/fixtures/raw"), "GARMIN_GRAF_OUT": str(OUT),
       "GARMIN_GRAF_EVENTS": str(ROOT / "tests/fixtures/events.csv")}
subprocess.run([sys.executable, "-m", "garmin_graf.cli", "build"], env=env, check=True, cwd=ROOT)
EXPECTED.mkdir(parents=True, exist_ok=True)
for name in ("daily.json", "activities.json", "events.json"):
    data = json.loads((OUT / name).read_text(encoding="utf-8"))
    (EXPECTED / name).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Skrev tests/expected/{name}")
