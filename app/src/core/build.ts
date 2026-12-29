// Normaliserer rådata fra Garmin til JSON-ene nettsiden viser. Samme regler som
// garmin_graf/build.py; testene i tests/spec/data.spec.ts er spesifikasjonen.
//
// Ren funksjon uten fil- eller nettverkstilgang: brukes både av kommandolinja (Node) og
// av appen (nettleser/Tauri), som leser rådataene fra hvert sitt lager.
//
// Garmin dokumenterer ikke alle feltnavn like godt, så uttrekket er tolerant: `find()`
// leter rekursivt etter første kjente feltnavn.
import { parseEventsCsv, type Event } from "./events.ts";
import { type Activity, DAGBOK_NAME, dagbokFields, dagbokIds, dagbokTrips, type FitFile, parseFit, watchEvents } from "./fit.ts";
import { type Period, screenFields, sleepStarts } from "./screen.ts";
import { addDays, byCode, isNum, pyRound, type Rec } from "./util.ts";

export const KINDS = ["hrv", "sleep", "stress", "body_battery", "summaries", "activities"] as const;
export type Kind = (typeof KINDS)[number];

/** Rådataene slik de ligger i lageret: svarene fra Garmin per type, i filnavnrekkefølge. */
export type RawData = {
  json: Partial<Record<Kind, unknown[]>>;
  fits: { id: string; bytes: Uint8Array }[];
  screen?: Period[] | null;
};

export type Day = { date: string } & Record<string, number | string | boolean>;
export type Meta = { built: string; from: string | null; to: string | null; demo: boolean };
export type Built = { daily: Day[]; activities: Activity[]; events: Event[]; meta: Meta };

const DATE_KEYS = ["calendarDate", "date", "calendarDateStr", "summaryDate"];

/** Første numeriske verdi for et av feltnavnene, søkt rekursivt (som find() i build.py). */
export function find(obj: unknown, keys: string[], depth = 0): number | null {
  if (depth > 5) return null;
  if (Array.isArray(obj)) {
    for (const v of obj) { const r = find(v, keys, depth + 1); if (r != null) return r; }
  } else if (obj && typeof obj === "object") {
    const o = obj as Rec;
    for (const k of keys) {
      if (k in o) {
        let v = o[k];
        if (v && typeof v === "object" && !Array.isArray(v) && "value" in v) v = v.value;
        if (isNum(v)) return v;
      }
    }
    for (const v of Object.values(o)) {
      if (v && typeof v === "object") { const r = find(v, keys, depth + 1); if (r != null) return r; }
    }
  }
  return null;
}

function findStr(obj: Rec, keys: string[]): string | null {
  for (const k of keys) { const v = obj[k]; if (typeof v === "string" && v) return v; }
  return null;
}

/** Lista med dagsobjekter uansett om svaret er en liste eller pakket inn. */
function records(payload: unknown): Rec[] {
  const isObj = (r: unknown): r is Rec => !!r && typeof r === "object" && !Array.isArray(r);
  if (Array.isArray(payload)) return payload.filter(isObj);
  if (isObj(payload)) {
    if (DATE_KEYS.some((k) => k in payload)) return [payload];
    for (const v of Object.values(payload)) if (Array.isArray(v) && v.length && isObj(v[0])) return v.filter(isObj);
  }
  return [];
}

function dayOf(rec: Rec): string | null {
  let d = findStr(rec, DATE_KEYS);
  if (d == null) {
    for (const sub of Object.values(rec)) {
      if (sub && typeof sub === "object" && !Array.isArray(sub)) { d = findStr(sub, DATE_KEYS); if (d) break; }
    }
  }
  return d ? d.slice(0, 10) : null;
}

const rnd = (v: unknown, nd = 1): number | null => (v == null ? null : pyRound(Number(v), nd));
const hours = (s: number | null): number | null => (s == null ? null : pyRound(s / 3600, 2));
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
/** Pythons `a or b`: 0 og null gir b. */
const or = (a: number | null, b: number | null): number | null => (a ? a : b);

export function buildActivities(raw: RawData, fits: FitFile[]): Activity[] {
  const seen = new Set<unknown>();
  const starts = new Map<unknown, string>();
  let out: Activity[] = [];
  for (const a of load(raw, "activities")) {
    const aid = a.activityId;
    if (seen.has(aid)) continue;
    seen.add(aid);
    const start = findStr(a, ["startTimeLocal", "startTimeGMT"]) ?? "";
    starts.set(aid, start);
    const atype = a.activityType;
    const typeKey = atype && typeof atype === "object" ? atype.typeKey : atype;
    const duration = find(a, ["duration", "movingDuration", "elapsedDuration"]);
    out.push({
      id: aid,
      date: start.slice(0, 10),
      name: a.activityName || typeKey || "Aktivitet",
      type: typeKey || "other",
      min: rnd(duration ? duration / 60 : null, 0),
      km: rnd((find(a, ["distance"]) || 0) / 1000, 1) || null,
      load: rnd(find(a, ["activityTrainingLoad", "trainingLoad"]), 0),
      aerobicTE: rnd(find(a, ["aerobicTrainingEffect"]), 1),
    });
  }
  // Dagbok-aktivitetene bærer bare hendelser og holdes utenfor treningstallene.
  const dagbok = dagbokIds(fits);
  for (const a of out) if (a.name === DAGBOK_NAME || dagbok.has(String(a.id))) a.dagbok = true;
  out = out.filter((a) => a.date);
  // Sortert på starttid (ikke bare dato), så rekkefølgen ikke avhenger av Garmin.
  const key = (a: Activity) => `${starts.get(a.id) ?? a.date}\u0000${String(a.id)}`;
  return out.sort((a, b) => byCode(key(a), key(b)));
}

function load(raw: RawData, kind: Kind): Rec[] {
  return (raw.json[kind] ?? []).flatMap(records);
}

export function buildDaily(raw: RawData, fits: FitFile[], activities: Activity[]): Day[] {
  const days = new Map<string, Rec>();
  const row = (d: string) => { let r = days.get(d); if (!r) days.set(d, (r = {})); return r; };
  const put = (d: string | null, key: string, value: unknown, overwrite = true) => {
    if (d == null || value == null) return;
    const r = row(d);
    if (overwrite || r[key] == null) r[key] = value;
  };

  for (const r of load(raw, "hrv")) {
    const d = dayOf(r);
    put(d, "hrv", rnd(find(r, ["lastNightAvg", "lastNightAverage", "avgOvernightHrv"]), 0));
    put(d, "hrvWeekly", rnd(find(r, ["weeklyAvg", "weeklyAverage"]), 0));
    const base = r.baseline || {};
    put(d, "hrvLow", rnd(find(base, ["balancedLow"]), 0));
    put(d, "hrvHigh", rnd(find(base, ["balancedUpper", "balancedHigh"]), 0));
    const status = r.status || r.hrvStatus;
    if (typeof status === "string") put(d, "hrvStatus", status);
  }

  const sleep = load(raw, "sleep");
  for (const r of sleep) {
    const d = dayOf(r);
    put(d, "sleepScore", rnd(find(r, ["overallSleepScore", "overall", "sleepScore", "sleepScoreValue"]), 0));
    put(d, "sleepH", hours(find(r, ["sleepTimeSeconds", "sleepTimeInSeconds", "totalSleepTimeInSeconds", "durationInSeconds"])));
    put(d, "deepH", hours(find(r, ["deepSleepSeconds", "deepSleepDurationInSeconds"])));
    put(d, "remH", hours(find(r, ["remSleepSeconds", "remSleepInSeconds", "remSleepDurationInSeconds"])));
    put(d, "awakeH", hours(find(r, ["awakeSleepSeconds", "awakeDurationInSeconds"])));
    put(d, "awakeCount", find(r, ["awakeCount"]));
    put(d, "spo2", rnd(r.averageSpO2Value, 0));
    put(d, "spo2Low", rnd(r.lowestSpO2Value, 0));
    put(d, "resp", rnd(r.averageRespirationValue, 1));
    // Innsovning som timer fra midnatt (23:30 = −0,5, 00:45 = 0,75), lagret på søvndatoen.
    const local = r.sleepStartTimestampLocal;
    if (isNum(local)) {
      const h = (((local / 1000) % 86400) + 86400) % 86400 / 3600;
      put(d, "bedH", pyRound(h > 15 ? h - 24 : h, 2));
    }
    put(d, "hrv", rnd(find(r, ["avgOvernightHrv"]), 0), false);
    put(d, "rhr", rnd(find(r, ["restingHeartRate"]), 0), false);
  }

  for (const r of load(raw, "stress")) {
    put(dayOf(r), "stress", rnd(find(r, ["overallStressLevel", "averageStressLevel", "avgStressLevel"]), 0));
  }

  for (const r of load(raw, "body_battery")) {
    const d = dayOf(r);
    let hi = find(r, ["bodyBatteryHighestValue", "highestValue", "maxBodyBattery"]);
    let lo = find(r, ["bodyBatteryLowestValue", "lowestValue", "minBodyBattery"]);
    const arr = r.bodyBatteryValuesArray;
    if ((hi == null || lo == null) && Array.isArray(arr)) {
      const vals = arr.filter((p) => Array.isArray(p) && p.length > 1 && isNum(p[1])).map((p) => p[1] as number);
      if (vals.length) { hi ??= Math.max(...vals); lo ??= Math.min(...vals); }
    }
    put(d, "bbHigh", rnd(hi, 0));
    put(d, "bbLow", rnd(lo, 0));
    put(d, "bbCharged", rnd(find(r, ["charged", "bodyBatteryChargedValue"]), 0));
    put(d, "bbDrained", rnd(find(r, ["drained", "bodyBatteryDrainedValue"]), 0));
  }

  // Daglige sammendrag (v2) er nøstet: heartRate.restingValue, bodyBattery.maxValue osv.
  for (const r of load(raw, "summaries")) {
    const d = dayOf(r);
    const hr = obj(r.heartRate), bb = obj(r.bodyBattery), st = obj(r.stress);
    put(d, "rhr", rnd(or(find(hr, ["restingValue"]), find(r, ["restingHeartRate", "restingHeartRateInBeatsPerMinute"])), 0));
    put(d, "stress", rnd(or(find(st, ["avgLevel"]), find(r, ["averageStressLevel", "avgStressLevel"])), 0), false);
    put(d, "bbHigh", rnd(or(find(bb, ["maxValue"]), find(r, ["bodyBatteryHighestValue"])), 0));
    put(d, "bbLow", rnd(or(find(bb, ["minValue"]), find(r, ["bodyBatteryLowestValue"])), 0));
    put(d, "bbCharged", rnd(find(bb, ["chargedValue"]), 0), false);
    put(d, "bbDrained", rnd(find(bb, ["drainedValue"]), 0), false);
    put(d, "steps", find(r, ["totalSteps", "steps"]));
    put(d, "sleepH", hours(find(r, ["sleepingSeconds"])), false);
  }

  for (const a of activities) {
    if (a.dagbok) continue;
    const r = row(a.date);
    put(a.date, "load", pyRound((r.load || 0) + (a.load || 0)));
    put(a.date, "activeMin", pyRound((r.activeMin || 0) + (a.min || 0)));
  }

  if (raw.screen) {
    for (const [d, fields] of screenFields(raw.screen, sleepStarts(sleep))) for (const [k, v] of Object.entries(fields)) put(d, k, v);
  }

  const lastDay = days.size ? [...days.keys()].sort(byCode).at(-1)! : null;
  const keep = new Set(activities.map((a) => String(a.id)));
  for (const [d, fields] of dagbokFields(fits, lastDay, keep)) for (const [k, v] of Object.entries(fields)) put(d, k, v);

  estimateMissingHrv(days);
  return [...days.keys()].filter(Boolean).sort(byCode).map((d) => ({ date: d, ...days.get(d) }) as Day);
}

/**
 * Manglende HRV-netter fra Garmins 7-dagers snitt: v(d) = v(d+7) − 7·(W(d+7) − W(d+6)).
 * Se forklaringen i build.py. Merkes med hrvEst.
 */
export function estimateMissingHrv(days: Map<string, Rec>): number {
  const get = (d: string, k: string) => days.get(d)?.[k];
  let count = 0;
  for (const key of [...days.keys()].sort(byCode)) {
    if (!key || days.get(key)!.hrv != null) continue;
    const a = addDays(key, 7), b = addDays(key, 6);
    const v7 = get(a, "hrv"), w7 = get(a, "hrvWeekly"), w6 = get(b, "hrvWeekly");
    if (v7 == null || w7 == null || w6 == null || get(a, "hrvEst")) continue;
    const est = pyRound(v7 - 7 * (w7 - w6));
    if (est > 0) {
      days.get(key)!.hrv = est;
      days.get(key)!.hrvEst = true;
      count++;
    }
  }
  return count;
}

/** Bygg alt nettsiden trenger fra rådata og hendelsesfila. */
export function build(raw: RawData, eventsCsv = "", opts: { demo?: boolean; demoEventsCsv?: string; now?: Date } = {}): Built {
  const fits: FitFile[] = [...raw.fits].sort((a, b) => byCode(a.id, b.id)).map(({ id, bytes }) => ({ id, info: parseFit(bytes) }));
  const activities = buildActivities(raw, fits);
  const daily = buildDaily(raw, fits, activities);
  const keep = new Set(activities.map((a) => String(a.id)));
  let events = [...parseEventsCsv(eventsCsv), ...watchEvents(activities, fits), ...dagbokTrips(fits, keep)];
  if (opts.demo && opts.demoEventsCsv) events = events.concat(parseEventsCsv(opts.demoEventsCsv).map((e) => ({ ...e, demo: true })));
  const built = (opts.now ?? new Date()).toISOString().slice(0, 19) + "+00:00";
  return {
    daily,
    activities: activities.filter((a) => !a.dagbok),
    events,
    meta: { built, from: daily[0]?.date ?? null, to: daily.at(-1)?.date ?? null, demo: !!opts.demo },
  };
}
