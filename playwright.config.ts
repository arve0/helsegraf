// Testoppsett. Se tests/README.md for hvordan testene henger sammen.
//
//   mise run test                 alle tester mot Python-versjonen
//   GG_IMPL=ts mise run test      samme tester mot den nye TypeScript/Tauri-versjonen
import { defineConfig } from "@playwright/test";
import { PORT, serveCommand } from "./tests/support/impl.ts";

const serve = serveCommand();

export default defineConfig({
  testDir: "tests/spec",
  // UI- og API-testene redigerer samme events.csv, så testene kjøres etter hverandre.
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
    { name: "data", testMatch: /(data|fetch)\.spec\.ts/ },
    { name: "api", testMatch: /api\.spec\.ts/ },
    { name: "ui", testMatch: /ui\.spec\.ts/ },
  ],
  webServer: {
    command: serve.command,
    env: serve.env,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
