// Appmodus (ende til ende): innlogging med API-nøkkel, henting fra (det falske) Garmin-API-et
// via Vite-proxyen, bygging i nettleseren, lagring i IndexedDB og hendelser med CSV.
//
// Prosjektet «app» i playwright.config.ts. Tauri-vinduet kjører samme side; der går kallene via HTTP-pluginen i stedet for proxyen.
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
  // Lenken til Garmins nøkkelside åpnes i ny fane; vinduet som fanger nøkkelen finnes bare i Tauri.
  await expect(page.getByRole("link", { name: "connect.garmin.com/app/settings/personalApiToken" }))
    .toHaveAttribute("href", "https://connect.garmin.com/app/settings/personalApiToken");
  await expect(page.locator("#key-auto")).toBeHidden();
  // Klokkeappene kan bare installeres fra Tauri-appen (nettleseren har ikke USB).
  await expect(page.locator("#watch-panel")).toBeHidden();
  // Nettleseren har sin egen knapp for å laste siden på nytt.
  await expect(page.locator("#reload-btn")).toBeHidden();
  await login(page, "feil-nokkel");
  await expect(page.getByRole("alert")).toContainText("Nøkkelen er ugyldig eller utløpt");
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeVisible();
});

test("innlogging henter alt fra Garmin og viser grafene, perioder og klokkehendelser", async ({ page }) => {
  garmin.requests = [];
  await openApp(page);
  await login(page);
  // Under hentingen sier den tomme flaten at data hentes, ikke at du må logge inn.
  await expect(page.locator("#charts")).toContainText("Henter data fra Garmin");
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
  expect(downloads).toHaveLength(12);
});

test("en avbrutt første henting fortsetter når appen åpnes igjen", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-04-30T12:00:00+02:00"));
  // Litt pause mellom kallene, så hentingen rekker å bli avbrutt.
  await page.addInitScript(() => localStorage.setItem("gg:pauseMs", "20"));
  await page.goto("/");
  await login(page);
  await expect(page.locator("#sync-status")).toContainText("Henter fra Garmin");
  await page.reload(); // som å lukke appen midt i hentingen
  await expect(page.locator("#sync-status")).toContainText("Henter fra Garmin");
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026", { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Koble til Garmin" })).toBeHidden();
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
  // Appen laster siden på nytt når hentingen er ferdig; vent på det før neste klikk.
  const reloaded = page.waitForEvent("load", { timeout: 30_000 });
  await page.getByRole("button", { name: "Oppdater fra Garmin" }).click();
  await reloaded;
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026");
  expect(garmin.requests.length).toBeGreaterThan(0);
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
  await expect(rows).toHaveCount(7);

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
  expect(csv).not.toContain("Bryllup");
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

test("klokkeappene installeres fra Tauri-appen når klokka kobles til", async ({ page }) => {
  // Later som siden kjører i Tauri. Rust-kommandoene (watch.rs) svarer som en klokke som
  // kobles til underveis; selve USB-overføringen testes mot en virtuell klokke i app/klokke.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: unknown[] = [];
    w.__calls = calls;
    w.__klokke = null;
    const apps = [{ id: "treningslogg", name: "Treningslogg", size: 1 }, { id: "dagbok", name: "Dagbok", size: 1 }];
    const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
      api_key_get: () => null,
      "plugin:event|listen": () => 1,
      screen_time_status: () => ({ supported: false, access: false, auto: false, total: 0, last: null }),
      watch_status: () => ({ connected: w.__klokke, apps }),
      watch_install: (a) => `${(a.apps as string[]).join(" og ")} er kopiert til ${w.__klokke}.`,
    };
    w.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args: Record<string, unknown>) => {
        calls.push([cmd, args]);
        if (!answers[cmd]) throw `ukjent kommando ${cmd}`;
        return answers[cmd](args);
      },
      transformCallback: () => 0,
    };
  });
  await page.goto("/");
  const panel = page.locator("#watch-panel");
  // Synlig også før innlogging, når det ikke finnes data.
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Ingen Garmin-klokke er koblet til.");
  const all = panel.getByRole("button", { name: "Installer begge" });
  await expect(all).toBeDisabled();

  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__klokke = "Forerunner 955"; });
  await expect(panel).toContainText("Koblet til: Forerunner 955.", { timeout: 5000 });
  await all.click();
  await expect(panel.locator("#watch-result")).toHaveText("treningslogg og dagbok er kopiert til Forerunner 955.");
  await panel.getByRole("button", { name: "Installer Dagbok" }).click();
  await expect(panel.locator("#watch-result")).toHaveText("dagbok er kopiert til Forerunner 955.");
  // Avinstallering skjer på klokka; panelet forklarer hvordan i stedet for å ha en knapp som ikke virker.
  await expect(panel.getByRole("button", { name: /Fjern/ })).toHaveCount(0);
  await expect(panel).toContainText("Vil du fjerne en app senere, gjør du det på klokka");
  const installs = await page.evaluate(() =>
    ((window as unknown as Record<string, unknown[][]>).__calls).filter((c) => c[0] === "watch_install").map((c) => c[1]));
  expect(installs).toEqual([{ apps: ["treningslogg", "dagbok"] }, { apps: ["dagbok"] }]);

  // Appvinduet mangler nettleserens oppfrisk-knapp, så appen har sin egen.
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__lastet = true; });
  await page.getByRole("button", { name: "↻ Oppfrisk" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__lastet ?? false)).toBe(false);
  await expect(page.getByRole("button", { name: "↻ Oppfrisk" })).toBeVisible();
});

test("i Tauri hentes nøkkelen fra Garmin-vinduet og fylles inn", async ({ page }) => {
  // Etterligner Tauri: «garmin_key_open» åpner Garmin-vinduet, og Rust sender hendelsen
  // «garmin-key» når nøkkelen er fanget (garmin_key.rs).
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: string[] = [];
    const callbacks: Record<number, (e: unknown) => void> = {};
    let next = 1;
    w.__calls = calls;
    w.__emit = (event: string, payload: unknown) => {
      for (const cb of Object.values(callbacks)) cb({ event, payload, id: 1 });
    };
    w.__TAURI_INTERNALS__ = {
      transformCallback: (cb: (e: unknown) => void) => { const id = next++; callbacks[id] = cb; return id; },
      invoke: async (cmd: string) => {
        calls.push(cmd);
        if (cmd === "api_key_get") return null;
        if (cmd === "screen_time_status") return { supported: false, access: false, auto: false, total: 0, last: null };
        if (cmd === "watch_status") return { connected: null, apps: [] };
        if (cmd === "garmin_key_open" || cmd === "plugin:event|listen") return 1;
        throw `ikke tilgjengelig i testen: ${cmd}`;
      },
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Åpne Garmin Connect og hent nøkkelen" }).click();
  await page.getByRole("link", { name: "connect.garmin.com/app/settings/personalApiToken" }).click();
  const calls = () => page.evaluate(() => (window as unknown as Record<string, string[]>).__calls);
  await expect.poll(async () => (await calls()).filter((c) => c === "garmin_key_open").length).toBe(2);

  await page.evaluate(() => (window as unknown as Record<string, (e: string, p: string) => void>).__emit("garmin-key", "fanget-nokkel"));
  await expect(page.getByLabel("Personlig API-nøkkel")).toHaveValue("fanget-nokkel");
  // Innloggingen startet med den fangede nøkkelen (Garmin-kallet går via HTTP-pluginen, som testen ikke har).
  await expect(page.locator("#login-error")).not.toBeEmpty();
  expect(await calls()).toContain("plugin:http|fetch");
});

test("skjermtid i Tauri: knapp for synkronisering og status for siste synk og siste forsøk", async ({ page }) => {
  // Etterligner Rust-delen (screen.rs): først uten Full disktilgang, så med.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const at = new Date("2026-04-30T10:00:00+02:00").getTime();
    w.__access = false;
    w.__status = { supported: true, access: false, auto: true, total: 0, last: null,
      program: "/Applications/Helsegraf.app", via_parent: false,
      attempt: { at, by: "bakgrunnsjobben", error: "Ingen tilgang til App.InFocus. Gi Helsegraf Full disktilgang.", added: 0 } };
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd: string) => {
        const st = w.__status as Record<string, unknown>;
        if (cmd === "api_key_get") return null;
        if (cmd === "plugin:event|listen") return 1;
        if (cmd === "watch_status") return { connected: null, apps: [] };
        if (cmd === "screen_time_status") return st;
        if (cmd === "screen_time_auto") return null;
        if (cmd === "screen_time_periods") return [];
        if (cmd === "screen_time_collect") {
          if (!w.__access) {
            st.attempt = { at: at + 3600_000, by: "appen", error: "Ingen tilgang til App.InFocus. Gi Helsegraf Full disktilgang.", added: 0 };
            // Som ved `mise run app:dev`: tilgangen gis til terminalen som startet appen.
            Object.assign(st, { program: "/Applications/Ghostty.app", via_parent: true });
            throw "Ingen tilgang";
          }
          w.__status = { ...st, access: true, total: 0, last: at + 7200_000, attempt: { at: at + 7200_000, by: "appen", error: null, added: 0 } };
          return { added: 0, total: 0 };
        }
        throw `ikke tilgjengelig i testen: ${cmd}`;
      },
    };
  });
  await page.goto("/");
  // Panelet vises bare når det finnes data; uten innlogging/data er det skjult, så vis det for testen.
  await expect(page.locator("body")).toHaveClass(/no-data/);
  await page.evaluate(() => document.body.classList.remove("no-data"));
  const status = page.locator("#screen-status");
  await expect(status).toContainText("Ikke synkronisert ennå.");
  await expect(status).toContainText("(bakgrunnsjobben) feilet: Ingen tilgang");
  await expect(status).toContainText("/Applications/Helsegraf.app har ikke Full disktilgang");
  await expect(page.getByRole("button", { name: "Åpne Full disktilgang" })).toBeVisible();

  const sync = page.getByRole("button", { name: "Synkroniser skjermtid nå" });
  await sync.click();
  await expect(status).toContainText("(appen) feilet: Ingen tilgang");
  await expect(status).toContainText("Helsegraf er startet fra /Applications/Ghostty.app");
  await expect(status).toContainText("slå på Ghostty (eller legg til /Applications/Ghostty.app med +)");

  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__access = true; });
  await sync.click();
  await expect(status).toContainText("Sist synkronisert");
  await expect(status).not.toContainText("feilet");
  await expect(page.getByRole("button", { name: "Åpne Full disktilgang" })).toBeHidden();
});

test("data lagret under det gamle navnet (garmin-graf) flyttes til helsegraf", async ({ page }) => {
  // En tom side på samme origin, så den gamle databasen kan lages før appen åpner sin.
  await page.route("**/tom-side", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>tom</title>" }));
  await page.goto("/tom-side");
  const event = { start: "2026-04-02", end: "2026-04-02", category: "liv", label: "Fra før omdøpingen" };
  await page.evaluate(async (ev) => {
    await new Promise<void>((ok, fail) => {
      const req = indexedDB.open("garmin-graf", 1);
      req.onupgradeneeded = () => { req.result.createObjectStore("raw"); req.result.createObjectStore("kv"); };
      req.onsuccess = () => {
        const t = req.result.transaction(["kv", "raw"], "readwrite");
        t.objectStore("kv").put([ev], "events");
        t.objectStore("raw").put({ x: 1 }, "hrv/2026-04-01.json");
        t.oncomplete = () => { req.result.close(); ok(); };
        t.onerror = () => fail(t.error);
      };
    });
    localStorage.setItem("garmin-graf:settings", JSON.stringify({ threshold: 1.5 }));
  }, event);

  await page.goto("/");
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort())).toEqual(["helsegraf"]);
  const moved = await page.evaluate(() => new Promise<unknown[]>((ok) => {
    const req = indexedDB.open("helsegraf");
    req.onsuccess = () => {
      const t = req.result.transaction(["kv", "raw"], "readonly");
      const a = t.objectStore("kv").get("events"), b = t.objectStore("raw").get("hrv/2026-04-01.json");
      t.oncomplete = () => ok([a.result, b.result]);
    };
  }));
  expect(moved).toEqual([[event], { x: 1 }]);
  expect(await page.evaluate(() => [localStorage.getItem("garmin-graf:settings"), JSON.parse(localStorage.getItem("helsegraf:settings")!).threshold]))
    .toEqual([null, 1.5]);
});
