// Appmodus: innlogging med personlig API-nøkkel, henting fra Garmin til det lokale lageret,
// bygging av dataene her i appen, og hendelser lagret i appen (med import/eksport av CSV).
import { build } from "./core/build.ts";
import { demoData } from "./core/demo.ts";
import { cleanEvents, csvHeader, type Event, parseEventsCsv, toEventsCsv } from "./core/events.ts";
import { Garmin, GarminError, type TokenCache } from "./core/garmin.ts";
import { sync } from "./core/sync.ts";
import { apiKey, http, isTauri } from "./platform.ts";
import { IdbStore, kv } from "./store.ts";
import { start } from "./ui/app.js";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const store = new IdbStore();

/** Antall dager som hentes første gang (deretter bare nye og de siste 7). */
const DAYS = 730;
// Testene setter pausen mellom kall til 0 for å gå raskt.
const pauseMs = () => Number(localStorage.getItem("gg:pauseMs") ?? 500);

const tokenCache: TokenCache = {
  read: async () => (await kv.get("token")) ?? null,
  write: async (t) => { await kv.set("token", t); },
};

const localToday = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function setStatus(text: string, kind = ""): void {
  const el = $("#sync-status");
  el.textContent = text;
  el.className = `small sync-status ${kind}`;
}

async function fetchFromGarmin(key: string): Promise<void> {
  const btn = $<HTMLButtonElement>("#sync-btn");
  btn.disabled = true;
  try {
    const garmin = new Garmin({ apiKey: key, ...(await http()), tokenCache });
    setStatus("Logger inn …");
    const result = await sync({
      store, garmin, today: localToday(), days: DAYS, pauseMs: pauseMs(),
      progress: (done, total) => setStatus(`Henter fra Garmin … ${Math.round((100 * done) / Math.max(total, 1))} %`),
    });
    await kv.set("lastSync", new Date().toISOString());
    setStatus(result.failed ? `Ferdig, men ${result.failed} kall feilet. Prøv igjen senere.` : "Ferdig.", result.failed ? "error" : "");
    location.reload();
  } finally {
    btn.disabled = false;
  }
}

function showLogin(message = ""): void {
  $("#login").hidden = false;
  $("#login-error").textContent = message;
  $("#login-where").textContent = apiKey.where;
  $<HTMLInputElement>("#login-key").focus();
}

async function events(): Promise<Event[]> {
  return (await kv.get<Event[]>("events")) ?? [];
}

async function saveEvents(list: Event[]): Promise<Event[]> {
  const clean = cleanEvents(list);
  await kv.set("events", clean);
  return clean;
}

function download(name: string, text: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function wireEventFiles(): void {
  $("#events-io").hidden = false;
  // Skjermtid samles inn på Mac (skjermtid/kopi.swift + garmin-graf skjermtid) til perioder.json.
  $<HTMLInputElement>("#import-screen").addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data) || !data.every((x) => typeof x?.s === "number" && typeof x?.e === "number" && typeof x?.app === "string")) {
        throw new Error("fila ser ikke ut som perioder.json");
      }
      await store.writeJson("skjermtid", "perioder.json", data);
      location.reload();
    } catch (err) {
      setStatus(`Kunne ikke importere skjermtid: ${(err as Error).message}`, "error");
    }
  });
  $("#export-csv").addEventListener("click", async () => {
    download("events.csv", toEventsCsv(await events(), (await kv.get<string[]>("eventsHeader")) ?? []));
  });
  $<HTMLInputElement>("#import-csv").addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    const imported = parseEventsCsv(text);
    const current = await events();
    const seen = new Set(current.map((e) => `${e.start}|${e.end}|${e.label}`));
    const fresh = imported.filter((e) => !seen.has(`${e.start}|${e.end}|${e.label}`));
    await saveEvents([...current, ...fresh]);
    await kv.set("eventsHeader", csvHeader(text));
    location.reload();
  });
}

export async function startApp(): Promise<void> {
  $("#account").hidden = false;
  const key = await apiKey.get();

  $("#login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const value = $<HTMLInputElement>("#login-key").value.trim();
    const submit = $<HTMLButtonElement>("#login-submit");
    submit.disabled = true;
    $("#login-error").textContent = "";
    try {
      // Sjekk nøkkelen før den lagres.
      await new Garmin({ apiKey: value, ...(await http()), tokenCache }).login();
      await apiKey.set(value);
      await kv.delete("demo");
      $("#login").hidden = true;
      $("#logout-btn").hidden = false;
      $("#sync-btn").hidden = false;
      await fetchFromGarmin(value);
    } catch (err) {
      $("#login-error").textContent = err instanceof GarminError ? err.message : `Noe gikk galt: ${(err as Error).message}`;
      setStatus("");
    } finally {
      submit.disabled = false;
    }
  });
  $("#sync-btn").addEventListener("click", async () => {
    const k = await apiKey.get();
    if (!k) return showLogin();
    try {
      await fetchFromGarmin(k);
    } catch (err) {
      if (err instanceof GarminError && err.unauthorized) {
        await apiKey.delete();
        showLogin(err.message);
      }
      setStatus(err instanceof GarminError ? err.message : `Noe gikk galt: ${(err as Error).message}`, "error");
    }
  });
  $("#logout-btn").addEventListener("click", async () => {
    await apiKey.delete();
    await kv.delete("token");
    $("#logout-btn").hidden = true;
    $("#sync-btn").hidden = true;
    setStatus("Logget ut. Dataene ligger fortsatt i appen.");
    showLogin();
  });
  $("#logout-btn").hidden = !key;
  $("#sync-btn").hidden = !key;
  if (!key) showLogin();

  $("#demo-btn").addEventListener("click", async () => {
    await kv.set("demo", true);
    location.reload();
  });
  const demo = !!(await kv.get("demo"));
  const lastSync = await kv.get<string>("lastSync");
  wireEventFiles();
  await start({
    load: async () => {
      if (demo) {
        const d = demoData(localToday());
        return build(d.raw, "", { demo: true, demoEventsCsv: d.eventsCsv });
      }
      return build(await store.load(), "", { now: lastSync ? new Date(lastSync) : new Date() });
    },
    events: {
      name: "appen",
      mode: `Hendelsene lagres i ${isTauri ? "appen" : "denne nettleseren"} på denne maskinen. Bruk «Importer CSV» for å hente inn en <code>events.csv</code>, og «Eksporter CSV» for å ta vare på dem.`,
      load: events,
      save: saveEvents,
    },
    emptyHtml: key
      ? "Ingen data ennå. Trykk «Oppdater fra Garmin»."
      : "Ingen data ennå. Logg inn med den personlige API-nøkkelen din over for å hente data fra Garmin.",
  });
}
