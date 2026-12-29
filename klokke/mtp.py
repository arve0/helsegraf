"""Kopier filer til og fra klokka over USB (MTP) uten å åpne OpenMTP.

Bruker MTP-biblioteket (kalam.dylib) som følger med OpenMTP, installert via mise.
Står OpenMTP og blar i klokka samtidig, kan den holde den opptatt.

  python klokke/mtp.py ls [STI]              list filer, f.eks. ls GARMIN/APPS
  python klokke/mtp.py hent STI... MAPPE     last ned filer eller mapper
  python klokke/mtp.py send FIL... STI       last opp filer til mappe på klokka
  python klokke/mtp.py slett STI...          slett filer på klokka
"""
import ctypes
import json
import os
import subprocess
import sys

CB = ctypes.CFUNCTYPE(None, ctypes.c_char_p)


def _lib():
    app = subprocess.run(["mise", "where", "github:ganeshrvel/openmtp"],
                         capture_output=True, text=True, check=True).stdout.strip()
    arch = "arm64" if os.uname().machine == "arm64" else "x64"
    return ctypes.CDLL(f"{app}/OpenMTP.app/Contents/Resources/bin/{arch}/kalam.dylib")


class Klokke:
    def __init__(self):
        self.lib = _lib()
        self.storage = None

    def _kall(self, navn, inn=None):
        svar = []
        cb = CB(lambda s: svar.append(json.loads(s.decode())))
        noop = CB(lambda s: None)
        fn = getattr(self.lib, navn)
        if navn in ("UploadFiles", "DownloadFiles"):
            fn(json.dumps(inn).encode(), noop, noop, cb)
        elif inn is not None:
            fn(json.dumps(inn).encode(), cb)
        else:
            fn(cb)
        if not svar:
            sys.exit(f"Fikk ikke svar fra {navn}")
        r = svar[-1]
        if r.get("error"):
            if r.get("errorType") == "ErrorMtpDetectFailed":
                sys.exit("Fant ingen klokke. Koble til med USB-kabel og vent til den viser tilkoblet. "
                         "Står OpenMTP og blar i klokka, kan den holde den opptatt.")
            if r.get("errorType") == "ErrorDeviceSetup":
                apen = subprocess.run(["pgrep", "-qf", "OpenMTP.app/Contents/MacOS/OpenMTP"]).returncode == 0
                sys.exit("Klokka er koblet til, men et annet program holder den"
                         + (" – trolig OpenMTP. Lukk OpenMTP (Cmd-Q) og prøv igjen." if apen else
                            ". Lukk programmer som bruker klokka, eller koble den fra og til igjen."))
            sys.exit(f"{navn}: {r.get('errorType')} {r.get('error')}")
        return r.get("data")

    def __enter__(self):
        info = self._kall("Initialize")
        lagre = self._kall("FetchStorages")
        self.storage = lagre[0]["Sid"]
        navn = (info or {}).get("mtpDeviceInfo", {}).get("Model") or "klokka"
        print(f"Koblet til {navn}", file=sys.stderr)
        return self

    def __exit__(self, *_):
        self._kall("Dispose")

    def ls(self, sti="/"):
        return self._kall("Walk", {"storageId": self.storage, "fullPath": _abs(sti), "recursive": False,
                                   "skipDisallowedFiles": False, "skipHiddenFiles": False}) or []

    def hent(self, kilder, mappe):
        os.makedirs(mappe, exist_ok=True)
        self._kall("DownloadFiles", {"storageId": self.storage, "sources": [_abs(k) for k in kilder],
                                     "destination": os.path.abspath(mappe), "preprocessFiles": False})

    def send(self, filer, sti):
        self._kall("UploadFiles", {"storageId": self.storage, "sources": [os.path.abspath(f) for f in filer],
                                   "destination": _abs(sti), "preprocessFiles": False})

    def slett(self, stier):
        self._kall("DeleteFile", {"storageId": self.storage, "Files": [_abs(s) for s in stier]})


def _abs(sti):
    return "/" + sti.strip("/")


def main(argv):
    if not argv or argv[0] not in ("ls", "hent", "send", "slett"):
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]
    with Klokke() as k:
        if cmd == "ls":
            for f in sorted(k.ls(args[0] if args else "/"), key=lambda f: f["name"]):
                print(f"{'d' if f['isFolder'] else '-'} {f['size']:>10}  {f['dateAdded'][:16]}  {f['name']}")
        elif cmd == "hent" and len(args) >= 2:
            k.hent(args[:-1], args[-1])
            print(f"Lastet ned til {args[-1]}")
        elif cmd == "send" and len(args) >= 2:
            k.send(args[:-1], args[-1])
            print(f"Lastet opp til {args[-1]}")
        elif cmd == "slett" and args:
            k.slett(args)
            print("Slettet")
        else:
            sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
