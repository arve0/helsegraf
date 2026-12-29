// Appens lokale lager i IndexedDB (finnes både i nettleseren og i Tauri-vinduet).
//
//   raw   rådata fra Garmin, nøkkel «<type>/<fil>» (samme struktur som data/raw/ på disk)
//   kv    hendelser, tokenbuffer, tidspunkt for siste henting osv.
//
// Dataene forlater aldri maskinen.
import { KINDS, type RawData } from "./core/build.ts";
import type { RawStore } from "./core/sync.ts";
import { byCode } from "./core/util.ts";

const DB = "garmin-graf";

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("raw");
      req.result.createObjectStore("kv");
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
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
