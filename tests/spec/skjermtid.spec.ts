// Innsamling av skjermtid: les en Biome-strøm (macOS sin logg over hvilken app som er i
// forgrunnen) og lagre bruksperiodene i perioder.json.
//
// tests/fixtures/biome/ er en fiktiv strøm med samme struktur som
// ~/Library/Biome/streams/restricted/App.InFocus, med feller (se lag_testdata.py).
// Forventet resultat: tests/expected/skjermtid.json.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { collectScreen, EXPECTED, FIXTURES, TMP } from "../support/impl.ts";

const DIR = path.join(TMP, "skjermtid");
const BIOME = path.join(FIXTURES, "biome");
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf-8"));

test.describe.configure({ mode: "serial" });
test.beforeAll(() => {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
});

test("leser bruksperiodene for iPhone og Mac fra strømmen", () => {
  const store = path.join(DIR, "perioder.json");
  const r = collectScreen(BIOME, store);
  expect(r.status, r.stderr).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({ added: 49, total: 49 });
  const got = read(store);
  expect(got).toEqual(read(path.join(EXPECTED, "skjermtid.json")));

  // Reglene bak fasiten, sagt med ord:
  const apps = new Set(got.map((p: { app: string }) => p.app));
  for (const app of ["com.apple.springboard", "com.apple.SleepLockScreen", "com.apple.loginwindow"]) expect(apps.has(app), `${app} er ikke bruk`).toBe(false);
  expect(apps.has("com.example.glemt"), "perioder over 3 timer er en manglende slutt-post").toBe(false);
  expect(apps.has("com.example.bare-slutt"), "slutt uten start").toBe(false);
  expect(apps.has("com.example.feil-tid"), "tidspunkt utenfor gyldig område").toBe(false);
  expect(apps.has("com.example.x") || apps.has("com.example.y"), "filer som ikke er SEGB eller ikke har tall i navnet").toBe(false);
  expect(got.filter((p: { app: string }) => p.app === "com.apple.Safari").every((p: { dev: string }) => p.dev === "mac"), "en annen Mac telles ikke").toBe(true);
  expect(got.filter((p: { app: string }) => p.app === "com.example.dobbel")).toEqual([
    { s: 798350900, e: 798351500, app: "com.example.dobbel", dev: "iphone" }, // fra siste start
  ]);
  const starts = got.map((p: { s: number }) => p.s);
  expect([...starts].sort((a, b) => a - b)).toEqual(starts);
});

test("ny innsamling legger ikke til de samme periodene igjen", () => {
  const store = path.join(DIR, "perioder.json");
  const before = fs.readFileSync(store, "utf-8");
  const r = collectScreen(BIOME, store);
  expect(r.status, r.stderr).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({ added: 0, total: 49 });
  expect(read(store)).toEqual(JSON.parse(before));
});

test("eldre perioder beholdes (macOS sletter iPhone-dataene etter rundt en uke)", () => {
  const store = path.join(DIR, "historikk.json");
  // Eldre perioder fra Python-versjonen kunne mangle «dev»; de var fra iPhonen.
  fs.writeFileSync(store, JSON.stringify([{ s: 790000000, e: 790000600, app: "com.example.gammel" }]));
  const r = collectScreen(BIOME, store);
  expect(r.status, r.stderr).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({ added: 49, total: 50 });
  expect(read(store)[0]).toEqual({ s: 790000000, e: 790000600, app: "com.example.gammel", dev: "iphone" });
});

test("mangler strømmen (eller tilgangen), feiler innsamlingen uten å røre perioder.json", () => {
  const store = path.join(DIR, "perioder.json");
  const before = fs.readFileSync(store, "utf-8");
  const r = collectScreen(path.join(DIR, "finnes-ikke"), store);
  expect(r.status).not.toBe(0);
  expect(fs.readFileSync(store, "utf-8")).toBe(before);
});
