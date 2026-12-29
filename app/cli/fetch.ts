// Hent rådata fra Garmin Personal API til en mappe på disk.
//
//   node app/cli/fetch.ts [--raw data/raw] [--days 730] [--refresh-days 7] [--only hrv,sleep,fit]
//
// API-nøkkel: GARMIN_PERSONAL_API_KEY eller fila ~/.config/garmin/connect-personal-api-key
// (samme som Python-versjonen). Tokenet lagres i ~/.config/garmin/connect-personal-api-bearer-token.json.
// Andre miljøvariabler: GARMIN_PERSONAL_API_BASE_URL, GARMIN_GRAF_RAW, GARMIN_GRAF_TODAY, GARMIN_GRAF_PAUSE.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Garmin, GarminError, type TokenCache } from "../src/core/garmin.ts";
import { sync } from "../src/core/sync.ts";
import { args, FileStore } from "./files.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const a = args(process.argv.slice(2));
const home = process.env.HOME || os.homedir();
const config = path.join(home, ".config", "garmin");

function apiKey(): string {
  if (process.env.GARMIN_PERSONAL_API_KEY != null) return process.env.GARMIN_PERSONAL_API_KEY.trim();
  const file = path.join(config, "connect-personal-api-key");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf-8").trim();
  throw new GarminError(`Fant ingen API-nøkkel. Sett GARMIN_PERSONAL_API_KEY eller lag ${file}.`);
}

/** Samme tokenbuffer som Python-biblioteket (fila er bare lesbar for deg). */
const tokenFile = path.join(config, "connect-personal-api-bearer-token.json");
const tokenCache: TokenCache = {
  read: async () => (fs.existsSync(tokenFile) ? JSON.parse(fs.readFileSync(tokenFile, "utf-8")) : null),
  write: async (t) => {
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(tokenFile, JSON.stringify(t), { mode: 0o600 });
  },
};

const localToday = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

try {
  const garmin = new Garmin({
    apiKey: apiKey(),
    baseUrl: process.env.GARMIN_PERSONAL_API_BASE_URL,
    tokenCache,
    log: console.log,
  });
  const result = await sync({
    store: new FileStore(path.resolve(a.raw ?? process.env.GARMIN_GRAF_RAW ?? path.join(ROOT, "data", "raw"))),
    garmin,
    today: process.env.GARMIN_GRAF_TODAY || localToday(),
    days: Number(a.days ?? 730),
    refreshDays: Number(a["refresh-days"] ?? 7),
    pauseMs: Number(process.env.GARMIN_GRAF_PAUSE ?? 0.5) * 1000,
    only: a.only?.split(","),
    log: console.log,
  });
  // Enkeltbiter som feiler (f.eks. midlertidig feil hos Garmin) hentes neste gang; som i
  // Python-versjonen stopper ikke det byggingen.
  if (result.failed) console.warn(`Advarsel: ${result.failed} kall feilet og prøves igjen neste gang.`);
} catch (err) {
  console.error(`Feil ved henting fra Garmin: ${(err as Error).message}`);
  process.exitCode = 1;
}
