"""Henter rådata fra Garmin Personal API og lagrer dem urørt i data/raw/.

Hver endepunkttype lagres i biter (chunks) med fast lengde, f.eks.
data/raw/sleep/2025-01-01_2025-01-31.json. Biter som ligger helt eldre enn
`refresh_days` hentes ikke på nytt, så etterfølgende kjøringer er raske.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Iterator
from datetime import date, timedelta
from typing import Any

from garmin_personal_api import (
    GarminPersonalApiClient,
    HttpError,
    PersonalApiAuthenticator,
    resolve_api_key,
)

from . import PAUSE_SECONDS, RAW_DIR, today as current_day
from .fit import fetch_fit

log = logging.getLogger(__name__)

# Maks antall dager per kall er satt litt under Garmins dokumenterte grenser.
Fetcher = Callable[[GarminPersonalApiClient, date, date], Any]
ENDPOINTS: dict[str, tuple[int, Fetcher]] = {
    "hrv": (28, lambda c, s, e: c.get_daily_hrv_summaries(s, e)),
    "sleep": (28, lambda c, s, e: c.get_daily_sleep_summaries(s, e)),
    "stress": (28, lambda c, s, e: c.get_daily_stress(s, e)),
    "body_battery": (28, lambda c, s, e: c.get_daily_body_battery(s, e)),
    "summaries": (180, lambda c, s, e: c.get_daily_summaries(s, e)),
    "activities": (90, lambda c, s, e: _all_activities(c, s, e)),
}


def _all_activities(client: GarminPersonalApiClient, start: date, end: date) -> list[Any]:
    out: list[Any] = []
    offset, limit = 0, 100
    while True:
        page = client.search_activities(start=offset, limit=limit, start_date=start, end_date=end)
        if not isinstance(page, list) or not page:
            break
        out.extend(page)
        if len(page) < limit:
            break
        offset += limit
        time.sleep(PAUSE_SECONDS)
    return out


def _chunks(start: date, end: date, size: int) -> Iterator[tuple[date, date]]:
    cur = start
    while cur <= end:
        chunk_end = min(cur + timedelta(days=size - 1), end)
        yield cur, chunk_end
        cur = chunk_end + timedelta(days=1)


def _call_with_retry(fn: Callable[[], Any], attempts: int = 4) -> Any:
    for attempt in range(attempts):
        try:
            return fn()
        except HttpError as exc:
            status = getattr(exc, "status_code", None)
            if status in (429, 500, 502, 503, 504) and attempt < attempts - 1:
                wait = 15 * (attempt + 1)
                log.warning("HTTP %s – venter %ss og prøver igjen", status, wait)
                time.sleep(wait)
                continue
            raise
    return None


def fetch(days: int, refresh_days: int = 7, only: list[str] | None = None) -> None:
    today = current_day()
    start = today - timedelta(days=days - 1)
    refresh_from = today - timedelta(days=refresh_days)

    api_key = resolve_api_key()
    with PersonalApiAuthenticator() as auth:
        token = auth.obtain_token(api_key)

    with GarminPersonalApiClient(token.access_token) as client:
        for name, (size, fetcher) in ENDPOINTS.items():
            if only and name not in only:
                continue
            folder = RAW_DIR / name
            folder.mkdir(parents=True, exist_ok=True)
            # Biter justeres mot en fast startdato slik at filnavnene er stabile mellom kjøringer.
            anchor = date(2015, 1, 1)
            aligned = anchor + timedelta(days=((start - anchor).days // size) * size)
            fetched = skipped = failed = 0
            for s, e in _chunks(aligned, today, size):
                if e < start:
                    continue
                path = folder / f"{s.isoformat()}_{e.isoformat()}.json"
                if path.exists() and e < refresh_from:
                    skipped += 1
                    continue
                # Fjern eventuelle tidligere, kortere filer for samme bit (siste bit vokser daglig).
                for old in folder.glob(f"{s.isoformat()}_*.json"):
                    if old != path:
                        old.unlink()
                try:
                    data = _call_with_retry(lambda: fetcher(client, s, e))
                except HttpError as exc:
                    failed += 1
                    log.error("%s %s–%s feilet: %s", name, s, e, exc)
                    continue
                path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                fetched += 1
                time.sleep(PAUSE_SECONDS)
            log.info("%-13s hentet %d, uendret %d, feilet %d", name, fetched, skipped, failed)

        # Økter fra klokkeappen: last ned original FIT-fil og les øvelsene derfra.
        if not only or "fit" in only:
            from . import build

            build._activities_cache = None
            build._raw_dir = RAW_DIR
            fetch_fit(client, build.build_activities(), RAW_DIR, PAUSE_SECONDS)
