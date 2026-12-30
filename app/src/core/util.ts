// Små hjelpere. Avrunding og sortering følger Pythons regler fordi den første versjonen
// var skrevet i Python og fasiten i tests/expected/ ble laget med den.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Rec = Record<string, any>;

/** Pythons round(): halv til partall for heltall, korrekt avrundet desimal ellers. */
export function pyRound(v: number, nd = 0): number {
  if (nd > 0) {
    const r = Number(v.toFixed(nd));
    return Object.is(r, -0) ? 0 : r;
  }
  const f = Math.floor(v), diff = v - f;
  const r = diff > 0.5 ? f + 1 : diff < 0.5 ? f : (f % 2 === 0 ? f : f + 1);
  return Object.is(r, -0) ? 0 : r;
}

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// ---------- Datoer ----------
// Kalenderdatoer er strenger «ÅÅÅÅ-MM-DD». Regning skjer i UTC-dager, så sommertid ikke
// påvirker antall dager.
const DAY_MS = 86_400_000;
export const dayNumber = (d: string): number => Date.parse(`${d}T00:00:00Z`) / DAY_MS;
export const fromDayNumber = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (d: string, n: number): string => fromDayNumber(dayNumber(d) + n);

// ---------- Europe/Oslo ----------
export const TZ = "Europe/Oslo";
const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** Veggklokke i Oslo for et tidspunkt (ms siden 1970), som «naiv» UTC-ms. */
export function osloWall(ms: number): number {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) + (ms % 1000 + 1000) % 1000;
}

/** Datoen i Oslo for et tidspunkt. */
export const osloDate = (ms: number): string => new Date(osloWall(ms)).toISOString().slice(0, 10);

/** Tidspunktet for en veggklokketid i Oslo (som Pythons datetime.combine(d, t, TZ)). */
export function osloInstant(date: string, h = 0, m = 0): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + (h * 60 + m) * 60_000;
  let guess = wall;
  for (let i = 0; i < 3; i++) guess = wall - (osloWall(guess) - guess);
  return guess;
}

/** camelCase → snake_case («strengthTraining» → «strength_training»), som i Python-SDK-en. */
export const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Sorter strenger på kodepunkt, som Pythons sorted(). */
export const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
