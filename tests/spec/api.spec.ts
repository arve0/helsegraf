// API-tester for den lokale serveren (`garmin-graf serve`), som lar nettsiden redigere
// events.csv. GET/PUT /api/events. Tauri-versjonen har ikke en HTTP-server; der dekkes
// redigering av UI-testene i stedet, så disse testene gjelder bare Python-versjonen.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { FIXTURES, IMPL, TMP } from "../support/impl.ts";

const CSV = path.join(TMP, "events.csv");

test.skip(IMPL !== "python", "HTTP-API-et finnes bare i Python-versjonen");

test.afterEach(() => {
  fs.copyFileSync(path.join(FIXTURES, "events.csv"), CSV);
});

test("GET /api/events gir hendelsene i events.csv", async ({ request }) => {
  const r = await request.get("/api/events");
  expect(r.ok()).toBe(true);
  expect((await r.json()).events).toEqual([
    { start: "2026-01-15", end: "2026-01-15", category: "jobb", label: "Prosjektstart" },
    { start: "2026-03-05", end: "2026-03-12", category: "sykdom", label: "Influensa" },
    { start: "2026-04-10", end: "2026-04-14", category: "ferie", label: "Påske, på fjellet" },
  ]);
});

test("PUT /api/events erstatter lista, skriver events.csv sortert og beholder kommentarene", async ({ request, baseURL }) => {
  const events = [
    { start: "2026-04-02", end: "", category: "Liv", label: "Flyttet\nkontor" },
    { start: "2026-01-20", end: "2026-01-18", category: "ukjent", label: "Byttet om datoer" },
  ];
  const r = await request.put("/api/events", { data: { events }, headers: { Origin: baseURL! } });
  expect(r.status()).toBe(200);
  // Svaret er events.json-innholdet: hendelsene fra fila (klokkehendelser kommer i tillegg).
  expect((await r.json()).events).toEqual([
    { start: "2026-01-18", end: "2026-01-20", category: "annet", label: "Byttet om datoer" },
    { start: "2026-04-02", end: "2026-04-02", category: "liv", label: "Flyttet kontor" },
  ]);
  expect(fs.readFileSync(CSV, "utf-8")).toBe(
    "# Fiktive hendelser for testene. Linjer som starter med # er kommentarer.\n" +
    "start,slutt,kategori,beskrivelse\n" +
    "2026-01-18,2026-01-20,annet,Byttet om datoer\n" +
    "2026-04-02,,liv,Flyttet kontor\n",
  );
});

test("PUT fra et annet opphav avvises", async ({ request }) => {
  const r = await request.put("/api/events", { data: { events: [] }, headers: { Origin: "https://example.com" } });
  expect(r.status()).toBe(403);
  expect(fs.readFileSync(CSV, "utf-8")).toBe(fs.readFileSync(path.join(FIXTURES, "events.csv"), "utf-8"));
});

test("ugyldige hendelser avvises med forklaring", async ({ request, baseURL }) => {
  const headers = { Origin: baseURL! };
  const bad = [
    [{ events: [{ start: "2026-13-01", label: "x" }] }, "ugyldig dato"],
    [{ events: [{ start: "2026-01-01", label: "  " }] }, "beskrivelse mangler"],
    [{ hendelser: [] }, "Forventet"],
  ] as const;
  for (const [data, msg] of bad) {
    const r = await request.put("/api/events", { data, headers });
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toContain(msg);
  }
});
