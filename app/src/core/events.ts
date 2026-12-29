// Hendelser fra events.csv: «start,slutt,kategori,beskrivelse». Linjer som starter med # er
// kommentarer. Tom slutt betyr samme dag som start.

export type Event = {
  start: string;
  end: string;
  category: string;
  label: string;
  watch?: boolean;
  demo?: boolean;
  activityId?: number;
  exercises?: { name: string; min: number }[];
};

export const CATEGORIES = ["trening", "jobb", "liv", "sykdom", "reise", "ferie", "familie", "annet"] as const;
const FIELDS = ["start", "slutt", "kategori", "beskrivelse"];

/** Én CSV-linje → felter (sitattegn og "" som escape, som Pythons csv-modul). */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && cur === "") quoted = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export function parseEventsCsv(text: string): Event[] {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim() && !l.trimStart().startsWith("#"));
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]);
  const out: Event[] = [];
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const row: Record<string, string> = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
    const start = (row.start ?? "").trim();
    if (!start) continue;
    out.push({
      start,
      end: (row.slutt ?? "").trim() || start,
      category: ((row.kategori ?? "").trim() || "annet").toLowerCase(),
      label: (row.beskrivelse ?? "").trim(),
    });
  }
  return out;
}

const quote = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Hendelser → CSV, sortert. `header` er kommentarlinjene som skal stå øverst. */
export function toEventsCsv(events: Event[], header: string[] = []): string {
  const rows = [...events].sort((a, b) => (a.start + a.end + a.label < b.start + b.end + b.label ? -1 : 1));
  const lines = [...header, FIELDS.join(",")];
  for (const e of rows) lines.push([e.start, e.end === e.start ? "" : e.end, e.category, e.label].map(quote).join(","));
  return lines.join("\n") + "\n";
}

/** Kommentarlinjene øverst i en events.csv. */
export const csvHeader = (text: string): string[] => {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) { if (!l.trimStart().startsWith("#")) break; out.push(l); }
  return out;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string): boolean => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Rens og valider hendelser fra brukeren. Kaster Error med forklaring. */
export function cleanEvents(input: unknown): Event[] {
  if (!Array.isArray(input)) throw new Error("Forventet en liste med hendelser");
  return input.map((raw, i) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const start = String(e.start ?? "").trim();
    let end = String(e.end ?? "").trim() || start;
    const label = String(e.label || "").trim().replace(/\n/g, " ");
    let category = String(e.category || "annet").trim().toLowerCase();
    if (!validDate(start) || !validDate(end)) throw new Error(`Hendelse ${i + 1}: ugyldig dato`);
    if (!label) throw new Error(`Hendelse ${i + 1}: beskrivelse mangler`);
    if (!(CATEGORIES as readonly string[]).includes(category)) category = "annet";
    let s = start;
    if (end < s) [s, end] = [end, s];
    return { start: s, end, category, label: label.slice(0, 200) };
  });
}
