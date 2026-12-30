// Kjøres én gang før testene (som første del av webServer-kommandoen i playwright.config.ts,
// siden Playwright starter webserveren før globalSetup): bygger testdataene og lager en
// testside i tmp/test/.
//
//   tmp/test/site/data/   data bygget fra tests/fixtures/raw og tests/fixtures/events.csv
//                         (Vite serverer dem på /data/)

import fs from "node:fs";
import path from "node:path";
import { build, FIXTURES, TMP } from "./impl.ts";

export function prepare(): void {
  fs.rmSync(TMP, { recursive: true, force: true });
  const site = path.join(TMP, "site");
  fs.mkdirSync(path.join(site, "data"), { recursive: true });
  build({ raw: path.join(FIXTURES, "raw"), out: path.join(site, "data"), events: path.join(FIXTURES, "events.csv") });
}

if (process.argv[1] && import.meta.filename === process.argv[1]) prepare();
