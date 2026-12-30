// Testoppsett. Se tests/README.md for hvordan testene henger sammen.
//
//   mise run test        Rust-testene, typesjekk og alle Playwright-testene
import { defineConfig } from "@playwright/test";
import { APP_PORT, PORT, serveCommands } from "./tests/support/impl.ts";

export default defineConfig({
  testDir: "tests/spec",
  // Testene deler testsiden og serverne, så de kjøres etter hverandre.
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    timezoneId: "Europe/Oslo",
    locale: "nb-NO",
    viewport: { width: 1300, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "data", testMatch: /(data|fetch|skjermtid)\.spec\.ts/ },
    { name: "ui", testMatch: /ui\.spec\.ts/ },
    // Appmodus: innlogging, henting og lagring i appen.
    { name: "app", testMatch: /app\.spec\.ts$/, use: { baseURL: `http://127.0.0.1:${APP_PORT}` } },
  ],
  webServer: serveCommands().map((s) => ({
    command: s.command,
    env: s.env,
    url: `http://127.0.0.1:${s.port}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
