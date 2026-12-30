// Datatester: bygg rådataene i tests/fixtures/raw og sjekk JSON-filene som nettsiden leser.
//
// Første test sammenligner hele resultatet med fasiten i tests/expected/. Resten sjekker
// enkeltregler med navn, slik at det er lett å se hva som er galt og hva regelen er.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { build, EXPECTED, FIXTURES, TMP } from "../support/impl.ts";

type Day = Record<string, number | string | boolean | undefined> & { date: string };
type Event = { start: string; end: string; category: string; label: string; watch?: boolean; activityId?: number; exercises?: { name: string; min: number }[] };

const OUT = path.join(TMP, "data-out");
const read = (dir: string, name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf-8"));
let daily: Day[], events: Event[], activities: Record<string, unknown>[], meta: Record<string, unknown>;
const day = (d: string) => daily.find((x) => x.date === d)!;

test.beforeAll(() => {
  fs.rmSync(OUT, { recursive: true, force: true });
  build({ raw: path.join(FIXTURES, "raw"), out: OUT, events: path.join(FIXTURES, "events.csv") });
  daily = read(OUT, "daily.json");
  events = read(OUT, "events.json");
  activities = read(OUT, "activities.json");
  meta = read(OUT, "meta.json");
});

test.describe("fasit", () => {
  for (const name of ["daily.json", "activities.json", "events.json"]) {
    test(`${name} er lik tests/expected/${name}`, () => {
      expect(read(OUT, name)).toEqual(read(EXPECTED, name));
    });
  }

  test("meta.json har periode og er ikke demo", () => {
    expect(meta).toMatchObject({ from: "2026-01-01", to: "2026-04-30", demo: false });
    expect(Date.parse(String(meta.built))).not.toBeNaN();
  });
});

test.describe("daily.json", () => {
  test("én rad per dag, sortert, uten hull", () => {
    expect(daily).toHaveLength(120);
    expect(daily[0].date).toBe("2026-01-01");
    expect(daily.at(-1)!.date).toBe("2026-04-30");
    const dates = daily.map((d) => d.date);
    expect([...dates].sort()).toEqual(dates);
  });

  test("søvn: timer med to desimaler, innsovning som timer fra midnatt", () => {
    const d = day("2026-01-01");
    // sleepTimeSeconds 26 000 s = 7,22 t; innsovning 22:30 kvelden før = −1,5.
    expect(d).toMatchObject({ sleepH: 7.22, deepH: 0.72, remH: 1.48, awakeH: 0.63, bedH: -1.5, sleepScore: 83 });
    expect(d).toMatchObject({ awakeCount: 0, spo2: 96, spo2Low: 92, resp: 15 });
  });

  test("hvilepuls, stress og Body Battery fra døgnsammendraget", () => {
    expect(day("2026-01-01")).toMatchObject({ rhr: 55, stress: 25, bbHigh: 73, bbLow: 14, steps: 8280 });
  });

  test("HRV med Garmins baseline og status", () => {
    expect(day("2026-01-01")).toMatchObject({ hrv: 31, hrvWeekly: 31, hrvLow: 29, hrvHigh: 40, hrvStatus: "BALANCED" });
  });

  test("manglende HRV-netter regnes ut fra 7-dagers snittet og merkes hrvEst", () => {
    const est = daily.filter((d) => d.hrvEst).map((d) => d.date);
    expect(est).toEqual(["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04"]);
    // v(d) = v(d+7) − 7·(W(d+7) − W(d+6))
    for (const d of est) {
      const i = daily.findIndex((x) => x.date === d);
      const a = daily[i + 7], b = daily[i + 6];
      expect(day(d).hrv).toBe(Math.round(Number(a.hrv) - 7 * (Number(a.hrvWeekly) - Number(b.hrvWeekly))));
    }
    expect(day("2026-01-31").hrvEst).toBeUndefined();
  });

  test("trening per dag: sum av belastning og minutter, uten Dagbok", () => {
    expect(day("2026-01-01")).toMatchObject({ load: 63, activeMin: 50 });
    expect(day("2026-02-10")).toMatchObject({ load: 35, activeMin: 10 }); // bare Treningslogg-økta
    expect(day("2026-02-14").load).toBeUndefined(); // bare Dagbok-aktiviteter den dagen
  });

  test("sykdomsperioden har lav HRV, høy hvilepuls og høy pust", () => {
    const sick = daily.filter((d) => d.date >= "2026-03-05" && d.date <= "2026-03-12");
    const before = daily.filter((d) => d.date >= "2026-02-20" && d.date < "2026-03-05");
    const avg = (rows: Day[], k: string) => rows.reduce((s, r) => s + Number(r[k]), 0) / rows.length;
    expect(avg(sick, "hrv")).toBeLessThan(avg(before, "hrv") - 6);
    expect(avg(sick, "rhr")).toBeGreaterThan(avg(before, "rhr") + 5);
    expect(avg(sick, "resp")).toBeGreaterThan(avg(before, "resp") + 2);
  });
});

test.describe("Dagbok (klokkeappen)", () => {
  test("verdiene starter første dag med registrering og fylles med 0 til siste dag", () => {
    expect(day("2026-02-13").alcohol).toBeUndefined();
    for (const d of daily.filter((x) => x.date >= "2026-02-14")) {
      for (const k of ["alcohol", "wakeups", "headache", "fatigue"]) expect(typeof d[k], `${d.date} ${k}`).toBe("number");
    }
  });

  test("alkohol fra kl. 06 til midnatt teller for natta etter", () => {
    expect(day("2026-02-14").alcohol).toBe(3); // drukket 21:00 13.2.
    expect(day("2026-02-26").alcohol).toBe(0);
    expect(day("2026-04-26").alcohol).toBe(2); // gammelt format, 21:00 25.4.
  });

  test("oppvåkninger etter kl. 18 teller for neste dato", () => {
    expect(day("2026-02-14").wakeups).toBe(1); // 03:10
    expect(day("2026-02-15").wakeups).toBe(0);
    expect(day("2026-02-16").wakeups).toBe(1); // 23:40 15.2.
  });

  test("hodepine og trøtthet er høyeste nivå den kalenderdagen", () => {
    expect(day("2026-02-15").headache).toBe(2); // middels kl. 10, lett kl. 18
    expect(day("2026-02-20").fatigue).toBe(3);
    expect(day("2026-04-25").headache).toBe(1);
  });

  test("hendelser fra aktiviteter som er slettet i Garmin Connect telles ikke", () => {
    expect(day("2026-02-18").headache).toBe(0); // 900099 finnes bare som FIT-fil
  });

  test("reise blir en hendelse over antall dager", () => {
    expect(events).toContainEqual({ start: "2026-03-19", end: "2026-03-21", category: "reise", label: "Hytta (3 dager)", watch: true });
  });

  test("reise med egen beskrivelse (Reise → Annet) bruker beskrivelsen", () => {
    expect(events).toContainEqual({ start: "2026-04-02", end: "2026-04-03", category: "reise", label: "Bryllup, Ålesund (2 dager)", watch: true });
    expect(events).toContainEqual({ start: "2026-03-07", end: "2026-03-07", category: "annet", label: "Ny sykkel", watch: true });
  });

  test("Dagbok-aktivitetene holdes utenfor activities.json", () => {
    expect(activities.some((a) => Number(a.id) >= 900000)).toBe(false);
  });
});

test.describe("Treningslogg (klokkeappen)", () => {
  test("økta blir en treningshendelse med tid per øvelse (pauser telles ikke)", () => {
    expect(events).toContainEqual({
      start: "2026-02-10", end: "2026-02-10", category: "trening", label: "Styrke 10 min: Roing, Knebøy",
      watch: true, activityId: 800001, exercises: [{ name: "Roing", min: 4 }, { name: "Knebøy", min: 5 }],
    });
  });

  test("appen kjennes igjen på feltnavn når klokka skriver app-id som nuller", () => {
    const e = events.find((x) => x.activityId === 800002);
    expect(e?.label).toBe("Kondisjon inne 7 min: Sykkel, Hengende beinhev");
  });

  test("økter uten appfelt blir ikke hendelser", () => {
    expect(events.some((x) => x.activityId === 800003)).toBe(false);
    expect(activities.find((a) => a.id === 800003)).toMatchObject({ name: "Yoga", type: "yoga", min: 30 });
  });
});

test.describe("activities.json", () => {
  test("felter og sortering", () => {
    expect(activities).toHaveLength(40);
    expect(activities[0]).toEqual({ id: 700000, date: "2026-01-01", name: "Løping", type: "running", min: 50, km: 8.3, load: 63, aerobicTE: 2.8 });
    const dates = activities.map((a) => String(a.date));
    expect([...dates].sort()).toEqual(dates);
  });
});

test.describe("skjermtid", () => {
  test("dagssum i minutter per enhet, uten første og siste dag", () => {
    expect(day("2026-04-20").phoneMin).toBeUndefined();
    expect(day("2026-04-25").phoneMin).toBeUndefined();
    // iPhone: 40 + 25 + 60 + 10 min (kartet i bilen telles ikke). Mac: 90 + 120 + 30.
    expect(day("2026-04-21")).toMatchObject({ phoneMin: 135, macMin: 240 });
  });

  test("kveldsbruk fra 21:30 til innsovning (overlapp én gang) og skjermfri tid før søvn", () => {
    expect(day("2026-04-21")).toMatchObject({ screenEveMin: 55, screenGapMin: 20 });
  });
});

test.describe("events.json fra events.csv", () => {
  test("kommentarer hoppes over, tom slutt = start, kategori med små bokstaver, sitattegn", () => {
    expect(events.slice(0, 3)).toEqual([
      { start: "2026-01-15", end: "2026-01-15", category: "jobb", label: "Prosjektstart" },
      { start: "2026-03-05", end: "2026-03-12", category: "sykdom", label: "Influensa" },
      { start: "2026-04-10", end: "2026-04-14", category: "ferie", label: "Påske, på fjellet" },
    ]);
  });
});
