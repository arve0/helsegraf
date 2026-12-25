"""garmin-graf: hent, normaliser og vis helsemetrikker fra Garmin Connect."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
SITE_DATA_DIR = ROOT / "site" / "data"
EVENTS_CSV = ROOT / "events.csv"
