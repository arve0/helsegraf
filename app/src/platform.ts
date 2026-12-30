// Det som er forskjellig i Tauri-appen og i nettleseren (bare testene kjører siden der):
//
//                 Tauri                               Nettleser (testene)
//   HTTP          @tauri-apps/plugin-http, direkte    fetch via Vite-proxyen /garmin
//                 til Garmin (ingen CORS-sperre)      (vite.config.ts)
//   API-nøkkel    macOS-nøkkelringen (Rust, keyring)  IndexedDB i nettleseren
//   Skjermtid     samles inn av Rust (screen.rs)      bare import av perioder.json
//   Klokkeapper   installeres over USB (watch.rs)     ikke mulig
import type { FetchFn } from "./core/garmin.ts";
import { DEFAULT_BASE_URL } from "./core/garmin.ts";
import type { Period } from "./core/screen.ts";
import { kv } from "./store.ts";

export const isTauri = "__TAURI_INTERNALS__" in window;

export async function http(): Promise<{ baseUrl: string; fetch: FetchFn }> {
  if (isTauri) {
    const { fetch } = await import("@tauri-apps/plugin-http");
    return { baseUrl: DEFAULT_BASE_URL, fetch: (url, init) => fetch(url, init) };
  }
  return { baseUrl: new URL("garmin", location.href).href, fetch: (url, init) => fetch(url, init) };
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Lagring av den personlige API-nøkkelen. */
export const apiKey = {
  where: isTauri ? "nøkkelringen på maskinen" : "denne nettleseren",
  get: (): Promise<string | null> => (isTauri ? invoke<string | null>("api_key_get") : kv.get<string>("apiKey").then((k) => k ?? null)),
  set: (key: string): Promise<unknown> => (isTauri ? invoke("api_key_set", { key }) : kv.set("apiKey", key)),
  delete: (): Promise<unknown> => (isTauri ? invoke("api_key_delete") : kv.delete("apiKey")),
};

/**
 * «Hent nøkkel fra Garmin» (bare Tauri): Garmin Connect i et eget vindu; nøkkelen kommer
 * tilbake som hendelsen «garmin-key» når den vises eller kopieres (src-tauri/src/garmin_key.rs).
 */
export const garminKey = isTauri
  ? {
      open: () => invoke<void>("garmin_key_open"),
      close: () => invoke<void>("garmin_key_close"),
      onKey: async (fn: (key: string) => void) => {
        const { listen } = await import("@tauri-apps/api/event");
        return listen<string>("garmin-key", (e) => fn(e.payload));
      },
    }
  : null;

// ---------- Skjermtid (bare Tauri; innsamlingen bare på Mac) ----------

export type ScreenAttempt = { at: number; by: string; error: string | null; added: number };
export type ScreenStatus = {
  supported: boolean; access: boolean; auto: boolean; total: number;
  /** Siste vellykkede innsamling (ms). */
  last: number | null;
  /** Siste forsøk, også mislykkede (fra appen eller bakgrunnsjobben). */
  attempt: ScreenAttempt | null;
  /** Programmet som trenger Full disktilgang (når tilgangen mangler). */
  program?: string | null;
  /** `program` er et annet program enn Helsegraf, f.eks. terminalen ved `mise run app:dev`. */
  via_parent?: boolean;
};
export type ScreenSummary = { added: number; total: number };

/** Skjermtid lagret og samlet inn av Rust-delen (app/src-tauri/src/screen.rs). Null i nettleseren. */
export const screenTime = isTauri
  ? {
      status: () => invoke<ScreenStatus>("screen_time_status"),
      collect: () => invoke<ScreenSummary>("screen_time_collect"),
      periods: () => invoke<Period[]>("screen_time_periods"),
      import: (periods: Period[]) => invoke<ScreenSummary>("screen_time_import", { periods }),
      setAuto: (enable: boolean) => invoke<void>("screen_time_auto", { enable }),
      openSettings: () => invoke<void>("screen_time_open_settings"),
    }
  : null;

// ---------- Klokkeappene (bare Tauri; over USB med MTP i app/klokke) ----------

export type WatchStatus = { connected: string | null; apps: { id: string; name: string; size: number }[] };

/** Installerer klokkeappene på Garmin-klokka (app/src-tauri/src/watch.rs). Null i nettleseren. */
export const watch = isTauri
  ? {
      status: () => invoke<WatchStatus>("watch_status"),
      install: (apps: string[]) => invoke<string>("watch_install", { apps }),
    }
  : null;
