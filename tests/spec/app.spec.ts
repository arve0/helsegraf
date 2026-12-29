// Appmodus (ende til ende): innlogging med API-nøkkel, henting fra (det falske) Garmin-API-et
// via Vite-proxyen, bygging i nettleseren, lagring i IndexedDB og hendelser med CSV.
//
// Bare for den nye versjonen (GG_IMPL=ts, prosjektet «app» i playwright.config.ts). Tauri-
// vinduet kjører samme side; der går kallene via HTTP-pluginen i stedet for proxyen.
import { expect, type Page, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { API_KEY, FakeGarmin } from "../support/garmin-fake.ts";
import { FAKE_GARMIN_PORT, FIXTURES, TMP } from "../support/impl.ts";

test.describe.configure({ mode: "serial" });

let garmin: FakeGarmin;

test.beforeAll(async () => {
  garmin = new FakeGarmin();
  await garmin.start(FAKE_GARMIN_PORT);
});
test.afterAll(async () => { await garmin.stop(); });

/** «I dag» = siste dag i testdataene, og ingen pause mellom kallene. */
async function openApp(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-04-30T12:00:00+02:00"));
  await page.addInitScript(() => localStorage.setItem("gg:pauseMs", "0"));
  await page.goto("/");
}

async function login(page: Page, key = API_KEY): Promise<void> {
  await page.getByLabel("Personlig API-nøkkel").fill(key);
  await page.getByRole("button", { name: "Logg inn og hent data" }).click();
}

test("første gang vises innlogging, og feil nøkkel gir en forståelig melding", async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeVisible();
  await expect(page.locator("#charts")).toContainText("Logg inn med den personlige API-nøkkelen");
  await login(page, "feil-nokkel");
  await expect(page.getByRole("alert")).toContainText("Nøkkelen er ugyldig eller utløpt");
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeVisible();
});

test("innlogging henter alt fra Garmin og viser grafene, perioder og klokkehendelser", async ({ page }) => {
  garmin.requests = [];
  await openApp(page);
  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeHidden();
  await expect(page.locator("#periods .period.bad")).toContainText("4. mars 2026 – 14. mars 2026");
  const rows = page.locator("#events-table tbody tr");
  await expect(rows.filter({ hasText: "Styrke 10 min: Roing, Knebøy" })).toContainText("klokke");
  await expect(rows.filter({ hasText: "Hytta (3 dager)" })).toContainText("klokke");

  // Kallene gikk via proxyen uten nettsidens Origin, med token etter innlogging.
  expect(garmin.requests.length).toBeGreaterThan(20);
  expect(garmin.requests.every((r) => r.origin === undefined)).toBe(true);
  const downloads = garmin.requests.filter((r) => r.path.startsWith("/download-service/"));
  expect(downloads).toHaveLength(11);
});

test("dataene og innloggingen huskes; ny oppdatering henter bare siste uke", async ({ page }) => {
  // Samme nettleserprofil som forrige test trengs for IndexedDB, så logg inn og hent først.
  await openApp(page);
  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });

  await page.reload();
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026");
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeHidden();

  garmin.requests = [];
  await page.getByRole("button", { name: "Oppdater fra Garmin" }).click();
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });
  await expect.poll(() => garmin.requests.length).toBeGreaterThan(0);
  await page.waitForLoadState("load");
  expect(garmin.requests.filter((r) => r.path.startsWith("/download-service/"))).toHaveLength(0);
  expect(garmin.requests.filter((r) => r.path.includes("personal-api-key/token"))).toHaveLength(0);
  for (const r of garmin.requests.filter((q) => q.query.endDate)) expect(r.query.endDate >= "2026-04-23").toBe(true);

  await page.getByRole("button", { name: "Logg ut" }).click();
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeVisible();
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026"); // dataene er der fortsatt
  await page.reload();
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeVisible();
});

test("hendelser: importer events.csv, rediger i appen, og eksporter", async ({ page }) => {
  await openApp(page);
  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });

  await page.locator("#import-csv").setInputFiles(path.join(FIXTURES, "events.csv"));
  const rows = page.locator("#events-table tbody tr");
  await expect(rows.filter({ hasText: "Påske, på fjellet" })).toContainText("appen");
  await expect(rows).toHaveCount(6);

  // Importerer du samme fil igjen, blir det ikke dobbelt.
  await page.locator("#import-csv").setInputFiles(path.join(FIXTURES, "events.csv"));
  await expect(rows.filter({ hasText: "Påske, på fjellet" })).toHaveCount(1);

  const form = page.locator("#event-form");
  await form.locator('[name="start"]').fill("2026-04-02");
  await form.locator('[name="label"]').fill("Ny i appen");
  await form.locator("#event-submit").click();
  await expect(rows.filter({ hasText: "Ny i appen" })).toHaveCount(1);
  await page.reload();
  await expect(rows.filter({ hasText: "Ny i appen" })).toHaveCount(1);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Eksporter CSV" }).click()]);
  expect(download.suggestedFilename()).toBe("events.csv");
  const file = path.join(TMP, "eksport.csv");
  await download.saveAs(file);
  const csv = fs.readFileSync(file, "utf-8");
  expect(csv).toContain("# Fiktive hendelser for testene.");
  expect(csv).toContain('2026-04-10,2026-04-14,ferie,"Påske, på fjellet"');
  expect(csv).toContain("2026-04-02,,trening,Ny i appen");
  // Klokkehendelsene kommer fra Garmin og eksporteres ikke.
  expect(csv).not.toContain("Hytta");
});

test("skjermtid kan importeres fra perioder.json", async ({ page }) => {
  await openApp(page);
  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });
  await expect(page.locator(".chart-title", { hasText: "Skjermtid iPhone" })).toHaveCount(0);
  await page.locator("#import-screen").setInputFiles(path.join(FIXTURES, "raw", "skjermtid", "perioder.json"));
  await expect(page.locator(".chart-title", { hasText: "Skjermtid iPhone" })).toHaveCount(1);
  await expect(page.locator(".chart-title", { hasText: "Skjerm etter kl. 21:30" })).toHaveCount(1);
});

test("demodata kan prøves uten nøkkel, og forsvinner når du logger inn", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Prøv med demodata" }).click();
  await expect(page.locator("#demo-badge")).toBeVisible();
  await expect(page.locator("#subtitle")).toContainText("2024 – 30. apr. 2026");
  await expect(page.locator("#periods .period.bad").first()).toBeVisible();
  await expect(page.locator("#events-table tbody tr", { hasText: "Forkjølelse (demo)" })).toContainText("demo");

  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });
  await expect(page.locator("#demo-badge")).toBeHidden();
});
