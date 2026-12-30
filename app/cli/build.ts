// Bygg daily/activities/events/meta.json fra rådata på disk, med samme kode som appen.
// Brukes av testene og til å lage fasiten (tests/expected/).
//
//   node app/cli/build.ts [--raw data/raw] [--out tmp/data] [--events events.csv]
//
// Standardverdiene kan også settes med HELSEGRAF_RAW, HELSEGRAF_OUT og HELSEGRAF_EVENTS.
import fs from "node:fs";
import path from "node:path";
import { build } from "../src/core/build.ts";
import { args, readRaw } from "./files.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const a = args(process.argv.slice(2));
const raw = path.resolve(a.raw ?? process.env.HELSEGRAF_RAW ?? path.join(ROOT, "data", "raw"));
const out = path.resolve(a.out ?? process.env.HELSEGRAF_OUT ?? path.join(ROOT, "tmp", "data"));
const eventsFile = path.resolve(a.events ?? process.env.HELSEGRAF_EVENTS ?? path.join(ROOT, "events.csv"));

const result = build(readRaw(raw), fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, "utf-8") : "");
fs.mkdirSync(out, { recursive: true });
for (const [name, data] of Object.entries({ daily: result.daily, activities: result.activities, events: result.events, meta: result.meta })) {
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(data));
}
console.log(`Bygget ${result.daily.length} dager, ${result.activities.length} aktiviteter, ${result.events.length} hendelser → ${path.relative(process.cwd(), out) || "."}`);
