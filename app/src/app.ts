// Appmodus: innlogging med personlig API-nøkkel, henting fra Garmin til det lokale lageret,
// bygging av dataene her i appen, og hendelser lagret i appen (med import/eksport av CSV).
import { build } from "./core/build.ts";
import { demoData } from "./core/demo.ts";
import { cleanEvents, csvHeader, type Event, parseEventsCsv, toEventsCsv } from "./core/events.ts";
import { Garmin, GarminError, type TokenCache } from "./core/garmin.ts";
import { sync } from "./core/sync.ts";
import { apiKey, garminKey, http, isTauri, type ScreenStatus, screenTime, watch, type WatchStatus } from "./platform.ts";
import type { Period } from "./core/screen.ts";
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

/** Når det ikke finnes data ennå, vises framdriften også der grafene kommer. */
function setEmpty(text: string): void {
  const empty = document.querySelector("#charts .empty");
  if (empty) empty.textContent = text;
}

async function fetchFromGarmin(key: string): Promise<void> {
  const btn = $<HTMLButtonElement>("#sync-btn");
  btn.disabled = true;
  try {
    const garmin = new Garmin({ apiKey: key, ...(await http()), tokenCache });
    setStatus("Logger inn …");
    setEmpty("Henter data fra Garmin … Første gang tar det 1–2 minutter.");
    const result = await sync({
      store, garmin, today: localToday(), days: DAYS, pauseMs: pauseMs(),
      progress: (done, total) => {
        const pct = Math.round((100 * done) / Math.max(total, 1));
        setStatus(`Henter fra Garmin … ${pct} %`);
        setEmpty(`Henter data fra Garmin … ${pct} %. Første gang tar det 1–2 minutter.`);
      },
    });
    await kv.set("lastSync", new Date().toISOString());
    setStatus(result.failed ? `Ferdig, men ${result.failed} kall feilet. Prøv igjen senere.` : "Ferdig.", result.failed ? "error" : "");
    location.reload();
  } finally {
    btn.disabled = false;
  }
}

/** Henter fra Garmin og viser feil i statuslinja. Ugyldig nøkkel sender deg til innloggingen. */
async function syncNow(key: string): Promise<void> {
  try {
    await fetchFromGarmin(key);
  } catch (err) {
    if (err instanceof GarminError && err.unauthorized) {
      await apiKey.delete();
      $("#logout-btn").hidden = true;
      $("#sync-btn").hidden = true;
      showLogin(err.message);
    }
    setStatus(err instanceof GarminError ? err.message : `Noe gikk galt under hentingen: ${(err as Error).message}`, "error");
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

const validPeriods = (data: unknown): data is Period[] =>
  Array.isArray(data) && data.every((x) => typeof x?.s === "number" && typeof x?.e === "number" && typeof x?.app === "string");

const fmtTime = (ms: number) => new Date(ms).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

/**
 * Skjermtid. I Tauri på Mac samler Rust-delen inn fra macOS (Biome) og lagrer periodene i
 * appens datamappe; i nettleseren kan bare perioder.json importeres (lagres i IndexedDB).
 * Gir periodene som skal med i byggingen.
 */
async function setupScreenTime(): Promise<Period[] | null> {
  $("#screen-panel").hidden = false;
  $<HTMLInputElement>("#import-screen").addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!validPeriods(data)) throw new Error("fila ser ikke ut som perioder.json");
      if (screenTime) await screenTime.import(data);
      else await store.writeJson("skjermtid", "perioder.json", data);
      location.reload();
    } catch (err) {
      $("#screen-status").textContent = `Kunne ikke importere: ${(err as Error).message}`;
    }
  });

  if (!screenTime) {
    $("#screen-help").innerHTML = "Skjermtid samles inn av Helsegraf-appen på Mac. Her i nettleseren kan du importere en <code>perioder.json</code>.";
    const periods = await store.readJson("skjermtid", "perioder.json");
    return validPeriods(periods) ? periods : null;
  }

  const st = screenTime; // ikke null herfra (Tauri)
  let status: ScreenStatus = await st.status();
  if (!status.supported) {
    $("#screen-help").textContent = "Skjermtid kan bare samles inn på Mac. Du kan importere en perioder.json fra en Mac.";
    return status.total ? st.periods() : null;
  }
  $("#screen-help").innerHTML =
    "Helsegraf leser hvilken app som er i forgrunnen fra macOS, for denne Macen og for iPhonen når " +
    "<b>Del på tvers av enheter</b> er slått på under Skjermtid på iPhonen. macOS krever <b>Full disktilgang</b> for dette: " +
    "trykk «Åpne Full disktilgang», slå på Helsegraf (eller legg den til med +) og start appen på nytt. " +
    "macOS sletter iPhone-dataene etter rundt en uke, så la appen samle inn automatisk for å ta vare på historikken. " +
    "Periodene blir på maskinen; grafene viser bare sum per dag.";
  const show = () => {
    $("#screen-collect").hidden = false;
    $("#screen-settings").hidden = status.access;
    $("#screen-auto-label").hidden = false;
    $<HTMLInputElement>("#screen-auto").checked = status.auto;
    const a = status.attempt;
    const lines = [
      status.last
        ? `Sist synkronisert ${fmtTime(status.last)} · ${status.total} bruksperioder lagret.`
        : "Ikke synkronisert ennå.",
    ];
    if (a?.error) lines.push(`Siste forsøk ${fmtTime(a.at)} (${a.by}) feilet: ${a.error}`);
    if (!status.access) {
      const prog = status.program;
      if (prog && status.via_parent) {
        lines.push(`Helsegraf er startet fra ${prog}, og da gir macOS tilgangen til det programmet. ` +
          `Trykk «Åpne Full disktilgang», slå på ${appName(prog)} (eller legg til ${prog} med +), og start den på nytt.`);
      } else {
        lines.push(`${prog ?? "Helsegraf"} har ikke Full disktilgang. ` +
          "Trykk «Åpne Full disktilgang», slå på Helsegraf (eller legg den til med +), og start appen på nytt.");
      }
    }
    $("#screen-status").textContent = lines.join(" ");
    $("#screen-status").classList.toggle("error", !!a?.error || !status.access);
  };
  if (status.access) {
    try { await st.collect(); } catch (err) { console.warn("Skjermtid:", err); }
    // Skriv bakgrunnsjobben på nytt i tilfelle appen er flyttet eller oppdatert.
    if (status.auto) await st.setAuto(true).catch(() => {});
    status = await st.status();
  }
  show();
  $("#screen-settings").addEventListener("click", () => st.openSettings());
  $("#screen-collect").addEventListener("click", async () => {
    const btn = $<HTMLButtonElement>("#screen-collect");
    btn.disabled = true;
    $("#screen-status").textContent = "Synkroniserer …";
    let added = 0;
    try {
      added = (await st.collect()).added;
    } catch {
      // Feilen er lagret av Rust-delen og vises av show() under.
    }
    btn.disabled = false;
    if (added) return location.reload(); // nye perioder: tegn grafene på nytt
    status = await st.status();
    show();
  });
  $<HTMLInputElement>("#screen-auto").addEventListener("change", async (ev) => {
    const on = (ev.target as HTMLInputElement).checked;
    try { await st.setAuto(on); } catch (err) { $("#screen-status").textContent = String(err); }
    status = await st.status();
    show();
  });
  return status.total ? st.periods() : null;
}

/** Panelet «Klokkeapper»: installer Treningslogg og Dagbok på klokka over USB (bare i Tauri). */
async function setupWatch(): Promise<void> {
  const w = watch;
  if (!w) return; // Nettleseren har ikke USB-tilgang.
  $("#watch-panel").hidden = false;
  $("#watch-help").innerHTML =
    "<b>Treningslogg</b> logger løse treningsøkter med øvelsene du velger underveis, og <b>Dagbok</b> registrerer hendelser " +
    "som hodepine, trøtthet og alkohol rett fra klokka. Begge havner i grafene her etter neste oppdatering fra Garmin. " +
    "Appene er bygget for Forerunner 955. Koble klokka til med USB-kabel og trykk «Installer». " +
    "Lukk OpenMTP og Garmin Express først hvis de er åpne. " +
    "Vil du fjerne en app senere, gjør du det på klokka: hold inne OPP-knappen (MENU), velg Aktiviteter og apper, velg appen og Fjern. " +
    "(Klokka tar appene inn i sitt eget lager når du kobler fra, og der kan de ikke slettes over USB.)";
  let status: WatchStatus = await w.status();
  let busy = false;
  const buttons: HTMLButtonElement[] = [];
  const button = (label: string, action: () => Promise<string>) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ghost";
    b.textContent = label;
    b.addEventListener("click", async () => {
      busy = true;
      show();
      $("#watch-result").textContent = "Kopierer …";
      try {
        $("#watch-result").textContent = await action();
      } catch (err) {
        $("#watch-result").textContent = String(err);
      }
      busy = false;
      status = await w.status();
      show();
    });
    buttons.push(b);
    $("#watch-apps").append(b);
  };
  button("Installer begge", () => w.install(status.apps.map((a) => a.id)));
  for (const a of status.apps) button(`Installer ${a.name}`, () => w.install([a.id]));
  const show = () => {
    $("#watch-status").textContent = status.connected
      ? `Koblet til: ${status.connected}.`
      : "Ingen Garmin-klokke er koblet til.";
    for (const b of buttons) b.disabled = busy || !status.connected;
  };
  show();
  // Se etter klokka mens vinduet er synlig, så knappene våkner når den kobles til.
  setInterval(async () => {
    if (busy || document.hidden) return;
    const next = await w.status();
    if (next.connected !== status.connected) {
      status = next;
      show();
    }
  }, 2000);
}

/** «/Applications/Ghostty.app» → «Ghostty». */
const appName = (path: string) => path.replace(/\/+$/, "").split("/").pop()!.replace(/\.app$/, "");

export async function startApp(): Promise<void> {
  $("#account").hidden = false;
  if (isTauri) {
    // Appvinduet har ingen nettleserknapp for å laste siden på nytt.
    const reload = $<HTMLButtonElement>("#reload-btn");
    reload.hidden = false;
    reload.addEventListener("click", () => location.reload());
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        location.reload();
      }
    });
  }
  const key = await apiKey.get();

  const gk = garminKey;
  if (gk) {
    // I Tauri åpnes Garmin i et eget vindu som fanger nøkkelen (se garmin_key.rs).
    $("#key-auto").hidden = false;
    $("#key-step-copy").textContent = "Appen fanger nøkkelen når den vises. Du kan også kopiere den og lime den inn her.";
    const openGarmin = (ev: MouseEvent) => { ev.preventDefault(); gk.open().catch((err) => { $("#login-error").textContent = String(err); }); };
    $("#key-link").addEventListener("click", openGarmin);
    $("#key-open").addEventListener("click", openGarmin);
    await gk.onKey((k) => {
      $<HTMLInputElement>("#login-key").value = k;
      $<HTMLFormElement>("#login-form").requestSubmit();
    }).catch((err) => console.warn("garmin-key:", err));
  }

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
      await garminKey?.close();
      await kv.delete("demo");
      $("#login").hidden = true;
      $("#logout-btn").hidden = false;
      $("#sync-btn").hidden = false;
    } catch (err) {
      $("#login-error").textContent = err instanceof GarminError ? err.message : `Noe gikk galt: ${(err as Error).message}`;
      setStatus("");
      return;
    } finally {
      submit.disabled = false;
    }
    // Feil herfra vises i statuslinja; innloggingspanelet er skjult.
    await syncNow(value);
  });
  $("#sync-btn").addEventListener("click", async () => {
    const k = await apiKey.get();
    if (!k) return showLogin();
    await syncNow(k);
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
  const screen = demo ? null : await setupScreenTime();
  await setupWatch();
  const lastSync = await kv.get<string>("lastSync");
  wireEventFiles();
  await start({
    load: async () => {
      if (demo) {
        const d = demoData(localToday());
        return build(d.raw, "", { demo: true, demoEventsCsv: d.eventsCsv });
      }
      const raw = await store.load();
      raw.screen = screen;
      return build(raw, "", { now: lastSync ? new Date(lastSync) : new Date() });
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
  // Første henting ble avbrutt (appen lukket eller lastet på nytt): fortsett der den slapp.
  // Biter som allerede er hentet, hoppes over.
  if (key && !demo && !lastSync) await syncNow(key);
}
