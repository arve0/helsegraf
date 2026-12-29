// Syntetiske rådata i samme form som Garmin-API-et, for å prøve appen uten nøkkel.
// Samme oppskrift som garmin_graf/demo.py (men egen tilfeldig tallgenerator, så tallene er
// ikke identiske). Innplantede perioder: prosjektinnspurt, forkjølelse, ferie,
// maratonblokk og flytting, så periodeanalysen har noe å finne.
import type { RawData } from "./build.ts";
import { addDays, dayNumber } from "./util.ts";

/** Liten deterministisk generator (mulberry32) med normalfordeling (Box–Muller). */
function rng(seed: number) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = (mu: number, sigma: number) => mu + sigma * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const uniform = (lo: number, hi: number) => lo + (hi - lo) * random();
  return { random, gauss, uniform, choice: <T>(xs: T[]) => xs[Math.floor(random() * xs.length)] };
}

const PLANS: [number, number, number, number][] = [
  [60, 75, -0.6, 1.0], // prosjektinnspurt
  [140, 148, -1.0, 0.0], // forkjølelse
  [200, 221, 0.7, 0.6], // sommerferie
  [300, 342, -0.2, 1.8], // maratonblokk
  [343, 346, -0.6, 0.0], // maraton + restitusjon
  [420, 470, -0.5, 0.8], // flytting / småbarn
  [560, 580, 0.6, 1.0], // ferie
];

const effects = (n: number): [number, number] => {
  for (const [a, b, eff, train] of PLANS) if (a <= n && n <= b) return [eff, train];
  return [0, 1];
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Demodata som slutter `today`, og hendelsene som CSV. */
export function demoData(today: string, days = 730, seed = 42): { raw: RawData; eventsCsv: string } {
  const r = rng(seed);
  const start = addDays(today, -(days - 1));
  const hrv: unknown[] = [], sleep: unknown[] = [], stress: unknown[] = [], bb: unknown[] = [], summ: unknown[] = [], acts: unknown[] = [];
  let state = 0;
  const hist: number[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(start, i);
    const [eff, train] = effects(i);
    state = 0.8 * state + 0.2 * eff + r.gauss(0, 0.08); // treg respons
    const season = 0.15 * Math.sin((2 * Math.PI * i) / 365);
    const h = 52 + 9 * state + 3 * season + r.gauss(0, 4);
    hist.push(h);
    const week = hist.slice(-7), avg = week.reduce((s, x) => s + x, 0) / week.length;
    hrv.push({
      calendarDate: d, weeklyAvg: Math.round(avg), lastNightAvg: Math.round(h),
      baseline: { balancedLow: 46, balancedUpper: 60 },
      status: avg >= 46 && avg <= 60 ? "BALANCED" : h < 46 ? "LOW" : "UNBALANCED",
    });
    const wkend = [0, 6].includes(new Date(dayNumber(d) * 86_400_000).getUTCDay());
    const score = clamp(76 + 14 * state + (wkend ? 4 : 0) + r.gauss(0, 7), 20, 98);
    const secs = Math.max(4, 7.3 + 0.6 * state + (wkend ? 0.6 : 0) + r.gauss(0, 0.6)) * 3600;
    sleep.push({
      calendarDate: d, sleepTimeSeconds: Math.round(secs), deepSleepSeconds: Math.round(secs * (0.17 + 0.03 * state)),
      remSleepSeconds: Math.round(secs * 0.22), awakeSleepSeconds: Math.round(r.uniform(600, 2400) - 600 * state),
      sleepScores: { overall: { value: Math.round(score) } },
    });
    stress.push({ calendarDate: d, values: { overallStressLevel: Math.round(clamp(30 - 12 * state + r.gauss(0, 5), 8, 80)) } });
    const hi = clamp(78 + 18 * state + r.gauss(0, 7), 20, 100);
    bb.push({ date: d, charged: Math.round(hi - 15), drained: Math.round(hi - 10), bodyBatteryHighestValue: Math.round(hi), bodyBatteryLowestValue: Math.round(Math.max(5, hi - 60)) });
    summ.push({ calendarDate: d, restingHeartRate: Math.round(46 - 4 * state + r.gauss(0, 1.2)), totalSteps: Math.round(Math.max(1500, r.gauss(9000, 3000))) });
    // Trening: ca. 4–5 økter i uka, mer i treningsblokker.
    if (train > 0 && r.random() < Math.min(0.95, 0.6 * train)) {
      const kind = r.choice(["running", "running", "running", "cycling", "strength_training"]);
      const mins = r.uniform(30, 70) * (train > 1.5 && wkend ? 1.3 : 1);
      acts.push({
        activityId: 10_000_000_000 + i,
        activityName: { running: "Løping", cycling: "Sykling", strength_training: "Styrke" }[kind],
        startTimeLocal: `${d} 17:30:00`,
        activityType: { typeKey: kind },
        duration: mins * 60,
        distance: mins * (kind === "running" ? 180 : kind === "cycling" ? 450 : 0),
        activityTrainingLoad: mins * r.uniform(1.2, 2.4) * (train > 1.5 ? 1.2 : 1),
        aerobicTrainingEffect: Math.round(r.uniform(2, 4.2) * 10) / 10,
      });
    }
  }
  const ev = (a: number, b: number, cat: string, text: string) => `${addDays(start, a)},${addDays(start, b)},${cat},${text}`;
  const eventsCsv = [
    "start,slutt,kategori,beskrivelse",
    ev(60, 75, "jobb", "Prosjektinnspurt (demo)"),
    ev(140, 147, "sykdom", "Forkjølelse (demo)"),
    ev(200, 221, "liv", "Sommerferie (demo)"),
    ev(300, 342, "trening", "Maratonblokk (demo)"),
    ev(343, 343, "trening", "Maraton (demo)"),
    ev(420, 470, "liv", "Flytting (demo)"),
    ev(560, 580, "reise", "Ferietur (demo)"),
  ].join("\n") + "\n";
  return {
    raw: { json: { hrv: [{ hrvSummaries: hrv }], sleep: [sleep], stress: [stress], body_battery: [bb], summaries: [{ data: summ }], activities: [acts] }, fits: [] },
    eventsCsv,
  };
}
