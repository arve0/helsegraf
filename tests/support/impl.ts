// Kommandoene testene kjører. Testene beskriver oppførsel, ikke kode: de starter
// kommandolinjeprogrammene i app/cli og sjekker resultatet.
//
//   build  – les rådata fra `raw`, hendelser fra `events`, skriv daily/activities/events/meta.json til `out`
//   fetch  – hent fra Garmin (baseUrl) med API-nøkkel til `raw`, med fast «i dag» og antall dager
//   serve  – server nettsiden (med data fra tmp/test/site/data) på en port

import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const TMP = path.join(ROOT, "tmp", "test");
export const FIXTURES = path.join(ROOT, "tests", "fixtures");
export const EXPECTED = path.join(ROOT, "tests", "expected");
export const PORT = Number(process.env.GG_PORT ?? 8766);
/** Appmodus: Vite uten ferdigbygde data, med proxy til det falske Garmin-API-et. */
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
  return check(run("node", ["app/cli/build.ts", "--raw", p.raw, "--out", p.out, "--events", p.events], {}), "build");
}

/**
 * Samle skjermtid fra en Biome-strøm (`biome`) til perioder.json (`store`) med Rust-biblioteket
 * i app/skjermtid (samme kode som Tauri-appen bruker), via kommandolinjeprogrammet `skjermtid`.
 */
export function collectScreen(biome: string, store: string): SpawnSyncReturns<string> {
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
  return runAsync("node", ["app/cli/fetch.ts", "--raw", o.raw, ...days], env);
}

type Server = { command: string; env: Record<string, string>; port: number };

/** Playwrights webServer: testsiden fra tmp/test/site, og appmodus. */
export function serveCommands(): Server[] {
  const main = { ...serveCommand(), port: PORT };
  const app = {
    command: `npx vite --config app/vite.config.ts --port ${APP_PORT} --strictPort --bypass-lock`,
    env: { GG_GARMIN_URL: `http://127.0.0.1:${FAKE_GARMIN_PORT}` },
    port: APP_PORT,
  };
  return [main, app];
}

/** Kommando som serverer testsiden fra tmp/test/site. */
function serveCommand(): { command: string; env: Record<string, string> } {
  const site = path.join(TMP, "site");
  return { command: `node tests/support/prepare.ts && npx vite --config app/vite.config.ts --port ${PORT} --strictPort --bypass-lock`, env: { GG_DATA_DIR: path.join(site, "data") } };
}
