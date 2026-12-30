// Data fra klokkeappene «Treningslogg» og «Dagbok» (mappen klokke/).
//
// Treningslogg skriver øvelsene i egne FIT-felt (developer fields): «ovelser» er lista for
// hele økta, og «ovelse_nr» per sekund sier hvilken øvelse som pågår (første versjon brukte
// én runde per øvelse med navnet i «ovelse»). Personal API gir den originale FIT-fila
// (/download-service/files/activity/{id}), så fila lastes ned for aktuelle aktivitetstyper
// (FIT_TYPES) og feltene leses derfra.
//
// Dagbok: hver hendelse (hodepine, trøtthet, alkohol, oppvåkning, reise) sendes som en egen
// aktivitet på ca. 2 sekunder, oppkalt etter hendelsen («Hodepine lett»). Feltet «hendelser»
// inneholder f.eks. «h2-145»: kode, verdi og minutter før aktiviteten startet (eldre versjoner
// kunne ha flere, kommaseparert). Reise → Annet har beskrivelsen etter kolon, ut feltet:
// «r402-0:Bryllup, Ålesund». Disse aktivitetene holdes utenfor treningstallene.
// Kodene står også i klokke/dagbok/source/Hendelser.mc; endrer du dem, oppdater begge.
//
// Filene lagres som fit/<id>.fit. En tom <id>.skip betyr at fila er lastet ned før og ikke
// kom fra appene, så den hentes ikke igjen.
import { Decoder, Stream } from "@garmin/fitsdk";
import { addDays, osloDate, osloWall, pyRound, snake } from "./util.ts";
import type { Event } from "./events.ts";

// Samme id som i klokke/*/manifest.xml.
export const APP_ID = "bdacccddef4447808d72ddfa8e0865a6"; // Treningslogg
export const DAGBOK_ID = "b6c891139cdd46cdb8a67be31d7c968a"; // Dagbok
const APPS: Record<string, App> = { [APP_ID]: "treningslogg", [DAGBOK_ID]: "dagbok" };
const FIELD_APPS: Record<string, App> = { ovelser: "treningslogg", ovelse: "treningslogg", ovelse_nr: "treningslogg", hendelser: "dagbok" };
export const DAGBOK_NAME = "Dagbok";

/** Aktivitetstyper klokkeappene kan lage. FIT-filer lastes bare ned for disse (og «Dagbok»). */
export const FIT_TYPES = new Set(["strength_training", "indoor_cardio", "flexibility_training", "training", "mobility", "yoga", "other", "generic"]);

type App = "treningslogg" | "dagbok";
export type DagbokEvent = { kind: string; value: number; time: number; text?: string };
export type FitInfo =
  | { app: "treningslogg"; sport: string; minutes: number; exercises: { name: string; min: number }[] }
  | { app: "dagbok"; events: DagbokEvent[] };

const hex = (bytes: unknown): string => (Array.isArray(bytes) ? bytes.map((b) => Number(b).toString(16).padStart(2, "0")).join("") : "");

/** Les en FIT-fil fra klokkeappene. Gir null hvis fila ikke kommer fra dem. */
export function parseFit(data: Uint8Array): FitInfo | null {
  let messages: Record<string, any[]>;
  try {
    ({ messages } = new Decoder(Stream.fromByteArray(data)).read({ convertDateTimesToDates: true }) as any);
  } catch {
    return null;
  }
  // Appene kjennes igjen på feltnavnene. Klokka skriver app-id-en som bare nuller for
  // apper som er lagt inn selv (ikke fra Connect IQ Store), så den kan ikke brukes alene.
  const ours = new Map<number, App>();
  for (const m of messages.developerDataIdMesgs ?? []) {
    const app = APPS[hex(m.applicationId)];
    if (app) ours.set(m.developerDataIndex, app);
  }
  const descriptions = messages.fieldDescriptionMesgs ?? [];
  for (const d of descriptions) {
    const app = FIELD_APPS[d.fieldName];
    if (app && !ours.has(d.developerDataIndex)) ours.set(d.developerDataIndex, app);
  }
  if (!ours.size) return null;
  const app = ours.values().next().value as App;
  const names = new Map<string, string>();
  descriptions.forEach((d, i) => { if (ours.has(d.developerDataIndex)) names.set(String(d.key ?? i), d.fieldName); });
  const dev = (msg: any, field: string): any => {
    for (const [k, v] of Object.entries(msg?.developerFields ?? {})) if (names.get(k) === field) return v;
    return undefined;
  };

  const session = (messages.sessionMesgs ?? [])[0] ?? {};
  if (app === "dagbok") return { app, events: dagbokEvents(String(dev(session, "hendelser") ?? ""), session.startTime) };

  const listed = String(dev(session, "ovelser") ?? "").split(",").map((n) => n.trim()).filter(Boolean);
  const exercises = new Map<string, number>();
  const add = (name: string, s: number) => exercises.set(name, (exercises.get(name) ?? 0) + s);
  // Hvert sekund (record) har «ovelse_nr», 1 = første navn i «ovelser». Tiden er avstanden
  // til neste record, maks 5 s, så pauser ikke telles med.
  const records = (messages.recordMesgs ?? []).filter((r) => r.timestamp);
  for (let i = 0; i + 1 < records.length; i++) {
    const nr = dev(records[i], "ovelse_nr");
    if (!nr) continue;
    const name = nr <= listed.length ? listed[nr - 1] : `Øvelse ${nr}`;
    add(name, Math.min((records[i + 1].timestamp.getTime() - records[i].timestamp.getTime()) / 1000, 5));
  }
  // Første versjon: én runde (lap) per øvelse, med navnet i «ovelse».
  for (const lap of messages.lapMesgs ?? []) {
    const name = String(dev(lap, "ovelse") ?? "").trim();
    if (name) add(name, Number(lap.totalTimerTime ?? 0));
  }
  for (const name of listed) if (!exercises.has(name)) exercises.set(name, 0);
  const sport = session.subSport ?? session.sport;
  return {
    app,
    sport: sport != null ? snake(String(sport)) : "",
    minutes: pyRound(Number(session.totalTimerTime ?? 0) / 60),
    exercises: [...exercises].map(([name, s]) => ({ name, min: pyRound(s / 60) })),
  };
}

// ---------- Treningslogg ----------

const SPORT_LABEL: Record<string, string> = { strength_training: "Styrke", flexibility_training: "Mobilitet", cardio_training: "Kondisjon inne" };

export type FitFile = { id: string; info: FitInfo | null };
export type Activity = { id: number | string; date: string; name: string; type: string; min: number | null; km: number | null; load: number | null; aerobicTE: number | null; dagbok?: boolean };

/** Økter fra Treningslogg blir hendelser i kategori trening (skrivebeskyttet). */
export function watchEvents(activities: Activity[], fits: FitFile[]): Event[] {
  const byId = new Map(activities.map((a) => [String(a.id), a]));
  const out: Event[] = [];
  for (const { id, info } of fits) {
    const act = byId.get(id);
    if (!act || !info || info.app !== "treningslogg") continue;
    let label = `${SPORT_LABEL[info.sport] ?? "Trening"} ${info.minutes} min`;
    if (info.exercises.length) label += ": " + info.exercises.map((e) => e.name).join(", ");
    out.push({ start: act.date, end: act.date, category: "trening", label, watch: true, activityId: act.id as number, exercises: info.exercises });
  }
  return out;
}

// ---------- Dagbok ----------

const DAGBOK_CODES: Record<string, string> = { h: "headache", t: "fatigue", a: "alcohol", v: "wakeup", r: "travel", e: "event" };
// Reise: verdien er kategori × 100 + antall dager (samme som klokke/dagbok/source/Hendelser.mc).
const TRAVEL_KINDS: Record<number, string> = { 1: "Hytta", 2: "Familie", 3: "Hotell", 4: "Annet" };

function dagbokEvents(text: string, start: unknown): DagbokEvent[] {
  if (!(start instanceof Date)) return [];
  const out: DagbokEvent[] = [];
  // Med egen beskrivelse er det én hendelse, og beskrivelsen kan inneholde komma.
  const own = text.trim().match(/^([a-z])(\d+)-(\d+):([\s\S]*)$/);
  if (own) {
    if (!DAGBOK_CODES[own[1]]) return [];
    const label = own[4].trim();
    out.push({ kind: DAGBOK_CODES[own[1]], value: Number(own[2]), time: start.getTime() - Number(own[3]) * 60_000, ...(label ? { text: label } : {}) });
    return out;
  }
  for (const part of text.split(",")) {
    const m = part.trim().match(/^([a-z])(\d+)-(\d+)$/);
    if (!m || !DAGBOK_CODES[m[1]]) continue;
    out.push({ kind: DAGBOK_CODES[m[1]], value: Number(m[2]), time: start.getTime() - Number(m[3]) * 60_000 });
  }
  return out;
}

/** Hendelser fra Dagbok-aktiviteter som fortsatt finnes i Garmin Connect (`keep`), sortert på tid. */
export function allDagbokEvents(fits: FitFile[], keep?: Set<string>): DagbokEvent[] {
  const events: DagbokEvent[] = [];
  for (const { id, info } of fits) {
    if (keep && !keep.has(id)) continue;
    if (info?.app === "dagbok") events.push(...info.events);
  }
  return events.sort((a, b) => a.time - b.time);
}

export const dagbokIds = (fits: FitFile[]): Set<string> => new Set(fits.filter((f) => f.info?.app === "dagbok").map((f) => f.id));

/** Reiser (kategori «reise») og egne hendelser (kategori «annet», én dag) fra Dagbok. */
export function dagbokCalendar(fits: FitFile[], keep?: Set<string>): Event[] {
  const out: Event[] = [];
  for (const e of allDagbokEvents(fits, keep)) {
    if (e.kind === "event") {
      const day = osloDate(e.time);
      out.push({ start: day, end: day, category: "annet", label: e.text ?? "Hendelse", watch: true });
      continue;
    }
    if (e.kind !== "travel") continue;
    const kind = Math.floor(e.value / 100), n = e.value % 100;
    const start = osloDate(e.time);
    out.push({
      start, end: addDays(start, Math.max(n, 1) - 1), category: "reise",
      label: `${e.text ?? TRAVEL_KINDS[kind] ?? "Reise"} (${n} ${n === 1 ? "dag" : "dager"})`, watch: true,
    });
  }
  return out;
}

/** Datoen for en veggklokketid i Oslo forskjøvet med timer. */
const shiftedDate = (ms: number, hours: number): string => new Date(osloWall(ms) + hours * 3_600_000).toISOString().slice(0, 10);

/**
 * Dagsverdier fra Dagbok:
 * hodepine og trøtthet er høyeste nivå den kalenderdagen; alkohol og oppvåkninger legges
 * på datoen natta slutter. Fra første registrering fylles manglende dager med 0.
 */
export function dagbokFields(fits: FitFile[], lastDay: string | null, keep?: Set<string>): Map<string, Record<string, number>> {
  const days = new Map<string, Record<string, number>>();
  const events = allDagbokEvents(fits, keep);
  if (!events.length) return days;
  const add = (d: string, key: string, value: number, how: "max" | "sum") => {
    const f = days.get(d) ?? {};
    days.set(d, f);
    f[key] = how === "max" ? Math.max(f[key] ?? 0, value) : (f[key] ?? 0) + value;
  };
  for (const e of events) {
    if (e.kind === "headache" || e.kind === "fatigue") add(osloDate(e.time), e.kind, e.value, "max");
    else if (e.kind === "alcohol") add(addDays(shiftedDate(e.time, -6), 1), "alcohol", e.value, "sum");
    else if (e.kind === "wakeup") add(shiftedDate(e.time, 6), "wakeups", 1, "sum");
  }
  const dates = [...days.keys()].sort();
  const last = lastDay && lastDay > dates.at(-1)! ? lastDay : dates.at(-1)!;
  for (let d = dates[0]; d <= last; d = addDays(d, 1)) {
    const f = days.get(d) ?? {};
    days.set(d, f);
    for (const k of ["headache", "fatigue", "alcohol", "wakeups"]) f[k] ??= 0;
  }
  return days;
}
