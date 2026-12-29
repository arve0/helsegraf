// Henter rådata fra Garmin inn i et lager (RawStore), samme regler som garmin_graf/fetch.py:
//
// - Hver type lagres i biter med fast lengde, f.eks. sleep/2026-01-01_2026-01-28.json.
//   Bitene justeres mot 2015-01-01, så filnavnene er stabile mellom kjøringer.
// - Biter som slutter før de siste `refreshDays` dagene hentes ikke på nytt.
// - Etterpå lastes FIT-filer ned for økter klokkeappene kan ha laget: <id>.fit, eller en
//   tom <id>.skip når fila ikke var fra appene (så den ikke hentes igjen).
import { unzipSync } from "fflate";
import { DAGBOK_NAME, FIT_TYPES, parseFit } from "./fit.ts";
import { Garmin, GarminError } from "./garmin.ts";
import { addDays, dayNumber } from "./util.ts";

/** Lager for rådata: mapper (type) med filer. Disk i Node, IndexedDB i appen. */
export interface RawStore {
  list(folder: string): Promise<string[]>;
  readJson(folder: string, name: string): Promise<unknown>;
  writeJson(folder: string, name: string, data: unknown): Promise<void>;
  writeBytes(folder: string, name: string, data: Uint8Array): Promise<void>;
  remove(folder: string, name: string): Promise<void>;
}

type Fetcher = (g: Garmin, s: string, e: string, pause: () => Promise<void>) => Promise<unknown>;

// Maks antall dager per kall er satt litt under Garmins grenser.
export const ENDPOINTS: [string, number, Fetcher][] = [
  ["hrv", 28, (g, s, e) => g.hrv(s, e)],
  ["sleep", 28, (g, s, e) => g.sleep(s, e)],
  ["stress", 28, (g, s, e) => g.stress(s, e)],
  ["body_battery", 28, (g, s, e) => g.bodyBattery(s, e)],
  ["summaries", 180, (g, s, e) => g.summaries(s, e)],
  ["activities", 90, allActivities],
];

async function allActivities(g: Garmin, s: string, e: string, pause: () => Promise<void>): Promise<unknown[]> {
  const out: unknown[] = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const page = await g.searchActivities(offset, limit, s, e);
    if (!Array.isArray(page) || !page.length) break;
    out.push(...page);
    if (page.length < limit) break;
    await pause();
  }
  return out;
}

export type SyncOptions = {
  store: RawStore;
  garmin: Garmin;
  /** «I dag», ÅÅÅÅ-MM-DD. */
  today: string;
  days: number;
  refreshDays?: number;
  pauseMs?: number;
  only?: string[];
  log?: (msg: string) => void;
  /** Fremdrift 0–1, for appen. */
  progress?: (done: number, total: number, what: string) => void;
};

export type SyncResult = { fetched: number; skipped: number; failed: number; fit: number };

const ANCHOR = "2015-01-01";

/** Bitene (start, slutt) for en type fra `start` til `today`. */
export function chunks(start: string, today: string, size: number): [string, string][] {
  const aligned = addDays(ANCHOR, Math.floor((dayNumber(start) - dayNumber(ANCHOR)) / size) * size);
  const out: [string, string][] = [];
  for (let s = aligned; s <= today; s = addDays(s, size)) {
    const e = addDays(s, size - 1) < today ? addDays(s, size - 1) : today;
    if (e >= start) out.push([s, e]);
  }
  return out;
}

export async function sync(o: SyncOptions): Promise<SyncResult> {
  const log = o.log ?? (() => {});
  const pause = () => new Promise<void>((ok) => setTimeout(ok, o.pauseMs ?? 500));
  const start = addDays(o.today, -(o.days - 1));
  const refreshFrom = addDays(o.today, -(o.refreshDays ?? 7));
  const total: SyncResult = { fetched: 0, skipped: 0, failed: 0, fit: 0 };

  await o.garmin.login(); // feil nøkkel stopper her, før noe annet skjer
  const plan = ENDPOINTS.filter(([name]) => !o.only || o.only.includes(name));
  const steps = plan.reduce((n, [, size]) => n + chunks(start, o.today, size).length, 0);
  let done = 0;

  for (const [name, size, fetcher] of plan) {
    let fetched = 0, skipped = 0, failed = 0;
    const existing = new Set(await o.store.list(name));
    for (const [s, e] of chunks(start, o.today, size)) {
      o.progress?.(done++, steps, name);
      const file = `${s}_${e}.json`;
      if (existing.has(file) && e < refreshFrom) { skipped++; continue; }
      // Fjern tidligere, kortere filer for samme bit (siste bit vokser daglig).
      for (const old of existing) if (old.startsWith(`${s}_`) && old !== file) await o.store.remove(name, old);
      try {
        const data = await fetcher(o.garmin, s, e, pause);
        await o.store.writeJson(name, file, data);
        fetched++;
      } catch (err) {
        if (err instanceof GarminError && err.unauthorized) throw err;
        failed++;
        log(`${name} ${s}–${e} feilet: ${(err as Error).message}`);
        continue;
      }
      await pause();
    }
    log(`${name.padEnd(13)} hentet ${fetched}, uendret ${skipped}, feilet ${failed}`);
    total.fetched += fetched; total.skipped += skipped; total.failed += failed;
  }

  if (!o.only || o.only.includes("fit")) total.fit = await fetchFit(o, pause, log);
  o.progress?.(steps, steps, "ferdig");
  return total;
}

/** Last ned original FIT-fil for økter som kan komme fra klokkeappene. */
async function fetchFit(o: SyncOptions, pause: () => Promise<void>, log: (m: string) => void): Promise<number> {
  const have = new Set(await o.store.list("fit"));
  const seen = new Set<string>();
  let fresh = 0;
  for (const file of await o.store.list("activities")) {
    const payload = await o.store.readJson("activities", file);
    for (const a of Array.isArray(payload) ? payload : []) {
      const id = String(a?.activityId ?? "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const t = a.activityType;
      const type = (t && typeof t === "object" ? t.typeKey : t) || "other";
      if (!FIT_TYPES.has(type) && a.activityName !== DAGBOK_NAME) continue;
      if (have.has(`${id}.fit`) || have.has(`${id}.skip`)) continue;
      let data: Uint8Array;
      try {
        const zip = unzipSync(await o.garmin.downloadActivity(id));
        const name = Object.keys(zip).find((n) => n.toLowerCase().endsWith(".fit"));
        if (!name) throw new Error("ingen FIT-fil i ZIP-en");
        data = zip[name];
      } catch (err) {
        if (err instanceof GarminError && err.unauthorized) throw err;
        log(`Kunne ikke hente FIT for aktivitet ${id}: ${(err as Error).message}`);
        continue;
      }
      if (parseFit(data)) await o.store.writeBytes("fit", `${id}.fit`, data);
      else await o.store.writeBytes("fit", `${id}.skip`, new Uint8Array());
      fresh++;
      await pause();
    }
  }
  log(`fit           hentet ${fresh} nye aktivitetsfiler`);
  return fresh;
}
