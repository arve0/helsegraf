// Hentetester: kjør fetch mot et falskt Garmin-API (tests/support/garmin-fake.ts) som
// serverer testdataene, og sjekk både hva klienten spør om og at resultatet etter build
// blir det samme som fasiten.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { API_KEY, FakeGarmin } from "../support/garmin-fake.ts";
import { build, EXPECTED, FIXTURES, fetch, TMP } from "../support/impl.ts";

const DIR = path.join(TMP, "fetch");
const RAW = path.join(DIR, "raw");
const HOME = path.join(DIR, "home");
const read = (dir: string, name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf-8"));

// Endepunktene og største antall dager per kall (litt under Garmins grenser).
const ENDPOINTS: [string, string, number][] = [
  ["hrv", "/hrv-service/hrv/daily/", 28],
  ["sleep", "/sleep-service/sleep/dailySleepSummariesByDate", 28],
  ["stress", "/usersummary-service/stats/stress/daily/", 28],
  ["body_battery", "/wellness-service/wellness/bodyBattery/reports/daily", 28],
  ["summaries", "/usersummary-service/v2/dailysummaries", 180],
  ["activities", "/activitylist-service/activities/search/activities", 90],
];

const dayNo = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;

test.describe.configure({ mode: "serial" });

let garmin: FakeGarmin;

test.beforeAll(async () => {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  garmin = new FakeGarmin();
  await garmin.start();
});

test.afterAll(async () => {
  await garmin.stop();
});

test("full henting dekker alle dager uten overlapp og gir samme resultat som fasiten", async () => {
  const r = await fetch({ raw: RAW, baseUrl: garmin.baseUrl, apiKey: API_KEY, days: 120, home: HOME });
  expect(r.status, r.stderr).toBe(0);

  // Nøkkelen byttes mot et token én gang, og tokenet brukes på alle kall.
  const token = garmin.requests.filter((q) => q.path.includes("personal-api-key/token"));
  expect(token).toHaveLength(1);
  expect(token[0]).toMatchObject({ method: "POST", auth: `ApiKey ${API_KEY}` });
  for (const q of garmin.requests.filter((q) => q.method === "GET")) expect(q.auth).toBe(`Bearer ${garmin.token}`);

  // Hvert endepunkt: sammenhengende datoområder som dekker 2026-01-01 – 2026-04-30.
  for (const [kind, prefix, maxDays] of ENDPOINTS) {
    const days = new Set<number>();
    for (const [a, b] of garmin.ranges(prefix)) {
      expect(dayNo(b) - dayNo(a) + 1, `${kind} ${a}–${b}`).toBeLessThanOrEqual(maxDays);
      for (let d = dayNo(a); d <= dayNo(b); d++) days.add(d);
    }
    for (let d = dayNo("2026-01-01"); d <= dayNo("2026-04-30"); d++) expect(days.has(d), `${kind} mangler dag ${d}`).toBe(true);
  }

  // FIT-filer lastes bare ned for økttyper klokkeappene kan lage (ikke løpeturer).
  const downloads = garmin.requests.filter((q) => q.path.startsWith("/download-service/")).map((q) => Number(q.path.split("/").pop()));
  expect(downloads.sort()).toEqual([800001, 800002, 800003, 900001, 900002, 900003, 900004, 900005, 900006, 900007, 900008, 900009, 900010]);

  // Rådata + lokal skjermtid → build → samme JSON som fasiten.
  fs.cpSync(path.join(FIXTURES, "raw", "skjermtid"), path.join(RAW, "skjermtid"), { recursive: true });
  const out = path.join(DIR, "out");
  build({ raw: RAW, out, events: path.join(FIXTURES, "events.csv") });
  for (const name of ["daily.json", "activities.json", "events.json"]) expect(read(out, name), name).toEqual(read(EXPECTED, name));
});

test("ny henting tar bare siste dager på nytt og laster ikke ned FIT-filer igjen", async () => {
  garmin.requests = [];
  const r = await fetch({ raw: RAW, baseUrl: garmin.baseUrl, apiKey: API_KEY, days: 120, home: HOME, refreshDays: 7 });
  expect(r.status, r.stderr).toBe(0);
  for (const [kind, prefix] of ENDPOINTS) {
    for (const [, b] of garmin.ranges(prefix)) expect(b >= "2026-04-23", `${kind} hentet ${b} på nytt`).toBe(true);
  }
  expect(garmin.requests.filter((q) => q.path.startsWith("/download-service/"))).toHaveLength(0);
  // Tokenet er lagret og gjenbrukes.
  expect(garmin.requests.filter((q) => q.path.includes("personal-api-key/token"))).toHaveLength(0);
});

test("ugyldig nøkkel gir en forståelig feilmelding og exit-kode ≠ 0", async () => {
  const home = path.join(DIR, "home-feil");
  fs.mkdirSync(home, { recursive: true });
  const r = await fetch({ raw: path.join(DIR, "raw-feil"), baseUrl: garmin.baseUrl, apiKey: "feil-nokkel", days: 30, home });
  expect(r.status).not.toBe(0);
  expect(r.stderr + r.stdout).toContain("Nøkkelen er ugyldig eller utløpt");
});
