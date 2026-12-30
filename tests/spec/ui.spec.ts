// UI-tester (ende til ende): appen med testdataene hentet fra det falske Garmin-API-et og
// tests/fixtures/events.csv importert, i en ekte nettleser.
//
// Testene bruker bare det brukeren ser og gjør (tekst, knapper, mus), ikke intern kode,
// slik at de fungerer som spesifikasjon for en ny implementasjon av grensesnittet.
import { expect, type Locator, type Page, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { openWithData } from "../support/app-side.ts";
import { FakeGarmin } from "../support/garmin-fake.ts";
import { EXPECTED, FAKE_GARMIN_PORT } from "../support/impl.ts";

let garmin: FakeGarmin;
test.beforeAll(async () => {
  garmin = new FakeGarmin();
  await garmin.start(FAKE_GARMIN_PORT);
});
test.afterAll(async () => { await garmin.stop(); });

const daily: Record<string, number | string>[] = JSON.parse(fs.readFileSync(path.join(EXPECTED, "daily.json"), "utf-8"));

const TITLES = [
  "Hendelser", "Helsescore", "HRV (natt)", "Søvnscore", "Søvntid", "Dyp søvn", "REM-søvn", "Oppvåkninger (klokka)",
  "Oksygen (SpO2) natt", "Oksygen (SpO2) laveste", "Pust natt", "Leggetid (avvik fra normal)", "Hvilepuls", "Stress",
  "Body Battery maks", "Skjermtid iPhone", "Skjermtid Mac", "Skjerm etter kl. 21:30", "Skjermfri før søvn",
  "Alkohol før natta", "Registrerte oppvåkninger", "Hodepine (høyeste nivå per dag)", "Trøtthet (høyeste nivå per dag)",
  "Treningsbelastning",
];
const MONTHS = ["jan.", "feb.", "mars", "apr.", "mai", "juni", "juli", "aug.", "sep.", "okt.", "nov.", "des."];

/** «15. feb. 2026» → «2026-02-15». */
function isoFromNb(text: string): string {
  const m = text.trim().match(/^(\d{1,2})\. (\S+) (\d{4})$/);
  if (!m) throw new Error(`Ukjent datoformat: ${text}`);
  return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

const chart = (page: Page, title: string): Locator =>
  page.locator(".chart").filter({ has: page.locator(".chart-title", { hasText: new RegExp(`^${title.replace(/[()]/g, "\\$&")}`) }) }).first();

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await openWithData(page);
  return errors;
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test("siden laster uten feil og viser perioden i dataene", async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator("#subtitle")).toContainText("1. jan. 2026 – 30. apr. 2026 · oppdatert");
  await expect(page.locator("#demo-badge")).toBeHidden();
  expect(errors).toEqual([]);
});

test("alle grafene vises, i fast rekkefølge, med ⓘ-forklaring", async ({ page }) => {
  await open(page);
  const titles = await page.locator(".chart .chart-title").evaluateAll((els) => els.map((e) => e.childNodes[0].textContent!.trim()));
  expect(titles).toEqual(TITLES);
  for (const title of TITLES) {
    const c = chart(page, title);
    await c.locator(".info-btn").click();
    const pop = c.locator(".info-pop");
    await expect(pop, title).toBeVisible();
    await expect(pop.locator("h3"), title).not.toBeEmpty();
    await pop.locator(".info-close").click();
    await expect(pop).toBeHidden();
  }
});

test("tidsrom-knappene velger utsnitt", async ({ page }) => {
  await open(page);
  await expect(page.locator("#view-range")).toHaveText("1. jan. 2026 – 30. apr. 2026"); // 1 år > dataene
  await page.getByRole("button", { name: "1 mnd" }).click();
  await expect(page.locator("#view-range")).toHaveText("1. apr. 2026 – 30. apr. 2026");
  await page.getByRole("button", { name: "Alt" }).click();
  await expect(page.locator("#view-range")).toHaveText("1. jan. 2026 – 30. apr. 2026");
});

test("musepeker over en dato viser dagens verdier i avlesningen og ved prikken", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "1 mnd" }).click();
  const hrv = chart(page, "HRV (natt)");
  const box = (await hrv.locator(":scope > svg").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height / 2);
  const date = isoFromNb((await page.locator("#readout .day").textContent())!);
  const row = daily.find((d) => d.date === date)!;
  expect(row, date).toBeTruthy();
  const cell = page.locator("#readout .cell", { hasText: /^HRV \(natt\)/ });
  await expect(cell).toContainText(`${row.hrv} ms`);
  await expect(page.locator("#readout .cell", { hasText: /^Hvilepuls/ })).toContainText(`${row.rhr} bpm`);
  await expect(hrv.locator("text.hover-label")).toHaveText(new RegExp(`^${row.hrv} ms`));
});

test("avlesningen får periodens farge og forklarer vurderingen", async ({ page }) => {
  await open(page);
  const box = (await chart(page, "HRV (natt)").locator(":scope > svg").boundingBox())!;
  const readout = page.locator("#readout");
  // Flytt musa bortover grafen til avlesningen viser datoen (datoene kommer i stigende rekkefølge).
  let f = 0.02;
  const hover = async (iso: string) => {
    for (; f < 1; f += 0.005) {
      await page.mouse.move(box.x + box.width * f, box.y + box.height / 2);
      if (isoFromNb((await readout.locator(".day").textContent())!) >= iso) return;
    }
    throw new Error(`fant ikke ${iso}`);
  };
  await hover("2026-03-08"); // sykdommen (dårlig periode 4.–14. mars)
  await expect(readout).toHaveClass(/\bbad\b/);
  await expect(readout).toHaveCSS("background-image", /gradient/);
  const verdict = readout.locator(".head .verdict");
  await expect(verdict).toContainText("▼ Verre");
  await expect(verdict).toContainText(/σ under normalen \(siste 180 dager\)|varseltegn/);
  await hover("2026-03-25"); // mellom periodene
  await expect(readout).not.toHaveClass(/\b(bad|good)\b/);
  await expect(verdict).toContainText("Gjennomsnittlig");
  await hover("2026-04-12"); // påsken (god periode 7.–17. april)
  await expect(readout).toHaveClass(/\bgood\b/);
  await expect(verdict).toContainText("▲ Bedre");
  await expect(verdict).toContainText("over normalen");
  await page.mouse.move(0, 0);
  await expect(readout).not.toHaveClass(/\b(bad|good)\b/);
  await expect(verdict).toHaveCount(0);
});

test("hendelsesetikettene overlapper ikke", async ({ page }) => {
  await open(page);
  for (const range of ["1 mnd", "3 mnd", "Alt"]) {
    await page.getByRole("button", { name: range }).click();
    const boxes = await chart(page, "Hendelser").locator(":scope > svg text").evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, t: e.textContent }; }));
    expect(boxes.length, range).toBeGreaterThan(0);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        expect(overlaps(boxes[i], boxes[j]), `${range}: «${boxes[i].t}» og «${boxes[j].t}»`).toBe(false);
      }
    }
  }
});

test("sykdommen blir en dårlig periode med varseltegn, påsken en god periode", async ({ page }) => {
  await open(page);
  await expect(page.locator("#period-count")).toHaveText("· 1 dårlige, 1 gode i visningen");
  const bad = page.locator("#periods .period.bad");
  await expect(bad).toContainText("4. mars 2026 – 14. mars 2026");
  await expect(bad).toContainText("utløst av lav score og varseltegn");
  for (const sign of ["HRV under baseline", "Hvilepuls ≥ 5 over normalen", "Søvnscore under 60", "3+ oppvåkninger", "Pust ≥ 2 over normalen"]) {
    await expect(bad).toContainText(sign);
  }
  await expect(bad).toContainText("Influensa");
  await expect(page.locator("#periods .period.good")).toContainText("7. apr. 2026 – 17. apr. 2026");

  await page.locator("#show-good").uncheck();
  await expect(page.locator("#period-count")).toHaveText("· 1 dårlige i visningen");
  await page.locator("#use-signs").uncheck();
  await expect(bad).not.toContainText("⚠");
});

test("klikk på en periode zoomer inn, Esc går tilbake", async ({ page }) => {
  await open(page);
  await page.locator("#periods .period.bad").click();
  await expect(page.locator("#zoom-back")).toBeVisible();
  await expect(page.locator("#view-range")).not.toHaveText("1. jan. 2026 – 30. apr. 2026");
  await page.keyboard.press("Escape");
  await expect(page.locator("#view-range")).toHaveText("1. jan. 2026 – 30. apr. 2026");
});

test("dra i en graf zoomer inn på utsnittet", async ({ page }) => {
  await open(page);
  const box = (await chart(page, "Søvnscore").locator(":scope > svg").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("#zoom-back")).toBeVisible();
  const [a, b] = (await page.locator("#view-range").textContent())!.split(" – ").map(isoFromNb);
  expect(a > "2026-01-01" && b < "2026-04-30").toBe(true);
});

test("korrelasjon mellom to grafer", async ({ page }) => {
  await open(page);
  await page.locator("#corr-btn").click();
  await expect(page.locator("#pick-hint")).toBeVisible();
  await chart(page, "HRV (natt)").click({ position: { x: 300, y: 40 } });
  await chart(page, "Hvilepuls").click({ position: { x: 300, y: 40 } });
  await expect(page.locator("#corr")).toBeVisible();
  await expect(page.locator("#corr-title")).toHaveText("HRV (natt) mot hvilepuls");
  await expect(page.locator("#corr-stats .big")).toHaveText(/^r = −0,\d\d$/); // lav HRV når hvilepulsen er høy
  await page.locator("#corr-reset").click();
  await expect(page.locator("#corr")).toBeHidden();
  await expect(page.locator("#charts")).toBeVisible();
});

test("innstillinger huskes etter ny innlasting", async ({ page }) => {
  await open(page);
  await page.locator("#smooth").fill("14");
  await expect(page.locator("#smooth-out")).toHaveText("14 d");
  await page.reload();
  await expect(page.locator("#smooth-out")).toHaveText("14 d");
  await expect(page.locator(".smooth-label").first()).toHaveText("14-dagers glidende snitt");
});

test("hendelser fra events.csv og klokkeappene vises i tabellen og på grafen", async ({ page }) => {
  await open(page);
  const rows = page.locator("#events-table tbody tr");
  await expect(rows).toHaveCount(8);
  await expect(rows.filter({ hasText: "Ny sykkel" })).toContainText("klokke");
  await expect(rows.filter({ hasText: "Styrke 10 min: Roing, Knebøy" })).toContainText("klokke");
  await expect(rows.filter({ hasText: "Hytta (3 dager)" })).toContainText("klokke");
  await expect(rows.filter({ hasText: "Bryllup, Ålesund (2 dager)" })).toContainText("klokke");
  await expect(rows.filter({ hasText: "Påske, på fjellet" })).toContainText("10. apr. 2026 – 14. apr. 2026");
  // Klokkehendelser kan ikke redigeres.
  await expect(rows.filter({ hasText: "Hytta (3 dager)" }).locator("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Alt" }).click();
  await expect(chart(page, "Hendelser").locator(":scope > svg text", { hasText: "Influensa" })).toHaveCount(1);
});

test("datoer i hendelsesskjemaet: det som mangler er i dag, og slutten arver fra starten", async ({ page }) => {
  await open(page);
  await page.clock.setFixedTime(new Date("2026-04-15T12:00:00+02:00"));
  const form = page.locator("#event-form");
  const add = async (start: string, end: string, label: string) => {
    await form.locator('[name="start"]').fill(start);
    await form.locator('[name="end"]').fill(end);
    await form.locator('[name="label"]').fill(label);
    await form.locator("#event-submit").click();
  };
  const row = (label: string) => page.locator("#events-table tbody tr", { hasText: label });
  await add("", "", "Tom dato");
  await expect(row("Tom dato")).toContainText("15. apr. 2026");
  await add("22.", "", "Bare dag");
  await expect(row("Bare dag")).toContainText("22. apr. 2026");
  await add("2.3", "5.", "Dag og måned");
  await expect(row("Dag og måned")).toContainText("2. mars 2026 – 5. mars 2026");
  await add("1.2.25", "", "Kort år");
  await expect(row("Kort år")).toContainText("1. feb. 2025");

  await add("31.02", "", "Ugyldig");
  await expect(page.locator("#event-status")).toContainText("Forstår ikke datoen «31.02»");
  await expect(row("Ugyldig")).toHaveCount(0);

  // Redigering viser datoen slik den skrives.
  await row("Dag og måned").getByRole("button", { name: "Rediger" }).click();
  await expect(form.locator('[name="start"]')).toHaveValue("02.03.2026");
  await expect(form.locator('[name="end"]')).toHaveValue("05.03.2026");
});

test("legge til, redigere og slette en hendelse, og angre", async ({ page }) => {
  await open(page);
  const form = page.locator("#event-form");
  await form.locator('[name="start"]').fill("2026-04-02");
  await form.locator('[name="category"]').selectOption("liv");
  await form.locator('[name="label"]').fill("Testhendelse");
  await form.locator("#event-submit").click();
  const row = () => page.locator("#events-table tbody tr", { hasText: "Testhendelse" });
  await expect(row()).toContainText("2. apr. 2026");
  await expect(row()).toContainText("Liv");

  await page.reload(); // lagret, ikke bare i minnet
  await expect(row()).toHaveCount(1);

  await row().getByRole("button", { name: "Rediger" }).click();
  await form.locator('[name="label"]').fill("Testhendelse endret");
  await form.locator("#event-submit").click();
  await expect(row()).toContainText("Testhendelse endret");

  await row().getByRole("button", { name: "Slett" }).click();
  await expect(page.locator("#event-status")).toContainText("Slettet «Testhendelse endret»");
  await expect(row()).toHaveCount(0);
  await page.locator("#event-status").getByRole("button", { name: "Angre" }).click();
  await expect(row()).toHaveCount(1);
});
