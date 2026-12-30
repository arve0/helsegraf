// Testoppsett. Se tests/README.md for hvordan testene henger sammen.
//
//   mise run test        Rust-testene, typesjekk og alle Playwright-testene
import { defineConfig } from "@playwright/test";
import { APP_PORT, serveCommands } from "./tests/support/impl.ts";

export default defineConfig({
  testDir: "tests/spec",
  // Testene deler serverne (og porten til det falske Garmin-API-et), så de kjøres etter hverandre.
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    timezoneId: "Europe/Oslo",
    locale: "nb-NO",
    viewport: { width: 1300, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "data", testMatch: /(data|fetch|skjermtid)\.spec\.ts/ },
    // Grafene, periodene og hendelsene, med testdataene hentet inn i appen.
    { name: "ui", testMatch: /ui\.spec\.ts/ },
    // Innlogging, henting, lagring, klokkeapper og skjermtid.
    { name: "app", testMatch: /app\.spec\.ts$/ },
  ],
  webServer: serveCommands().map((s) => ({
    command: s.command,
    env: s.env,
    url: `http://127.0.0.1:${s.port}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
