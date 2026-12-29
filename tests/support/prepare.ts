// Kjøres én gang før testene (som første del av webServer-kommandoen i playwright.config.ts,
// siden Playwright starter webserveren før globalSetup): bygger testdataene og lager en
// testside i tmp/test/<impl>/.
//
//   tmp/test/<impl>/site/        kopi av site/ med data bygget fra tests/fixtures/raw
//   tmp/test/<impl>/events.csv   kopi av tests/fixtures/events.csv (UI-testene redigerer den)

import fs from "node:fs";
import path from "node:path";
import { build, FIXTURES, IMPL, ROOT, TMP } from "./impl.ts";

export function prepare(): void {
  fs.rmSync(TMP, { recursive: true, force: true });
  const site = path.join(TMP, "site");
  if (IMPL === "python") {
    const data = path.join(ROOT, "site", "data");
    fs.cpSync(path.join(ROOT, "site"), site, { recursive: true, filter: (src) => src !== data && !src.startsWith(data + path.sep) });
  }
  fs.mkdirSync(path.join(site, "data"), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, "events.csv"), path.join(TMP, "events.csv"));
  build({ raw: path.join(FIXTURES, "raw"), out: path.join(site, "data"), events: path.join(TMP, "events.csv") });
}

if (process.argv[1] && import.meta.filename === process.argv[1]) prepare();
