"""Lokal webserver for site/ med et lite API for å redigere events.csv.

  GET  /api/events   -> {"events": [...]}            (hendelsene i events.csv)
  PUT  /api/events   <- {"events": [...]}            (erstatter hele lista)

Serveren lytter bare på 127.0.0.1, og skriveforespørsler må komme fra samme
opphav (Origin-header), slik at andre nettsider ikke kan endre fila.
På GitHub Pages finnes ikke API-et, og siden faller tilbake til localStorage.
"""

from __future__ import annotations

import http.server
import json
import re
from datetime import date
from typing import Any

from . import SITE_DIR
from .build import CATEGORIES, build_events, write_events_csv, write_events_json

MAX_BODY = 1_000_000
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _valid_date(s: Any) -> bool:
    if not isinstance(s, str) or not DATE_RE.match(s):
        return False
    try:
        date.fromisoformat(s)
    except ValueError:
        return False
    return True


def clean_events(payload: Any) -> list[dict[str, str]]:
    if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
        raise ValueError("Forventet {\"events\": [...]}")
    out = []
    for i, e in enumerate(payload["events"]):
        if not isinstance(e, dict):
            raise ValueError(f"Hendelse {i + 1} er ikke et objekt")
        start, end = e.get("start"), e.get("end") or e.get("start")
        label = str(e.get("label") or "").strip().replace("\n", " ")
        category = str(e.get("category") or "annet").strip().lower()
        if not _valid_date(start) or not _valid_date(end):
            raise ValueError(f"Hendelse {i + 1}: ugyldig dato")
        if end < start:
            start, end = end, start
        if not label:
            raise ValueError(f"Hendelse {i + 1}: beskrivelse mangler")
        out.append({"start": start, "end": end, "category": category if category in CATEGORIES else "annet",
                    "label": label[:200]})
    return out


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(SITE_DIR), **kwargs)

    def log_request(self, code: Any = "-", size: Any = "-") -> None:
        # Logg bare feil, ikke hver vellykkede forespørsel.
        if str(code).isdigit() and int(code) >= 400:
            super().log_request(code, size)

    def end_headers(self) -> None:
        # Unngå at nettleseren cacher data mens man redigerer lokalt.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, status: int, data: Any) -> None:
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/api/events":
            self._json(200, {"events": build_events()})
            return
        super().do_GET()

    def do_PUT(self) -> None:
        if self.path.split("?")[0] != "/api/events":
            self._json(404, {"error": "Ukjent adresse"})
            return
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if origin not in (f"http://{host}",):
            self._json(403, {"error": "Feil opphav"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            self._json(400, {"error": "Ugyldig størrelse"})
            return
        try:
            events = clean_events(json.loads(self.rfile.read(length)))
        except (ValueError, json.JSONDecodeError) as exc:
            self._json(400, {"error": str(exc)})
            return
        write_events_csv(events)
        self._json(200, {"events": write_events_json()})


def serve(port: int) -> None:
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler) as httpd:
        print(f"Åpne http://localhost:{port}  (hendelser lagres i events.csv · Ctrl+C for å stoppe)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
