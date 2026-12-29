// Hvilken implementasjon testene kjører mot. Testene beskriver oppførsel, ikke kode:
// de starter kommandoer og sjekker resultatet, slik at samme tester kan brukes mot
// Python-versjonen og den nye TypeScript/Tauri-versjonen.
//
//   GG_IMPL=python  (standard) uv run garmin-graf …
//   GG_IMPL=ts      node app/cli/… (den nye versjonen, se app/README.md)
//
// Felles grensesnitt for alle implementasjoner:
//   build  – les rådata fra `raw`, hendelser fra `events`, skriv daily/activities/events/meta.json til `out`
//   fetch  – hent fra Garmin (baseUrl) med API-nøkkel til `raw`, med fast «i dag» og antall dager
//   serve  – server nettsiden (med data i `site/data`) på en port

import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const IMPL = process.env.GG_IMPL ?? "python";
export const TMP = path.join(ROOT, "tmp", "test", IMPL);
export const FIXTURES = path.join(ROOT, "tests", "fixtures");
export const EXPECTED = path.join(ROOT, "tests", "expected");
export const PORT = Number(process.env.GG_PORT ?? (IMPL === "python" ? 8765 : 8766));
/** Appmodus (bare GG_IMPL=ts): Vite uten ferdigbygde data, med proxy til det falske Garmin-API-et. */
export const APP_PORT = 8768;
export const FAKE_GARMIN_PORT = 8767;
/** Siste dag i testdataene, brukt som «i dag» når det hentes. */
export const TODAY = "2026-04-30";

export type Paths = { raw: string; out: string; events: string };

function run(cmd: string, args: string[], env: Record<string, string>): SpawnSyncReturns<string> {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.error) throw r.error;
  return r;
}

function check(r: SpawnSyncReturns<string>, what: string): SpawnSyncReturns<string> {
  if (r.status !== 0) throw new Error(`${what} feilet (${r.status}):\n${r.stdout}\n${r.stderr}`);
  return r;
}

export function build(p: Paths): SpawnSyncReturns<string> {
  const env = { GARMIN_GRAF_RAW: p.raw, GARMIN_GRAF_OUT: p.out, GARMIN_GRAF_EVENTS: p.events };
  if (IMPL === "python") return check(run("uv", ["run", "--quiet", "garmin-graf", "build"], env), "build");
  return check(run("node", ["app/cli/build.ts", "--raw", p.raw, "--out", p.out, "--events", p.events], {}), "build");
}

/**
 * Samle skjermtid fra en Biome-strøm (`biome`) til perioder.json (`store`).
 * Python: garmin_graf.skjermtid.collect_from. Ny versjon: Rust-biblioteket i app/skjermtid
 * (samme kode som Tauri-appen bruker), via kommandolinjeprogrammet `skjermtid`.
 */
export function collectScreen(biome: string, store: string): SpawnSyncReturns<string> {
  if (IMPL === "python") {
    const code = "import sys, json; from pathlib import Path; from garmin_graf.skjermtid import collect_from; " +
      "a, t = collect_from(Path(sys.argv[1]), Path(sys.argv[2])); print(json.dumps({'added': a, 'total': t}))";
    return run("uv", ["run", "--quiet", "python", "-c", code, biome, store], {});
  }
  return run("cargo", ["run", "--quiet", "--manifest-path", "app/skjermtid/Cargo.toml", "--", "--biome", biome, "--ut", store], {});
}

export type FetchOpts = { raw: string; baseUrl: string; apiKey: string; days: number; home: string; refreshDays?: number };

export type RunResult = { status: number | null; stdout: string; stderr: string };

/** Som run(), men asynkront, så et falskt API i samme Node-prosess kan svare imens. */
function runAsync(cmd: string, args: string[], env: Record<string, string>): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", reject);
    p.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

/** Hent fra (det falske) Garmin-API-et. Returnerer prosessresultatet uten å kaste ved feil. */
export function fetch(o: FetchOpts): Promise<RunResult> {
  const env = {
    GARMIN_PERSONAL_API_BASE_URL: o.baseUrl,
    GARMIN_PERSONAL_API_KEY: o.apiKey,
    GARMIN_GRAF_RAW: o.raw,
    GARMIN_GRAF_TODAY: TODAY,
    GARMIN_GRAF_PAUSE: "0",
    HOME: o.home, // tokenbufferen havner i HOME, ikke i den ekte ~/.config/garmin
  };
  const days = ["--days", String(o.days), "--refresh-days", String(o.refreshDays ?? 7)];
  if (IMPL === "python") return runAsync("uv", ["run", "--quiet", "garmin-graf", "fetch", ...days], env);
  return runAsync("node", ["app/cli/fetch.ts", "--raw", o.raw, ...days], env);
}

type Server = { command: string; env: Record<string, string>; port: number };

/** Playwrights webServer: testsiden fra tmp/test/<impl>/site, og for ts også appmodus. */
export function serveCommands(): Server[] {
  const main = { ...serveCommand(), port: PORT };
  if (IMPL !== "ts") return [main];
  const app = {
    command: `npx vite --config app/vite.config.ts --port ${APP_PORT} --strictPort --bypass-lock`,
    env: { GG_GARMIN_URL: `http://127.0.0.1:${FAKE_GARMIN_PORT}` },
    port: APP_PORT,
  };
  return [main, app];
}

/** Kommando som serverer testsiden fra tmp/test/<impl>/site. */
function serveCommand(): { command: string; env: Record<string, string> } {
  const site = path.join(TMP, "site");
  const prepare = "node tests/support/prepare.ts";
  if (IMPL === "python") {
    return {
      command: `${prepare} && uv run --quiet garmin-graf serve --port ${PORT}`,
      env: { GARMIN_GRAF_SITE: site, GARMIN_GRAF_OUT: path.join(site, "data"), GARMIN_GRAF_EVENTS: path.join(TMP, "events.csv") },
    };
  }
  return { command: `${prepare} && npx vite --config app/vite.config.ts --port ${PORT} --strictPort --bypass-lock`, env: { GG_DATA_DIR: path.join(site, "data") } };
}
