// Appens lokale lager i IndexedDB (finnes både i nettleseren og i Tauri-vinduet).
//
//   raw   rådata fra Garmin, nøkkel «<type>/<fil>» (samme struktur som data/raw/ på disk)
//   kv    hendelser, tokenbuffer, tidspunkt for siste henting osv.
//
// Dataene forlater aldri maskinen.
import { KINDS, type RawData } from "./core/build.ts";
import type { RawStore } from "./core/sync.ts";
import { byCode } from "./core/util.ts";

const DB = "helsegraf";
// Prosjektet het garmin-graf før 30.12.2026. Første gang appen åpnes etter omdøpingen,
// flyttes den gamle databasen hit. Kan fjernes når den ikke lenger finnes noe sted.
const OLD_DB = "garmin-graf";
const STORES = ["raw", "kv"] as const;

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    let fresh = false;
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = (e) => {
      fresh = e.oldVersion === 0;
      for (const s of STORES) req.result.createObjectStore(s);
    };
    req.onsuccess = () => {
      if (!fresh) return ok(req.result);
      // Feiler flyttingen, starter appen likevel (med tomt lager).
      moveOldDb(req.result).catch((err) => console.warn("Kunne ikke flytte gammel database:", err)).finally(() => ok(req.result));
    };
    req.onerror = () => fail(req.error);
  });
}

const done = (r: IDBRequest | IDBTransaction): Promise<void> => new Promise((ok, fail) => {
  if (r instanceof IDBTransaction) { r.oncomplete = () => ok(); r.onerror = () => fail(r.error); r.onabort = () => fail(r.error); }
  else { r.onsuccess = () => ok(); r.onerror = () => fail(r.error); }
});

async function moveOldDb(db: IDBDatabase): Promise<void> {
  const all = (await indexedDB.databases?.()) ?? [];
  if (!all.some((d) => d.name === OLD_DB)) return;
  const req = indexedDB.open(OLD_DB);
  await done(req);
  const old = req.result;
  for (const name of STORES) {
    if (!old.objectStoreNames.contains(name)) continue;
    const src = old.transaction(name, "readonly").objectStore(name);
    const keys = src.getAllKeys(), values = src.getAll();
    await Promise.all([done(keys), done(values)]);
    const t = db.transaction(name, "readwrite");
    keys.result.forEach((k, i) => t.objectStore(name).put(values.result[i], k));
    await done(t);
  }
  old.close();
  indexedDB.deleteDatabase(OLD_DB);
}

let db: Promise<IDBDatabase> | null = null;

async function tx<T>(store: "raw" | "kv", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  db ??= open();
  const d = await db;
  return new Promise((ok, fail) => {
    const req = fn(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}

export const kv = {
  get: <T>(key: string): Promise<T | undefined> => tx("kv", "readonly", (s) => s.get(key)),
  set: (key: string, value: unknown): Promise<IDBValidKey> => tx("kv", "readwrite", (s) => s.put(value, key)),
  delete: (key: string): Promise<undefined> => tx("kv", "readwrite", (s) => s.delete(key)),
};

export class IdbStore implements RawStore {
  async list(folder: string): Promise<string[]> {
    const range = IDBKeyRange.bound(`${folder}/`, `${folder}/\uffff`);
    const keys = await tx("raw", "readonly", (s) => s.getAllKeys(range));
    return keys.map((k) => String(k).slice(folder.length + 1)).sort(byCode);
  }
  readJson(folder: string, name: string): Promise<unknown> {
    return tx("raw", "readonly", (s) => s.get(`${folder}/${name}`));
  }
  async writeJson(folder: string, name: string, data: unknown): Promise<void> {
    await tx("raw", "readwrite", (s) => s.put(data, `${folder}/${name}`));
  }
  async writeBytes(folder: string, name: string, data: Uint8Array): Promise<void> {
    await tx("raw", "readwrite", (s) => s.put(data, `${folder}/${name}`));
  }
  async remove(folder: string, name: string): Promise<void> {
    await tx("raw", "readwrite", (s) => s.delete(`${folder}/${name}`));
  }
  async clear(): Promise<void> {
    await tx("raw", "readwrite", (s) => s.clear());
  }

  /** Alt i lageret som RawData for build(). */
  async load(): Promise<RawData> {
    const raw: RawData = { json: {}, fits: [] };
    for (const kind of KINDS) {
      const names = (await this.list(kind)).filter((n) => n.endsWith(".json"));
      if (names.length) raw.json[kind] = await Promise.all(names.map((n) => this.readJson(kind, n)));
    }
    const fits = (await this.list("fit")).filter((n) => n.endsWith(".fit"));
    raw.fits = await Promise.all(fits.map(async (n) => ({ id: n.slice(0, -4), bytes: (await this.readJson("fit", n)) as Uint8Array })));
    const screen = await this.readJson("skjermtid", "perioder.json");
    if (Array.isArray(screen)) raw.screen = screen;
    return raw;
  }
}
