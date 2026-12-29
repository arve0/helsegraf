"""Kommandolinje: garmin-graf {fetch,build,demo,serve,update}."""

from __future__ import annotations

import argparse
import logging
import sys



def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="garmin-graf", description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_fetch = sub.add_parser("fetch", help="hent rådata fra Garmin Personal API")
    p_fetch.add_argument("--days", type=int, default=730, help="antall dager bakover (standard 730)")
    p_fetch.add_argument("--refresh-days", type=int, default=7, help="hent alltid de siste N dagene på nytt")
    p_fetch.add_argument("--only", nargs="*", help="bare disse endepunktene, f.eks. hrv sleep (fit = økter fra klokkeappen)")

    sub.add_parser("build", help="bygg site/data/*.json fra rådata")

    p_demo = sub.add_parser("demo", help="lag syntetiske data og bygg siden med dem")
    p_demo.add_argument("--days", type=int, default=730)

    p_update = sub.add_parser("update", help="fetch + build")
    p_update.add_argument("--days", type=int, default=730)

    sub.add_parser("skjermtid", help="samle skjermtid fra iPhone og denne Macen (Biome) og bygg på nytt")

    p_serve = sub.add_parser("serve", help="start lokal webserver for site/")
    p_serve.add_argument("--port", type=int, default=8000)

    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    if args.cmd in ("fetch", "update"):
        from garmin_personal_api import GarminPersonalApiError

        from .fetch import fetch
        try:
            fetch(days=args.days, refresh_days=getattr(args, "refresh_days", 7), only=getattr(args, "only", None))
        except GarminPersonalApiError as exc:
            status = getattr(exc, "status_code", None)
            hint = " Nøkkelen er ugyldig eller utløpt – lag en ny i Garmin Connect." if status in (401, 403) else ""
            print(f"Feil ved henting fra Garmin: {exc}.{hint}", file=sys.stderr)
            return 1
    if args.cmd in ("skjermtid", "update") and sys.platform == "darwin":
        from . import RAW_DIR
        from .skjermtid import collect
        collect(RAW_DIR)
    if args.cmd in ("build", "update", "skjermtid"):
        from .build import build
        build()
    if args.cmd == "demo":
        from .build import build
        from .demo import DEMO_DIR, generate
        generate(days=args.days)
        build(raw_dir=DEMO_DIR, demo=True)
    if args.cmd == "serve":
        from .server import serve
        serve(args.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
