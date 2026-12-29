// Rådatalager på disk for kommandolinja: samme mappestruktur som Python-versjonen
// (data/raw/<type>/<start>_<slutt>.json, data/raw/fit/<id>.fit, data/raw/skjermtid/perioder.json).
import fs from "node:fs";
import path from "node:path";
import { KINDS, type RawData } from "../src/core/build.ts";
import type { RawStore } from "../src/core/sync.ts";
import { byCode } from "../src/core/util.ts";

export class FileStore implements RawStore {
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; }

  async list(folder: string): Promise<string[]> {
    const p = path.join(this.dir, folder);
    return fs.existsSync(p) ? fs.readdirSync(p).sort(byCode) : [];
  }
  async readJson(folder: string, name: string): Promise<unknown> {
    return JSON.parse(fs.readFileSync(path.join(this.dir, folder, name), "utf-8"));
  }
  async writeJson(folder: string, name: string, data: unknown): Promise<void> {
    fs.mkdirSync(path.join(this.dir, folder), { recursive: true });
    fs.writeFileSync(path.join(this.dir, folder, name), JSON.stringify(data));
  }
  async writeBytes(folder: string, name: string, data: Uint8Array): Promise<void> {
    fs.mkdirSync(path.join(this.dir, folder), { recursive: true });
    fs.writeFileSync(path.join(this.dir, folder, name), data);
  }
  async remove(folder: string, name: string): Promise<void> {
    fs.rmSync(path.join(this.dir, folder, name), { force: true });
  }
}

/** Les alle rådataene i en mappe til RawData for build(). */
export function readRaw(dir: string): RawData {
  const raw: RawData = { json: {}, fits: [] };
  for (const kind of KINDS) {
    const folder = path.join(dir, kind);
    if (!fs.existsSync(folder)) continue;
    raw.json[kind] = fs.readdirSync(folder).filter((n) => n.endsWith(".json")).sort(byCode)
      .map((n) => JSON.parse(fs.readFileSync(path.join(folder, n), "utf-8")));
  }
  const fit = path.join(dir, "fit");
  if (fs.existsSync(fit)) {
    raw.fits = fs.readdirSync(fit).filter((n) => n.endsWith(".fit")).sort(byCode)
      .map((n) => ({ id: n.slice(0, -4), bytes: new Uint8Array(fs.readFileSync(path.join(fit, n))) }));
  }
  const screen = path.join(dir, "skjermtid", "perioder.json");
  if (fs.existsSync(screen)) raw.screen = JSON.parse(fs.readFileSync(screen, "utf-8"));
  return raw;
}

/** Enkel argumenttolking: --navn verdi. */
export function args(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? "true" : (argv[++i] ?? "true");
  return out;
}
