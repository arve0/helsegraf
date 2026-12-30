// Lager de fiktive testdataene i tests/fixtures/ (deterministisk, samme resultat hver gang).
//
//   mise run test:testdata
//
// Dataene dekker 120 dager (2026-01-01 – 2026-04-30) i samme form som Garmin Personal API
// og klokkeappene leverer, med innplantede tilfeller som testene sjekker:
//
// - sykdom 5.–12. mars: lav HRV, høy hvilepuls, høy pust, dårlig søvn (dårlig periode)
// - hull i HRV 1.–4. februar der bare 7-dagers snittet finnes (HRV estimeres)
// - Treningslogg-økter: én med ekte app-id, én med app-id som bare nuller
// - Dagbok-hendelser rundt 13.–20. februar, en reise 19.–21. mars, og en slettet hendelse
// - en vanlig yoga-økt (FIT uten appfelt) som skal hoppes over
// - skjermtid 20.–25. april på iPhone og Mac, med en bilapp som ikke skal telles
// - events.csv med kommentarer, sitattegn og store bokstaver i kategori
//
// Endrer du noe her, kjør skriptet og deretter `mise run test:oppdater-fasit` for å lage ny
// fasit i tests/expected/, og se over endringene i git før du sjekker dem inn.
//
// Skriptet ble først skrevet i Python. Tallene trekkes derfor med samme generator som Pythons
// `random.Random` (Mersenne Twister, se PyRandom), og tider regnes som veggklokketid i Oslo
// slik Python gjør med `datetime` + `timedelta`, så testdataene ble de samme etter overgangen.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Encoder, Profile } from "@garmin/fitsdk";
import { osloWall, pyRound } from "../../app/src/core/util.ts";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");
const RAW = path.join(HERE, "raw");
const BIOME = path.join(HERE, "biome");
const GARMIN = path.join(HERE, "garmin"); // det falske Garmin-API-et serverer FIT-filene herfra
const START = "2026-01-01";
const DAYS = 120;
const SICK = ["2026-03-05", "2026-03-12"];
const HRV_GAP = ["2026-02-01", "2026-02-04"];
const APP_TRENINGSLOGG = "bdacccddef4447808d72ddfa8e0865a6";
const APP_DAGBOK = "b6c891139cdd46cdb8a67be31d7c968a";
const MESG = Profile.MesgNum;
const MIN = 60_000;
const EPOCH_2001 = Date.UTC(2001, 0, 1);

// ---------- Pythons random.Random ----------

/** Samme tallrekke som Pythons `random.Random(seed)` for `randrange` og `choice`. */
class PyRandom {
  private mt = new Uint32Array(624);
  private i = 624;

  constructor(seed: number) {
    // init_by_array med frøet som 32-bits ord (frøene her er < 2^32).
    const key = [seed >>> 0];
    const mt = this.mt;
    mt[0] = 19650218;
    for (let i = 1; i < 624; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
    let i = 1, j = 0;
    for (let k = Math.max(624, key.length); k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + key[j] + j;
      i++; j++;
      if (i >= 624) { mt[0] = mt[623]; i = 1; }
      if (j >= key.length) j = 0;
    }
    for (let k = 623; k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i;
      i++;
      if (i >= 624) { mt[0] = mt[623]; i = 1; }
    }
    mt[0] = 0x80000000;
  }

  private next(): number {
    const mt = this.mt;
    if (this.i >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.i = 0;
    }
    let y = mt[this.i++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /** Pythons _randbelow: trekk k biter til tallet er under n. */
  private below(n: number): number {
    const k = 32 - Math.clz32(n);
    for (;;) {
      const r = this.next() >>> (32 - k);
      if (r < n) return r;
    }
  }

  randrange(a: number, b: number): number { return a + this.below(b - a); }
  choice<T>(xs: T[]): T { return xs[this.below(xs.length)]; }
}

// ---------- Tid ----------
// Tider er veggklokketid i Oslo som «naive» ms (som Pythons datetime med tzinfo=Oslo);
// `+ n * MIN` er da veggklokke-aritmetikk, slik Python gjør det.

const day = (d: string, n: number): string => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const local = (d: string, h: number, m = 0): number => Date.parse(`${d}T00:00:00Z`) + (h * 60 + m) * MIN;
/** Tidspunktet (ms siden 1970) for en veggklokketid i Oslo. */
function ms(wall: number): number {
  let guess = wall;
  for (let i = 0; i < 3; i++) guess = wall - (osloWall(guess) - guess);
  return guess;
}
const fmtTime = (t: number): string => new Date(t).toISOString().slice(0, 19).replace("T", " ");

// ---------- JSON som Pythons json.dumps(indent=1, ensure_ascii=False) ----------

/** Et flyttall som skal skrives med desimal («600.0»), som Pythons float. */
class Float { v: number; constructor(v: number) { this.v = v; } }
const fl = (v: number) => new Float(v);
type J = null | boolean | number | string | Float | J[] | { [k: string]: J };

function dumps(v: J, ind = ""): string {
  if (v instanceof Float) return Number.isInteger(v.v) ? `${v.v}.0` : String(v.v);
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    const i2 = ind + " ";
    return `[\n${v.map((x) => i2 + dumps(x, i2)).join(",\n")}\n${ind}]`;
  }
  if (v && typeof v === "object") {
    const e = Object.entries(v);
    if (!e.length) return "{}";
    const i2 = ind + " ";
    return `{\n${e.map(([k, x]) => `${i2}${JSON.stringify(k)}: ${dumps(x, i2)}`).join(",\n")}\n${ind}}`;
  }
  return JSON.stringify(v);
}

function writeJson(file: string, data: J): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, dumps(data) + "\n");
}

// ---------- Helsedata ----------

function health() {
  const rnd = new PyRandom(20260101);
  const hrvTrue: number[] = [];
  const hrv: J[] = [], sleep: Record<string, J>[] = [], stress: J[] = [], bb: J[] = [], summaries: J[] = [];
  for (let i = 0; i < DAYS; i++) {
    const d = day(START, i);
    const sick = SICK[0] <= d && d <= SICK[1];
    const good = "2026-04-06" <= d && d <= "2026-04-16";
    const lift = sick ? -1.0 : good ? 0.6 : 0.0;
    const h = pyRound(34 + 10 * lift + rnd.choice([-3, -2, -1, 0, 1, 2, 3]));
    hrvTrue.push(h);
    const week = hrvTrue.slice(-7);
    const rec: Record<string, J> = {
      calendarDate: d,
      weeklyAvg: pyRound(week.reduce((a, b) => a + b, 0) / week.length), // k/7 gir aldri .5
      lastNightAvg: h,
      baseline: { lowUpper: 26, balancedLow: 29, balancedUpper: 40, markerValue: fl(0.5) },
      status: sick ? "UNBALANCED" : "BALANCED",
    };
    if (HRV_GAP[0] <= d && d <= HRV_GAP[1]) delete rec.lastNightAvg; // natta ble aldri synket, men snittet finnes
    hrv.push(rec);

    const rhr = 56 + (sick ? 8 : good ? -2 : 0) + rnd.choice([-1, 0, 1]);
    const resp = 15 + (sick ? 3 : 0) + rnd.choice([0, 0, 1]);
    // Innsovning mellom 22:30 og 00:30 natta før, i hele minutter.
    const bed = local(day(d, -1), 22, 30) + rnd.randrange(0, 121) * MIN;
    const asleepMin = (sick ? 6 * 60 : 7 * 60) + rnd.randrange(0, 91);
    const awakeMin = 10 + rnd.randrange(0, 31) + (sick ? 25 : 0);
    const wake = bed + (asleepMin + awakeMin) * MIN;
    const deep = 60 + rnd.randrange(-20, 31);
    const rem = 90 + rnd.randrange(-25, 31);
    const score = Math.max(30, Math.min(95, 78 - (sick ? 22 : 0) + (good ? 6 : 0) + rnd.randrange(-6, 7)));
    sleep.push({
      calendarDate: d,
      sleepTimeSeconds: asleepMin * 60,
      sleepStartTimestampGMT: ms(bed),
      sleepEndTimestampGMT: ms(wake),
      sleepStartTimestampLocal: bed,
      sleepEndTimestampLocal: wake,
      deepSleepSeconds: deep * 60,
      lightSleepSeconds: (asleepMin - deep - rem) * 60,
      remSleepSeconds: rem * 60,
      awakeSleepSeconds: awakeMin * 60,
      awakeCount: (sick ? 3 : 1) + rnd.choice([-1, 0, 0, 1]),
      averageSpO2Value: 97 - (sick ? 2 : 0) + rnd.choice([-1, 0, 1]),
      lowestSpO2Value: 90 - (sick ? 3 : 0) + rnd.choice([-2, -1, 0, 1, 2]),
      averageRespirationValue: fl(resp),
      avgSleepStress: 18 + (sick ? 10 : 0),
      sleepScores: { overall: { value: score, qualifierKey: "FAIR" } },
    });
    const st = 28 + (sick ? 14 : 0) + (good ? -4 : 0) + rnd.choice([-3, -2, 0, 2, 3]);
    stress.push({ calendarDate: d, values: { overallStressLevel: st, restStressDuration: 30000 } });
    const hi = Math.max(10, Math.min(100, 78 - (sick ? 28 : 0) + (good ? 8 : 0) + rnd.randrange(-5, 6)));
    const lo = Math.max(5, hi - 55 - rnd.randrange(0, 11));
    bb.push({
      date: d, charged: hi - lo + 5, drained: hi - lo + 8,
      bodyBatteryValuesArray: [[ms(local(d, 7)), hi], [ms(local(d, 22)), lo]],
    });
    summaries.push({
      calendarDate: d,
      movement: { steps: { goal: 8000, value: 6000 + rnd.randrange(0, 6001) } },
      heartRate: { minValue: rhr - 2, maxValue: 150, restingValue: rhr },
      stress: { avgLevel: st, maxLevel: 90 },
      bodyBattery: { minValue: lo, maxValue: hi, chargedValue: hi - lo + 5, drainedValue: hi - lo + 8 },
    });
  }
  return { hrv, sleep, stress, bb, summaries };
}

// ---------- Aktiviteter og FIT ----------

type Activity = { [k: string]: J; startTimeGMT: string };

function activity(aid: number, name: string, typeKey: string, start: number, seconds: number, extra: Record<string, J> = {}): Activity {
  return {
    activityId: aid,
    activityName: name,
    startTimeLocal: fmtTime(start),
    startTimeGMT: fmtTime(ms(start)),
    activityType: { typeId: 1, typeKey, parentTypeId: 17 },
    duration: fl(seconds),
    elapsedDuration: fl(seconds),
    movingDuration: fl(seconds),
    ...extra,
  };
}

const date = (wall: number) => new Date(ms(wall));
type Msg = Parameters<Encoder["onMesg"]>[1];
type DevId = Parameters<Encoder["addDeveloperField"]>[1];
type FieldDesc = Parameters<Encoder["addDeveloperField"]>[2];
/** Skriv en melding (SDK-typene kjenner ikke alle feltene, så de sjekkes ikke her). */
const put = (e: Encoder, num: number, m: object) => e.onMesg(num, m as Msg);
const appId = (hex: string) => [...Buffer.from(hex, "hex")];

function fitHeader(e: Encoder, t: number): void {
  put(e, MESG.FILE_ID, { type: "activity", manufacturer: "development", product: 0, timeCreated: date(t), serialNumber: 1 });
}

/** Utviklerfelt: [nummer, base-type (7 = streng, 2 = uint8), navn]. */
function devFields(e: Encoder, app: string, fields: [number, number, string][]): void {
  const did = { developerDataIndex: 0, applicationId: appId(app) };
  put(e, MESG.DEVELOPER_DATA_ID, did);
  fields.forEach(([nr, type, name], i) => {
    const fd = { developerDataIndex: 0, fieldDefinitionNumber: nr, fitBaseTypeId: type, fieldName: name };
    put(e, MESG.FIELD_DESCRIPTION, fd);
    e.addDeveloperField(i, did as DevId, fd as FieldDesc);
  });
}

/** Som Dagbok-appen: økt på 2 s med utviklerfeltet «hendelser» på session. */
function fitDagbok(start: number, text: string): Uint8Array {
  const e = new Encoder();
  fitHeader(e, start);
  devFields(e, APP_DAGBOK, [[0, 7, "hendelser"], [1, 2, "versjon"]]);
  put(e, MESG.RECORD, { timestamp: date(start), heartRate: 60 });
  put(e, MESG.SESSION, { timestamp: date(start + 2000), startTime: date(start), sport: "generic", totalTimerTime: 2.0,
    developerFields: { 0: text, 1: 1 } });
  return e.close();
}

/**
 * Som Treningslogg: «ovelser» på session og «ovelse_nr» på hvert sekund (record).
 * plan: [øvelsesnummer, sekunder], 0 = ingen øvelse valgt. En pause på 2 min legges
 * inn etter første blokk, og skal ikke telles med.
 */
function fitTreningslogg(start: number, subSport: string, plan: [number, number][], names: string[], app = APP_TRENINGSLOGG): Uint8Array {
  const e = new Encoder();
  fitHeader(e, start);
  devFields(e, app, [[1, 7, "ovelser"], [2, 2, "ovelse_nr"]]);
  let t = start, total = 0;
  plan.forEach(([nr, secs], block) => {
    for (let s = 0; s < secs; s++) {
      put(e, MESG.RECORD, { timestamp: date(t), heartRate: 110, developerFields: { 1: nr } });
      t += 1000;
      total += 1;
    }
    if (block === 0) t += 2 * MIN;
  });
  put(e, MESG.RECORD, { timestamp: date(t), heartRate: 100, developerFields: { 1: 0 } });
  put(e, MESG.SESSION, { timestamp: date(t), startTime: date(start), sport: "training", subSport,
    totalTimerTime: total, developerFields: { 0: names.join(",") } });
  return e.close();
}

/** En vanlig økt fra klokka uten appfelt (skal hoppes over). */
function fitPlain(start: number): Uint8Array {
  const e = new Encoder();
  fitHeader(e, start);
  put(e, MESG.RECORD, { timestamp: date(start), heartRate: 80 });
  put(e, MESG.SESSION, { timestamp: date(start + 30 * MIN), startTime: date(start), sport: "training", subSport: "yoga", totalTimerTime: 1800 });
  return e.close();
}

/** Gir aktivitetslista, FIT-filer per id og id-ene som skal ligge i raw/fit. */
function activitiesAndFit() {
  const rnd = new PyRandom(42);
  const acts: Activity[] = [];
  const fits = new Map<number, Uint8Array>();
  for (let i = 0; i < DAYS; i += 3) {
    const d = day(START, i);
    if (SICK[0] <= d && d <= SICK[1]) continue;
    const minutes = 30 + rnd.randrange(0, 31);
    const distance = fl(minutes * 165 + rnd.randrange(0, 50) * 10 + 3);
    const load = fl(60 + rnd.randrange(0, 80));
    const te = fl(pyRound(2.0 + rnd.randrange(0, 20) / 10, 1));
    acts.push(activity(700000 + i, "Løping", "running", local(d, 17, 15), minutes * 60,
      { distance, activityTrainingLoad: load, aerobicTrainingEffect: te }));
  }

  // Treningslogg med ekte app-id: 4 min roing, 5 min knebøy (pause og 0 telles ikke).
  let t = local("2026-02-10", 18, 0);
  acts.push(activity(800001, "Styrke", "strength_training", t, 600, { activityTrainingLoad: fl(35) }));
  fits.set(800001, fitTreningslogg(t, "strengthTraining", [[1, 240], [2, 300], [0, 60]], ["Roing", "Knebøy"]));
  // Treningslogg der klokka skrev app-id som bare nuller (sideloadet app).
  t = local("2026-04-22", 7, 30);
  acts.push(activity(800002, "Kondisjon inne", "indoor_cardio", t, 420, { activityTrainingLoad: fl(20) }));
  fits.set(800002, fitTreningslogg(t, "cardioTraining", [[1, 180], [2, 240]], ["Sykkel", "Hengende beinhev"], "00".repeat(16)));
  // Vanlig yoga-økt uten appfelt.
  t = local("2026-03-25", 19, 0);
  acts.push(activity(800003, "Yoga", "yoga", t, 1800));
  fits.set(800003, fitPlain(t));

  // Dagbok: én aktivitet per hendelse (navn etter hendelsen), pluss et eldre
  // format med flere hendelser i samme aktivitet.
  const dagbok: [number, string, number, string][] = [
    // id, navn, sendt (lokal tid), tekst
    [900001, "Alkohol 3 enh.", local("2026-02-14", 8, 0), "a3-660"], // kl. 21:00 13.2. → natt til 14.2.
    [900002, "Våknet 03:10", local("2026-02-14", 3, 10), "v1-0:Støy"], // → 14.2., med årsak
    [900003, "Våknet 23:40", local("2026-02-15", 23, 40), "v1-0"], // etter kl. 18 → 16.2.
    [900004, "Hodepine middels", local("2026-02-15", 10, 30), "h2-30"], // 10:00
    [900005, "Hodepine lett", local("2026-02-15", 18, 0), "h1-0"], // verste samme dag = 2
    [900006, "Veldig trøtt", local("2026-02-20", 14, 0), "t3-0"],
    [900007, "Hytta 3 dager", local("2026-03-20", 12, 0), "r103-1440"], // startet 19.3., 3 dager
    [900008, "Dagbok", local("2026-04-25", 21, 0), "h1-30,a2-0,x9-0"], // gammelt format, ukjent kode
    [900009, "Bryllup, Åle 2 d", local("2026-04-03", 9, 0), "r402-1440:Bryllup, Ålesund"], // egen beskrivelse, startet 2.4.
    [900010, "Ny sykkel", local("2026-03-08", 1, 30), "e1-120:Ny sykkel"], // egen hendelse, 23:30 7.3.
  ];
  for (const [aid, name, when, text] of dagbok) {
    acts.push(activity(aid, name, "other", when, 2));
    fits.set(aid, fitDagbok(when, text));
  }
  // Slettet i Garmin Connect: FIT-fila ligger lokalt, men aktiviteten finnes ikke lenger.
  fits.set(900099, fitDagbok(local("2026-02-18", 12, 0), "h3-0"));

  const keep = new Set([...fits.keys()].filter((a) => a !== 800003)); // yoga-økta blir .skip, ikke .fit
  acts.sort((a, b) => (a.startTimeGMT < b.startTimeGMT ? -1 : a.startTimeGMT > b.startTimeGMT ? 1 : 0));
  return { acts, fits, keep };
}

// ---------- Skjermtid ----------

type Period = { s: number; e: number; app: string; dev: string };
const periodJson = (p: Period): J => ({ s: fl(p.s), e: fl(p.e), app: p.app, dev: p.dev });

/** Bruksperioder slik appen lagrer dem (sekunder siden 2001, UTC). */
function screenTime(sleep: Record<string, J>[]): Period[] {
  const s2001 = (t: number) => pyRound((t - EPOCH_2001) / 1000, 1);
  const rows: Period[] = [];
  const starts = new Map(sleep.map((s) => [s.calendarDate as string, s.sleepStartTimestampGMT as number]));
  for (let dd = 20; dd <= 25; dd++) {
    const d = `2026-04-${dd}`;
    for (const [dev, app, h, minutes] of [["iphone", "com.apple.mobilesafari", 8, 40], ["iphone", "com.example.chat", 12, 25],
      ["mac", "com.apple.Safari", 9, 90], ["mac", "com.microsoft.VSCode", 13, 120]] as const) {
      const t = local(d, h, 5);
      rows.push({ s: s2001(ms(t)), e: s2001(ms(t + minutes * MIN)), app, dev });
    }
    // Kart i bilen telles ikke på iPhonen (CarPlay).
    let t = local(d, 16, 0);
    rows.push({ s: s2001(ms(t)), e: s2001(ms(t + 35 * MIN)), app: "com.apple.Maps", dev: "iphone" });
    // Kveldsbruk: iPhone 21:00–22:00 og Mac 21:45–22:15 (overlapp telles én gang),
    // med siste bruk 20 min før innsovning neste natt.
    const asleep = starts.get(day(d, 1))!;
    t = local(d, 21, 0);
    rows.push({ s: s2001(ms(t)), e: s2001(ms(t + 60 * MIN)), app: "com.example.chat", dev: "iphone" });
    t = local(d, 21, 45);
    rows.push({ s: s2001(ms(t)), e: s2001(ms(t + 30 * MIN)), app: "com.apple.Safari", dev: "mac" });
    const last = asleep - 20 * MIN; // tidspunkt, ikke veggklokke
    rows.push({ s: s2001(last - 10 * MIN), e: s2001(last), app: "com.apple.mobilesafari", dev: "iphone" });
  }
  return rows.sort((a, b) => a.s - b.s || (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0));
}

// Biome-strømmen App.InFocus som macOS lagrer den (local/ og remote/<id>/), laget fra
// periodene over pluss feller: hjemskjerm og låseskjerm (ignoreres, men viser at enheten
// er en iPhone), en annen Mac (ignoreres), en periode over 3 timer, en slutt uten start,
// to starter før én slutt, samme post i to filer, tidspunkt utenfor gyldig område og en
// fil som ikke er SEGB.
const IPHONE_ID = "1A2B3C4D-0000-4000-8000-000000000001";
const OTHER_MAC_ID = "1A2B3C4D-0000-4000-8000-000000000002";
type Rec = [start: number, ts: number, app: string];
/** Som Pythons sortering av tupler: start, så tid, så app. */
const byRec = (a: Rec, b: Rec) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);

function segbRecord(start: number, ts: number, app: string): Buffer {
  const name = Buffer.from(app);
  const t = Buffer.alloc(8);
  t.writeDoubleLE(ts);
  return Buffer.concat([Buffer.from([0x10, 0x01, 0x18, start, 0x21]), t, Buffer.from([0x32, name.length]), name]);
}

function segb(records: Rec[]): Buffer {
  const parts: Uint8Array[] = [Buffer.from("SEGB"), Buffer.alloc(28)];
  for (const [start, ts, app] of records) parts.push(Buffer.from([0xff, 0xff, 0xff, 0xff]), segbRecord(start, ts, app), Buffer.alloc(6, 0xfe));
  return Buffer.concat(parts);
}

/** Filer i strømmen: relativ sti → innhold. */
function biome(periods: Period[]): Record<string, Uint8Array> {
  const byDev: Record<string, Rec[]> = { iphone: [], mac: [] };
  for (const p of periods) byDev[p.dev].push([1, p.s, p.app], [0, p.e, p.app]);
  const first = Math.min(...periods.map((p) => p.s));
  const phone = byDev.iphone, mac = byDev.mac;
  phone.push([1, first - 600, "com.apple.springboard"], [0, first - 590, "com.apple.springboard"],
    [1, first - 500, "com.apple.SleepLockScreen"], [0, first - 400, "com.apple.SleepLockScreen"],
    [0, first - 300, "com.example.bare-slutt"],
    [1, first - 7200, "com.example.dobbel"], [1, first - 7000, "com.example.dobbel"], [0, first - 6400, "com.example.dobbel"],
    [1, 1e9, "com.example.feil-tid"], [0, 1e9 + 60, "com.example.feil-tid"]);
  mac.push([1, first - 20000, "com.example.glemt"], [0, first - 20000 + 4 * 3600, "com.example.glemt"],
    [1, first - 900, "com.apple.loginwindow"], [0, first - 800, "com.apple.loginwindow"]);
  const sortedPhone = [...phone].sort(byRec);
  const half = Math.floor(phone.length / 2);
  return {
    "local/798000000000001": segb([...mac].sort(byRec)),
    [`remote/${IPHONE_ID}/798000000000002`]: segb(sortedPhone.slice(0, half + 1)),
    [`remote/${IPHONE_ID}/798000000000003`]: segb(sortedPhone.slice(half)), // én post i begge filene
    [`remote/${IPHONE_ID}/798000000000004`]: Buffer.concat([Buffer.from("ikke SEGB"), segbRecord(1, first, "com.example.x")]),
    [`remote/${IPHONE_ID}/tombstone`]: segb([[1, first, "com.example.y"], [0, first + 60, "com.example.y"]]),
    [`remote/${OTHER_MAC_ID}/798000000000005`]: segb([[1, first + 30, "com.apple.Safari"], [0, first + 90, "com.apple.Safari"]]),
  };
}

const EVENTS_CSV = `# Fiktive hendelser for testene. Linjer som starter med # er kommentarer.
start,slutt,kategori,beskrivelse
2026-01-15,,jobb,Prosjektstart
2026-03-05,2026-03-12,Sykdom,Influensa
2026-04-10,2026-04-14,ferie,"Påske, på fjellet"
`;

function writeBiome(periods: Period[]): void {
  for (const [rel, blob] of Object.entries(biome(periods))) {
    fs.mkdirSync(path.dirname(path.join(BIOME, rel)), { recursive: true });
    fs.writeFileSync(path.join(BIOME, rel), blob);
  }
  // Kontroll: Rust-biblioteket (app/skjermtid) skal lese ut nøyaktig periodene igjen.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skjermtid-"));
  const store = path.join(tmp, "perioder.json");
  const r = spawnSync("cargo", ["run", "--quiet", "--manifest-path", "app/skjermtid/Cargo.toml", "--", "--biome", BIOME, "--ut", store],
    { cwd: ROOT, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`skjermtid feilet:\n${r.stderr}`);
  const got = JSON.parse(fs.readFileSync(store, "utf-8"));
  fs.rmSync(tmp, { recursive: true, force: true });
  // Forventet: periodene, pluss «dobbel» (to starter før én slutt gir perioden fra siste start).
  const first = Math.min(...periods.map((p) => p.s));
  const expected = [...periods, { s: first - 7000, e: first - 6400, app: "com.example.dobbel", dev: "iphone" }].sort((a, b) => a.s - b.s);
  if (JSON.stringify(got) !== JSON.stringify(expected)) throw new Error("Biome-testdataene gir ikke de forventede periodene");
  writeJson(path.join(ROOT, "tests", "expected", "skjermtid.json"), expected.map(periodJson));
}

function main(): void {
  for (const d of [RAW, GARMIN, BIOME]) fs.rmSync(d, { recursive: true, force: true });
  const data = health();
  const span = `${START}_${day(START, DAYS - 1)}`;
  writeJson(path.join(RAW, "hrv", `${span}.json`), { hrvSummaries: data.hrv, userProfilePk: 1 });
  writeJson(path.join(RAW, "sleep", `${span}.json`), data.sleep);
  writeJson(path.join(RAW, "stress", `${span}.json`), data.stress);
  writeJson(path.join(RAW, "body_battery", `${span}.json`), data.bb);
  writeJson(path.join(RAW, "summaries", `${span}.json`), { data: data.summaries });
  const { acts, fits, keep } = activitiesAndFit();
  writeJson(path.join(RAW, "activities", `${span}.json`), acts);
  fs.mkdirSync(path.join(RAW, "fit"), { recursive: true });
  fs.mkdirSync(path.join(GARMIN, "fit"), { recursive: true });
  for (const [aid, blob] of [...fits].sort((a, b) => a[0] - b[0])) {
    fs.writeFileSync(path.join(GARMIN, "fit", `${aid}.fit`), blob);
    if (keep.has(aid)) fs.writeFileSync(path.join(RAW, "fit", `${aid}.fit`), blob);
  }
  fs.writeFileSync(path.join(RAW, "fit", "800003.skip"), "");
  const periods = screenTime(data.sleep);
  writeJson(path.join(RAW, "skjermtid", "perioder.json"), periods.map(periodJson));
  writeBiome(periods);
  fs.writeFileSync(path.join(HERE, "events.csv"), EVENTS_CSV);
  console.log("Skrev testdata til tests/fixtures/raw og tests/fixtures/garmin");
}

main();
