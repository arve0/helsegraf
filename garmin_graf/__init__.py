"""garmin-graf: hent, normaliser og vis helsemetrikker fra Garmin Connect.

Stiene kan overstyres med miljøvariabler. Testene bruker dette til å kjøre mot
fiktive data uten å røre de ekte (se tests/README.md):

  GARMIN_GRAF_RAW     rådata (standard data/raw)
  GARMIN_GRAF_SITE    nettsiden som serveres (standard site)
  GARMIN_GRAF_OUT     bygde JSON-filer (standard <site>/data)
  GARMIN_GRAF_EVENTS  hendelsesfila (standard events.csv)
  GARMIN_GRAF_TODAY   «i dag» for henting, ÅÅÅÅ-MM-DD (standard dagens dato)
  GARMIN_GRAF_PAUSE   pause mellom kall til Garmin i sekunder (standard 0,5)
"""

import os
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _path(var: str, default: Path) -> Path:
    value = os.environ.get(var)
    return Path(value).resolve() if value else default


RAW_DIR = _path("GARMIN_GRAF_RAW", ROOT / "data" / "raw")
SITE_DIR = _path("GARMIN_GRAF_SITE", ROOT / "site")
SITE_DATA_DIR = _path("GARMIN_GRAF_OUT", SITE_DIR / "data")
EVENTS_CSV = _path("GARMIN_GRAF_EVENTS", ROOT / "events.csv")
PAUSE_SECONDS = float(os.environ.get("GARMIN_GRAF_PAUSE", "0.5"))


def today() -> date:
    value = os.environ.get("GARMIN_GRAF_TODAY")
    return date.fromisoformat(value) if value else date.today()
