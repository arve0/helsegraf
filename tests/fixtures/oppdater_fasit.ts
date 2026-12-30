// Lag ny fasit i tests/expected/ ved å bygge testdataene med app/cli/build.ts.
//
//   mise run test:oppdater-fasit
//
// Fasiten er et øyeblikksbilde av hva byggingen gir for testdataene. Testene i
// tests/spec/data.spec.ts sammenligner med den. Se alltid over endringene med
// `git diff tests/expected` før du sjekker dem inn: hver endring skal være tilsiktet.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "tmp", "test", "fasit");
const EXPECTED = path.join(ROOT, "tests", "expected");

const r = spawnSync("node", ["app/cli/build.ts", "--raw", "tests/fixtures/raw", "--out", OUT, "--events", "tests/fixtures/events.csv"],
  { cwd: ROOT, stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);
fs.mkdirSync(EXPECTED, { recursive: true });
for (const name of ["daily.json", "activities.json", "events.json"]) {
  const data = JSON.parse(fs.readFileSync(path.join(OUT, name), "utf-8"));
  fs.writeFileSync(path.join(EXPECTED, name), JSON.stringify(data, null, 1) + "\n");
  console.log(`Skrev tests/expected/${name}`);
}
