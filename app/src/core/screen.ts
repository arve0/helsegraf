// Skjermtid per dag fra bruksperiodene i raw/skjermtid/perioder.json. Samme regler som
// garmin_graf/skjermtid.py: daily_fields(). Innsamlingen fra macOS (Biome) gjøres fortsatt
// av skjermtid/kopi.swift og Python-koden.
import { addDays, osloDate, osloInstant, pyRound } from "./util.ts";

export type Period = { s: number; e: number; app: string; dev?: string };

// Sekunder fra 1970 til 2001-01-01 (Apples epoke).
const EPOCH_2001 = 978_307_200;
const toMs = (ts: number) => (ts + EPOCH_2001) * 1000;

// Apper som typisk brukes i bilen via CarPlay; telles ikke på iPhonen.
const CAR_APPS = new Set([
  "com.apple.Maps", "com.google.Maps", "com.waze.iphone",
  "com.spotify.client", "com.apple.Music", "com.apple.podcasts",
  "fm.overcast.overcast", "au.com.shiftyjelly.podcasts", "com.audible.iphone",
]);

type Iv = [number, number];

function union(iv: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const [s, e] of [...iv].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (out.length && s <= out.at(-1)![1]) out.at(-1)![1] = Math.max(out.at(-1)![1], e);
    else out.push([s, e]);
  }
  return out;
}

const minutes = (iv: Iv[], a: number, b: number) => iv.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0) / 60_000;

/** Sammendrag per dato: phoneMin, macMin, screenEveMin, screenGapMin (se skjermtid.py). */
export function screenFields(periods: Period[], sleepStart: Map<string, number>): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  const rows = periods.filter((x) => !((x.dev ?? "iphone") === "iphone" && CAR_APPS.has(x.app)));
  if (!rows.length) return out;
  const byDev = new Map<string, Iv[]>();
  for (const x of rows) {
    const dev = x.dev ?? "iphone";
    if (!byDev.has(dev)) byDev.set(dev, []);
    byDev.get(dev)!.push([toMs(x.s), toMs(x.e)]);
  }
  const span = new Map<string, [string, string]>();
  for (const [dev, iv] of byDev) span.set(dev, [osloDate(iv[0][0]), osloDate(Math.max(...iv.map(([, e]) => e)))]);
  const both = union([...byDev.values()].flat());
  const starts = [...span.values()].map(([a]) => a).sort();
  const eveFrom = starts.at(-1)!;
  const first = starts[0];
  const last = [...span.values()].map(([, b]) => b).sort().at(-1)!;
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const row: Record<string, number> = {};
    const start = osloInstant(d), end = osloInstant(addDays(d, 1));
    for (const [dev, key] of [["iphone", "phoneMin"], ["mac", "macMin"]] as const) {
      const sp = span.get(dev);
      // Første og siste dag er ufullstendige og får ikke dagssum.
      if (sp && sp[0] < d && d < sp[1]) row[key] = pyRound(minutes(byDev.get(dev)!, start, end));
    }
    const asleep = sleepStart.get(d);
    const evening = osloInstant(addDays(d, -1), 21, 30);
    if (asleep != null && addDays(d, -1) >= eveFrom && evening < asleep && asleep <= osloInstant(d, 6)) {
      row.screenEveMin = pyRound(minutes(both, evening, asleep));
      const before = both.filter(([s, e]) => s < asleep && e > evening - 3 * 3_600_000).map(([, e]) => Math.min(e, asleep));
      if (before.length) row.screenGapMin = Math.max(0, pyRound((asleep - Math.max(...before)) / 60_000));
    }
    if (Object.keys(row).length) out.set(d, row);
  }
  return out;
}

/** Innsovningstidspunkt per søvndato fra søvndataene. */
export function sleepStarts(sleep: Record<string, any>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sleep) if (s.sleepStartTimestampGMT && s.calendarDate) out.set(s.calendarDate, s.sleepStartTimestampGMT);
  return out;
}
