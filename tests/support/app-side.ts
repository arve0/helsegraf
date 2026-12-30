// Åpne appen i testene: siden kjører i Chromium mot Vite-serveren på APP_PORT, som sender
// kallene til Garmin videre til det falske API-et (tests/support/garmin-fake.ts).
import { expect, type Page } from "@playwright/test";
import path from "node:path";
import { API_KEY } from "./garmin-fake.ts";
import { FIXTURES } from "./impl.ts";

/** «I dag» = siste dag i testdataene, og ingen pause mellom kallene. */
export async function openApp(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-04-30T12:00:00+02:00"));
  await page.addInitScript(() => localStorage.setItem("gg:pauseMs", "0"));
  await page.goto("/");
}

export async function login(page: Page, key = API_KEY): Promise<void> {
  await page.getByLabel("Personlig API-nøkkel").fill(key);
  await page.getByRole("button", { name: "Logg inn og hent data" }).click();
}

/**
 * Innlogget, med testdataene hentet fra det falske API-et, og tests/fixtures/events.csv og
 * skjermtiden (perioder.json) importert som i appen.
 */
export async function openWithData(page: Page): Promise<void> {
  await openApp(page);
  await login(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 30_000 });
  await page.locator("#import-csv").setInputFiles(path.join(FIXTURES, "events.csv"));
  await expect(page.locator("#events-table tbody tr", { hasText: "Påske, på fjellet" })).toHaveCount(1);
  await page.locator("#import-screen").setInputFiles(path.join(FIXTURES, "raw", "skjermtid", "perioder.json"));
  await expect(page.locator(".chart-title", { hasText: "Skjermtid iPhone" })).toHaveCount(1);
  await expect(page.locator(".chart").first()).toBeVisible();
}
