// Det som er forskjellig i Tauri-appen og i nettleseren under utvikling:
//
//                 Tauri                               Nettleser (mise run dev)
//   HTTP          @tauri-apps/plugin-http, direkte    fetch via Vite-proxyen /garmin
//                 til Garmin (ingen CORS-sperre)      (vite.config.ts)
//   API-nøkkel    macOS-nøkkelringen (Rust, keyring)  IndexedDB i nettleseren
import type { FetchFn } from "./core/garmin.ts";
import { DEFAULT_BASE_URL } from "./core/garmin.ts";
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
