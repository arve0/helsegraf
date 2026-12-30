// Grensesnittet: grafer, perioder, korrelasjon og hendelser. Samme kode som site/app.js,
// men som modul: start(backend) får dataene og lagringen av hendelser fra main.ts.
//
// backend = {
//   load():   Promise<{daily, activities, events, meta}>
//   events?:  { name, mode (HTML), load(): Promise<Event[]>, save(events): Promise<Event[]> }
//             – finnes når hendelser kan lagres permanent (appen); ellers lagres nye
//             hendelser bare i nettleseren (localStorage), som på GitHub Pages.
//   emptyHtml: tekst når det ikke finnes data
// }
let backend = null;

// ---------- Konfigurasjon ----------
// Forklaring i ⓘ-boksen for nivågrafene fra Dagbok.
function levelInfo(name, levels) {
  const rows = levels.map(([v, l, d]) => `<tr><td class="num">${v}</td><td>${l}</td><td>${d}</td></tr>`).join("");
  return {
    title: `${name}: høyeste nivå per dag`,
    html: `<p>Registreres med <b>Dagbok</b>-appen på klokka. Grafen viser det <b>høyeste nivået</b> du registrerte hver dag, ikke snitt eller sum: registrerer du «Lett» om morgenen og «Sterk» om ettermiddagen, får dagen 3.</p>
  <table class="info-table"><thead><tr><th class="num">Verdi</th><th>Nivå</th><th>Beskrivelse</th></tr></thead><tbody>${rows}</tbody></table>
  <p>Dager uten registrering får 0, men bare fra og med første gang du registrerte noe i Dagbok. Før det er verdien ukjent. Det forutsetter at du registrerer hver gang.</p>`,
  };
}

const METRICS = [
  { key: "hrv", label: "HRV (natt)", unit: "ms", dir: 1, score: true, band: ["hrvLow", "hrvHigh"], dec: 0 },
  { key: "sleepScore", label: "Søvnscore", unit: "", dir: 1, score: true, dec: 0 },
  { key: "sleepH", label: "Søvntid", unit: "t", dir: 1, score: false, dec: 1 },
  { key: "deepMin", label: "Dyp søvn", unit: "min", dir: 1, score: false, dec: 0 },
  { key: "remMin", label: "REM-søvn", unit: "min", dir: 1, score: false, dec: 0 },
  { key: "awakeCount", label: "Oppvåkninger (klokka)", unit: "", dir: -1, score: false, bars: true, dec: 0, optional: true },
  { key: "spo2", label: "Oksygen (SpO2) natt", short: "SpO2", unit: "%", dir: 1, score: false, dec: 0, optional: true },
  { key: "spo2Low", label: "Oksygen (SpO2) laveste", short: "SpO2 laveste", unit: "%", dir: 1, score: false, dec: 0, optional: true },
  { key: "resp", label: "Pust natt", short: "Pust", unit: "/min", dir: 0, score: false, dec: 1, optional: true },
  { key: "bedDev", label: "Leggetid (avvik fra normal)", short: "Leggetid", unit: "t", dir: 0, score: false, dec: 1, signed: true, zero: true,
    hover: (d) => d.bedH != null ? ` (sovnet ${clock(d.bedH)})` : "" },
  { key: "rhr", label: "Hvilepuls", unit: "bpm", dir: -1, score: true, dec: 0 },
  { key: "stress", label: "Stress", unit: "", dir: -1, score: true, dec: 0 },
  { key: "bbHigh", label: "Body Battery maks", unit: "", dir: 1, score: true, dec: 0 },
  // Skjermtid fra iPhone og Mac (app/skjermtid). Vises bare når det finnes data.
  { key: "phoneH", label: "Skjermtid iPhone", unit: "t", dir: -1, score: false, dec: 1, optional: true },
  { key: "macH", label: "Skjermtid Mac", unit: "t", dir: -1, score: false, dec: 1, optional: true },
  { key: "screenEveH", label: "Skjerm etter kl. 21:30", unit: "t", dir: -1, score: false, dec: 1, optional: true },
  { key: "screenGapMin", label: "Skjermfri før søvn", unit: "min", dir: 1, score: false, dec: 0, optional: true },
  // Dagbok fra klokka (klokke/dagbok). Vises bare når det finnes registreringer.
  { key: "alcohol", label: "Alkohol før natta", unit: "enh.", dir: -1, score: false, bars: true, dec: 0, optional: true },
  { key: "wakeups", label: "Registrerte oppvåkninger", unit: "", dir: -1, score: false, bars: true, dec: 0, optional: true },
  { key: "headache", label: "Hodepine (høyeste nivå per dag)", short: "Hodepine", unit: "", dir: -1, score: false, bars: true, dec: 0, optional: true,
    info: levelInfo("Hodepine", [
      [1, "Lett", "merkes, men hindrer deg ikke"],
      [2, "Middels", "forstyrrer, vanskelig å konsentrere seg"],
      [3, "Sterk", "må stoppe, hvile eller ta smertestillende"]]) },
  { key: "fatigue", label: "Trøtthet (høyeste nivå per dag)", short: "Trøtthet", unit: "", dir: -1, score: false, bars: true, dec: 0, optional: true,
    info: levelInfo("Trøtthet", [
      [1, "Litt trøtt", "litt tung, men fungerer som vanlig"],
      [2, "Trøtt", "merkbart sliten og tregere enn vanlig"],
      [3, "Veldig trøtt", "sliter med å holde fokus, vil sove"],
      [4, "Utslitt", "klarer nesten ingenting, må hvile"]]) },
  { key: "load", label: "Treningsbelastning", unit: "", dir: 0, score: false, bars: true, dec: 0 },
];

// Forklaringer i ⓘ-boksen for hver graf. «Datoen» er alltid dagen verdien vises på.
const info = (title, ...ps) => ({ title, html: ps.map((p) => `<p>${p}</p>`).join("") });
const INFO = {
  hrv: info("HRV (natt)",
    "Hjertefrekvensvariasjon: hvor mye tiden mellom hjerteslagene varierer, målt i millisekunder. Tallet er Garmins <b>snitt gjennom natta</b>, og høyere er stort sett bedre: det tyder på at kroppen er uthvilt og i ro.",
    "Det grå båndet er Garmins egen <b>baseline</b> (normalområdet ditt de siste ukene). Snitt av de siste 3 nettene under båndet gir varseltegnet «HRV under baseline».",
    "Åpne ringer er <b>estimerte netter</b>: når enkeltnetter mangler, regnes de ut fra Garmins 7-dagers snitt (typisk feil 2 ms). Datoen er morgenen du våknet. HRV er mest nyttig sammenlignet med deg selv, ikke med andre."),
  sleepScore: info("Søvnscore",
    "Garmins samlede vurdering av natta, 0–100. Den bygger på søvntid, fordelingen mellom dyp, lett og REM-søvn, oppvåkninger, stress og hvilepuls under søvn.",
    "Over 80 regnes som bra, under 60 som dårlig. Søvnscore under 60 minst 2 av de siste 3 nettene gir varseltegnet «Søvnscore under 60». Datoen er morgenen du våknet."),
  sleepH: info("Søvntid",
    "Hvor mange timer du sov, uten våkentid. Tallet kommer fra Garmins søvnregistrering (bevegelse og puls). Lurer på dagtid er ikke med.",
    "Voksne trenger typisk 7–9 timer. Datoen er morgenen du våknet."),
  deepMin: info("Dyp søvn",
    "Minutter med dyp søvn (N3), anslått av klokka fra puls, HRV og bevegelse. Dyp søvn er viktigst for fysisk restitusjon og kommer mest tidlig på natta.",
    "Vanlig er 13–23 % av søvntida, ofte 60–110 minutter. Klokka anslår søvnfasene grovere enn et søvnlaboratorium, så se på trender mer enn enkeltnetter."),
  remMin: info("REM-søvn",
    "Minutter med REM-søvn (drømmesøvn), anslått av klokka. REM er viktig for hukommelse og humør og kommer mest mot morgenen, så kort søvn eller tidlig vekking kutter mest REM.",
    "Vanlig er 20–25 % av søvntida, ofte 90–120 minutter. Alkohol om kvelden demper REM. Se på trender mer enn enkeltnetter."),
  awakeCount: info("Oppvåkninger (klokka)",
    "Garmins egen telling av våkenperioder per natt, anslått fra bevegelse og puls. Den registreres automatisk; korte oppvåkninger der du ligger stille blir trolig ikke med, og urolig søvn kan telles som våken.",
    "Fra august 2025. 3 eller flere oppvåkninger minst 2 av de siste 3 nettene gir varseltegnet «3+ oppvåkninger». Sammenlign gjerne med <i>Registrerte oppvåkninger</i> fra Dagbok."),
  spo2: info("Oksygen (SpO2) natt",
    "Snittet av oksygenmetningen i blodet gjennom natta, målt med lys fra baksiden av klokka (pulsoksymeter). Friske voksne ligger typisk på 95–100 %.",
    "Målingen fra håndleddet er mindre presis enn en fingersensor, og bevegelse, løs rem, kalde hender og å ligge på armen gir lavere tall. Se på trender. Forutsetter at Pulse Ox under søvn er slått på i klokka (fra august 2025)."),
  spo2Low: info("Oksygen (SpO2) laveste",
    "Laveste oksygenmetning klokka målte i løpet av natta. Korte dykk under 90 % er vanlig i målinger fra håndleddet og skyldes ofte at du ligger på armen eller beveger deg.",
    "Mange netter med lave verdier, særlig sammen med kraftig snorking, pustestopp som andre merker eller at du våkner og gisper, er verdt å nevne for en lege. Klokka kan ikke stille diagnoser."),
  resp: info("Pust natt",
    "Snitt antall åndedrag per minutt gjennom natta, anslått av klokka fra pulsen (HRV). Friske voksne har typisk 12–20 i hvile, og din egen verdi er som regel svært stabil.",
    "Forhøyet pust flere netter på rad, gjerne sammen med høy hvilepuls og lav HRV, er et vanlig tegn på sykdom. Minst 2 over normalen din minst 2 av de siste 3 nettene gir varseltegnet «Pust ≥ 2 over normalen». Alkohol og høy temperatur i soverommet kan også gi høyere tall."),
  bedDev: info("Leggetid (avvik fra normal)",
    "Hvor mange timer tidligere (−) eller senere (+) du sovnet enn normalt. Tidspunktet er når klokka mener du sovnet, ikke når du la deg. Hold over grafen for å se klokkeslettet.",
    "<b>Normal leggetid</b> er medianen av innsovningstidene i et vindu sentrert på dagen, like langt som «Snittvindu» (med 1 dag blir avviket alltid 0). Verdien vises på søvndatoen, altså morgenen du våknet.",
    "Tidlig leggetid gir ofte flere oppvåkninger, mest fordi natta blir lengre. Prøv korrelasjonsmodus mot <i>Oppvåkninger (klokka)</i>."),
  rhr: info("Hvilepuls",
    "Garmins hvilepuls: laveste 30-minutterssnitt i løpet av døgnet, som regel under søvn, i slag per minutt. Lavere er stort sett bedre.",
    "Forhøyet hvilepuls i flere dager er et vanlig tegn på sykdom, stress, alkohol eller for lite restitusjon. Snitt av de siste 3 dagene minst 5 slag over normalen din gir varseltegnet «Hvilepuls ≥ 5 over normalen»."),
  stress: info("Stress",
    "Garmins snittstress gjennom døgnet, 0–100, regnet ut fra HRV mens du er i ro. 0–25 er hvile, 26–50 lavt, 51–75 middels og over 75 høyt. Trening telles ikke.",
    "Tallet måler fysiologisk belastning, ikke hvordan du føler deg: sykdom, alkohol og koffein gir også høyt stress."),
  bbHigh: info("Body Battery maks",
    "Høyeste Body Battery i løpet av døgnet, 0–100. Garmin regner ut Body Battery fra HRV, stress, søvn og aktivitet, og det lades mest om natta.",
    "Toppen om morgenen viser hvor godt du ladet i natt. Ligger den lavt flere dager på rad, får du for lite restitusjon."),
  phoneH: info("Skjermtid iPhone",
    "Timer med en app i forgrunnen på iPhonen den dagen, lest fra macOS (<i>Del på tvers av enheter</i>). Låseskjerm og hjemskjerm telles ikke, og heller ikke apper som typisk brukes via CarPlay (kart, musikk, podkast).",
    "Første og siste dag med data er ufullstendige og vises ikke."),
  macH: info("Skjermtid Mac",
    "Timer med en app i forgrunnen på denne Macen den dagen. Innloggingsvindu og skjermsparer telles ikke.",
    "Første og siste dag med data er ufullstendige og vises ikke."),
  screenEveH: info("Skjerm etter kl. 21:30",
    "Bruk av iPhone eller Mac fra kl. 21:30 til du sovnet (tidspunktet fra klokka). Samtidig bruk telles én gang. Verdien vises på søvndatoen, altså morgenen etter.",
    "Skjermbruk sent på kvelden kan utsette innsovning og redusere søvnkvaliteten."),
  screenGapMin: info("Skjermfri før søvn",
    "Minutter fra du sist brukte iPhone eller Mac til du sovnet, ifølge klokka. Høyere er bedre; mange anbefaler minst 30–60 minutter. Verdien vises på søvndatoen."),
  alcohol: info("Alkohol før natta",
    "Enheter registrert i Dagbok-appen, summert per natt: alkohol fra kl. 06 til midnatt teller for natta etter, slik at verdien står på samme dato som søvnen og HRV-en den natta.",
    "Dager uten registrering får 0 fra første Dagbok-registrering. Prøv korrelasjonsmodus mot HRV (natt) eller Hvilepuls."),
  wakeups: info("Registrerte oppvåkninger",
    "Antall ganger du har registrert «Våknet» i Dagbok-appen. Registreringer etter kl. 18 teller for neste dato, slik at verdien står på samme dato som søvnen.",
    "Dager uten registrering får 0 fra første Dagbok-registrering. Sammenlign med <i>Oppvåkninger (klokka)</i> for å se om klokka fanger dem opp."),
  _events: info("Hendelser",
    "Livshendelser som kan forklare gode og dårlige perioder: sykdom, reiser, ferie, jobb og lignende. Båndene går gjennom alle grafene, så du ser hva som skjedde samtidig.",
    "Hendelsene kommer fra tre steder: <code>events.csv</code>, som du redigerer under «Hendelser» lenger ned (lokalt lagres endringene rett i fila, på GitHub Pages bare i nettleseren), øktene fra Treningslogg-appen og reiser registrert i Dagbok-appen på klokka.",
    "Fargen viser kategorien. Hold over et bånd for navn og datoer. Periodekortene lister hendelser i perioden og de 14 dagene før."),
  load: info("Treningsbelastning",
    "Sum av Garmins treningsbelastning (EPOC) for øktene den dagen, anslått ut fra pulsen. Dager uten økt får 0, men bare etter første registrerte økt.",
    "Belastning brukes ikke i helsescoren, men vises i periodekortene sammenlignet med normalen din. Dagbok-aktivitetene er holdt utenfor."),
};
for (const m of METRICS) if (!m.info && INFO[m.key]) m.info = INFO[m.key];

const CATS = {
  trening: "Trening", jobb: "Jobb", liv: "Liv", sykdom: "Sykdom", reise: "Reise", ferie: "Ferie", familie: "Familie", annet: "Annet",
};
const LS_EVENTS = "helsegraf:events";
const LS_SETTINGS = "helsegraf:settings";
// Før omdøpingen (30.12.2026) het nøklene garmin-graf:…; flytt dem én gang.
for (const k of [LS_EVENTS, LS_SETTINGS]) {
  try {
    const old = k.replace("helsegraf:", "garmin-graf:"), v = localStorage.getItem(old);
    if (v != null && localStorage.getItem(k) == null) localStorage.setItem(k, v);
    localStorage.removeItem(old);
  } catch { /* ignorer */ }
}
const DAY = 86400000;

// ---------- Hjelpere ----------
const $ = (s) => document.querySelector(s);
const nf = (d) => new Intl.NumberFormat("nb-NO", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 0) => (v == null || Number.isNaN(v) ? "–" : nf(d).format(v));
const signed = (v, d = 1) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + nf(d).format(Math.abs(v)));
const toDate = (s) => new Date(s + "T00:00:00Z");
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const dFmt = new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dShort = new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtDate = (s) => dFmt.format(toDate(s));
// Kort navn der det er trangt (avlesning, korrelasjon); grafens tittel bruker hele label.
const short = (m) => m.short || m.label;
// Timer fra midnatt (−1,25) som klokkeslett («22:45»).
const clock = (h) => { const m = Math.round((((h % 24) + 24) % 24) * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const lsGet = (k, fb) => { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignorer */ } };
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// ---------- Tilstand ----------
const state = {
  days: [],        // kontinuerlig dagsliste {date, t, ...metrikker}
  activities: [],
  api: false,        // true i appen, der hendelsene lagres permanent (backend.events)
  fileEvents: [],    // events.csv
  demoEvents: [],    // demohendelser (skrivebeskyttet)
  watchEvents: [],   // økter fra klokkeappen (skrivebeskyttet)
  localEvents: lsGet(LS_EVENTS, []), // lagret i nettleseren
  editing: null,     // {source, idx} når en hendelse redigeres
  meta: {},
  settings: Object.assign(
    { rangeDays: 365, threshold: 1.0, minLen: 5, smoothWindow: 7, baseline: "robust", useSigns: true, showGood: true, version: 3, scoreKeys: METRICS.filter((m) => m.score).map((m) => m.key) },
    lsGet(LS_SETTINGS, {}),
  ),
  analysis: null,
  view: { from: 0, to: 0 }, // indekser i state.days
  hover: null,
};
// Ny periodemetode (v2): normalen regnes uten dårlige dager, og terskelen betyr noe annet.
// Lagrede innstillinger fra før får derfor ny standard for referanse og terskel én gang.
if ((state.settings.version ?? 1) < 2) {
  Object.assign(state.settings, { baseline: "robust", threshold: 1.0, version: 2 });
  lsSet(LS_SETTINGS, state.settings);
}
// v3: gode perioder (snitt ≥ +terskel) vises igjen som standard.
if (state.settings.version < 3) {
  Object.assign(state.settings, { showGood: true, version: 3 });
  lsSet(LS_SETTINGS, state.settings);
}
const allEvents = () => [
  ...state.fileEvents.map((e, i) => ({ ...e, source: "fil", idx: i })),
  ...state.localEvents.map((e, i) => ({ ...e, source: "nettleser", idx: i })),
  ...state.demoEvents.map((e, i) => ({ ...e, source: "demo", idx: i })),
  ...state.watchEvents.map((e, i) => ({ ...e, source: "klokke", idx: i })),
].sort((a, b) => a.start.localeCompare(b.start));

// ---------- Analyse ----------
function robustStats(values) {
  if (values.length < 14) return null;
  const med = median(values);
  let spread = 1.4826 * median(values.map((v) => Math.abs(v - med)));
  if (!spread) {
    const m = mean(values);
    spread = Math.sqrt(mean(values.map((v) => (v - m) ** 2))) || 1;
  }
  return { med, spread };
}

// Varseltegn (forslag 6). Hvert tegn ser på de siste 3 nettene/dagene.
const SIGNS = {
  hrv: "HRV under baseline",
  rhr: "Hvilepuls ≥ 5 over normalen",
  sleep: "Søvnscore under 60",
  wake: "3+ oppvåkninger",
  resp: "Pust ≥ 2 over normalen",
};
const BASELINE_DAYS = 180;
const RHR_SIGN_BPM = 5;
const SLEEP_SIGN_SCORE = 60;
const RESP_SIGN = 2;         // åndedrag per minutt over normalen
const WAKE_SIGN_COUNT = 3;   // oppvåkninger (Garmins awakeCount) per natt

// Robust normal (median og spredning) per dag for én metrikk.
// mode "robust": de siste 180 dagene før dagen, uten dager i `excl` (dårlige dager).
// mode "global": hele datasettet, uten dager i `excl`.
function baselineSeries(key, mode, excl) {
  const { days } = state;
  const n = days.length;
  const ok = (j) => days[j][key] != null && !excl[j];
  const out = new Array(n).fill(null);
  if (mode === "global") {
    const st = robustStats(days.filter((_, j) => ok(j)).map((d) => d[key]));
    return out.fill(st);
  }
  // Oppstart: for de første dagene finnes ikke nok historikk; bruk de første 180 dagene
  // fra første dag med verdi (metrikker som pust og oppvåkninger starter senere enn resten).
  const startVals = [];
  const first = days.findIndex((d) => d[key] != null);
  for (let j = Math.max(0, first); first >= 0 && j < Math.min(n, first + BASELINE_DAYS); j++) if (ok(j)) startVals.push(days[j][key]);
  const startStats = robustStats(startVals);
  for (let i = 0; i < n; i++) {
    const w = [];
    for (let j = Math.max(0, i - BASELINE_DAYS); j < i; j++) if (ok(j)) w.push(days[j][key]);
    out[i] = w.length >= 30 ? robustStats(w) : startStats;
  }
  return out;
}

function computePass(excl) {
  const { days } = state;
  const { scoreKeys, baseline, threshold, smoothWindow, useSigns, showGood } = state.settings;
  const n = days.length;
  const all = METRICS.filter((m) => m.dir !== 0);
  const ref = {}, z = {};
  for (const m of all) {
    ref[m.key] = baselineSeries(m.key, baseline, excl);
    z[m.key] = days.map((d, i) => {
      const st = ref[m.key][i], v = d[m.key];
      return st && v != null ? Math.max(-3, Math.min(3, (m.dir * (v - st.med)) / st.spread)) : null;
    });
  }
  const metrics = all.filter((m) => scoreKeys.includes(m.key));
  const score = days.map((_, i) => {
    const vals = metrics.map((m) => z[m.key][i]).filter((v) => v != null);
    return vals.length >= 2 ? mean(vals) : null;
  });
  const smooth = rolling(score, smoothWindow);

  // Varseltegn per dag. Pust er ikke med i scoren (dir 0), men trenger en normal for tegnet.
  const respRef = baselineSeries("resp", baseline, excl);
  const last3 = (i, key) => [i - 2, i - 1, i].filter((j) => j >= 0 && days[j][key] != null).map((j) => days[j][key]);
  const signs = days.map((d, i) => {
    if (!useSigns) return [];
    const out = [];
    const h = last3(i, "hrv");
    if (h.length >= 2) {
      const low = d.hrvLow ?? (ref.hrv[i] ? ref.hrv[i].med - ref.hrv[i].spread : null);
      if (low != null && mean(h) < low) out.push("hrv");
    }
    const r = last3(i, "rhr");
    if (r.length >= 2 && ref.rhr[i] && mean(r) >= ref.rhr[i].med + RHR_SIGN_BPM) out.push("rhr");
    const sl = last3(i, "sleepScore");
    if (sl.length >= 2 && sl.filter((v) => v < SLEEP_SIGN_SCORE).length >= 2) out.push("sleep");
    const rs = last3(i, "resp");
    if (rs.length >= 2 && respRef[i] && rs.filter((v) => v >= respRef[i].med + RESP_SIGN).length >= 2) out.push("resp");
    const aw = last3(i, "awakeCount");
    if (aw.length >= 2 && aw.filter((v) => v >= WAKE_SIGN_COUNT).length >= 2) out.push("wake");
    return out;
  });

  // Klassifisering med hysterese: dårlig starter ved ≤ −T (eller 2+ tegn) og slutter
  // først når snittet er over −T/2 og færre enn 2 tegn er aktive.
  const dayState = new Array(n).fill(null);
  let cur = null;
  for (let i = 0; i < n; i++) {
    const v = smooth[i], k = signs[i].length;
    if (cur === "bad") {
      if (k >= 2 || (v != null && v <= -threshold / 2)) { dayState[i] = "bad"; continue; }
      cur = null;
    } else if (cur === "good") {
      if (k === 0 && v != null && v >= threshold / 2) { dayState[i] = "good"; continue; }
      cur = null;
    }
    if (k >= 2 || (v != null && v <= -threshold)) cur = "bad";
    else if (showGood && k === 0 && v != null && v >= threshold) cur = "good";
    dayState[i] = cur;
  }
  return { ref, z, score, smooth, signs, dayState, metrics };
}

// Sentrert glidende median med samme vindu og krav som rolling().
function rollingMedian(arr, w) {
  const before = Math.floor((w - 1) / 2), after = w - 1 - before;
  const need = Math.ceil(w / 2);
  return arr.map((_, i) => {
    const v = [];
    for (let j = i - before; j <= i + after; j++) if (j >= 0 && j < arr.length && arr[j] != null) v.push(arr[j]);
    return v.length >= need ? median(v) : null;
  });
}

// Leggetid som avvik fra normal: innsovning minus medianen i «Snittvindu».
function computeBedDev() {
  const bed = state.days.map((d) => d.bedH ?? null);
  const med = rollingMedian(bed, state.settings.smoothWindow);
  state.days.forEach((d, i) => { d.bedDev = bed[i] != null && med[i] != null ? Math.round((bed[i] - med[i]) * 100) / 100 : null; });
}

function analyse() {
  computeBedDev();
  const { days } = state;
  const { minLen } = state.settings;
  const n = days.length;
  // To runder: første runde finner dårlige dager, andre runde regner normalen uten dem,
  // slik at en lang dårlig periode ikke blir «den nye normalen».
  const p1 = computePass(new Array(n).fill(false));
  const { ref, z, score, smooth, signs, dayState, metrics } = computePass(p1.dayState.map((s) => s === "bad"));

  // Perioder fra dagstilstandene; slå sammen opphold på inntil 3 dager.
  let runs = [];
  for (let i = 0; i < n; i++) {
    const k = dayState[i];
    const last = runs[runs.length - 1];
    if (!k) continue;
    if (last && last.kind === k && i - last.end <= 4) last.end = i;
    else runs.push({ kind: k, start: i, end: i });
  }
  runs = runs.filter((r) => r.end - r.start + 1 >= minLen);

  const loads = days.map((d) => d.load || 0);
  const avgLoad = mean(loads);
  const events = allEvents();
  const periods = runs.map((r) => {
    const idx = [];
    for (let i = r.start; i <= r.end; i++) idx.push(i);
    const from = days[r.start].date, to = days[r.end].date;
    const drivers = metrics.map((m) => {
      const vals = idx.map((i) => days[i][m.key]).filter((v) => v != null);
      const zs = idx.map((i) => z[m.key][i]).filter((v) => v != null);
      const st = ref[m.key][r.start] || ref[m.key][r.end];
      if (!vals.length || !st) return null;
      return { m, avg: mean(vals), delta: mean(vals) - st.med, z: mean(zs) };
    }).filter(Boolean).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    const signCounts = Object.keys(SIGNS).map((k) => ({ k, n: idx.filter((i) => signs[i].includes(k)).length })).filter((x) => x.n > 0);
    const before = iso(toDate(from).getTime() - 14 * DAY);
    return {
      ...r, from, to, length: r.end - r.start + 1,
      score: mean(idx.map((i) => smooth[i]).filter((v) => v != null)),
      drivers, signCounts,
      bySigns: idx.some((i) => signs[i].length >= 2),
      byScore: idx.some((i) => smooth[i] != null && smooth[i] <= -state.settings.threshold),
      loadRatio: avgLoad ? mean(idx.map((i) => loads[i])) / avgLoad : null,
      events: events.filter((e) => e.start <= to && e.end >= before),
    };
  });
  state.analysis = { z, ref, score, smooth, signs, dayState, periods };
}

function eventScore(e) {
  const { days, analysis } = state;
  const byDate = (s) => Math.round((toDate(s) - days[0].t) / DAY);
  const avg = (a, b) => {
    const w = [];
    for (let i = Math.max(0, a); i <= Math.min(days.length - 1, b); i++) if (analysis.score[i] != null) w.push(analysis.score[i]);
    return w.length ? mean(w) : null;
  };
  const s = byDate(e.start), en = byDate(e.end);
  return { during: avg(s, en), after: avg(en + 1, en + 14), before: avg(s - 14, s - 1) };
}

// ---------- Tegning ----------
const M = { l: 40, r: 8, t: 6, b: 6 };
let chartsBuilt = false;
const charts = []; // {spec, svg, head, stat, h}

function buildCharts() {
  const root = $("#charts");
  root.innerHTML = "";
  // Felles lag bak alle grafene for hendelsesbånd fra topp til bunn.
  overlaySvg = svgEl("svg", { class: "event-overlay", "aria-hidden": "true" });
  root.appendChild(overlaySvg);
  const specs = [
    { key: "_events", label: "Hendelser", events: true, info: INFO._events },
    { key: "_score", label: "Helsescore", unit: "σ", dec: 2, score: true },
    ...METRICS,
  ];
  for (const spec of specs) {
    const wrap = document.createElement("div");
    wrap.className = "chart";
    wrap.innerHTML = `<div class="chart-head"><span class="chart-title">${esc(spec.label)} ${spec.unit ? `<span class="unit">${esc(spec.unit)}</span>` : ""}</span><span class="chart-stat"></span></div>`;
    const svg = svgEl("svg");
    wrap.appendChild(svg);
    root.appendChild(wrap);
    charts.push({ spec, svg, wrap, stat: wrap.querySelector(".chart-stat") });
    wrap.addEventListener("click", () => onPickChart(spec));
    if (spec.key === "_score") addScoreInfo(wrap);
    else if (spec.info) addMetricInfo(wrap, spec.info);
    svg.addEventListener("pointermove", (ev) => onHover(ev, svg));
    svg.addEventListener("pointerleave", () => { if (!state.drag) { state.hover = null; drawHover(); } });
    svg.addEventListener("pointerdown", (ev) => onDragStart(ev, svg));
    svg.addEventListener("pointerup", (ev) => onDragEnd(ev, svg));
    svg.addEventListener("pointercancel", cancelDrag);
    svg.addEventListener("dblclick", (ev) => { ev.preventDefault(); zoomBack(); });
  }
  const legend = document.createElement("div");
  legend.className = "legend";
  legend.innerHTML =
    `<span><span class="swatch" style="background:var(--good-band);outline:1px solid var(--good)"></span>God periode ▲</span>` +
    `<span><span class="swatch" style="background:var(--bad-band);outline:1px solid var(--bad)"></span>Dårlig periode ▼</span>` +
    `<span><span class="swatch" style="background:var(--ref-band)"></span>Garmins HRV-baseline</span>` +
    `<span><span class="swatch" style="background:var(--line);height:3px"></span><span class="smooth-label">${state.settings.smoothWindow === 1 ? "Linje gjennom dagsverdier" : `${state.settings.smoothWindow}-dagers glidende snitt`}</span></span>` +
    `<span><span class="dot" style="background:var(--dots)"></span> Dagsverdi</span>` +
    `<span><span class="dot" style="background:var(--surface);box-shadow:inset 0 0 0 1.5px var(--line)"></span> Estimert HRV (fra Garmins 7-dagers snitt)</span>` +
    Object.entries(CATS).map(([k, v]) => `<span><span class="swatch" style="background:var(--cat-${k})"></span>${v}</span>`).join("");
  root.appendChild(legend);
  chartsBuilt = true;
}

function xScale(width) {
  const { from, to } = state.view;
  const span = Math.max(1, to - from);
  return (i) => M.l + ((i - from) / span) * (width - M.l - M.r);
}

function drawAll() {
  if (!chartsBuilt) buildCharts();
  if (corr.active) { renderCorr(); return; }
  for (const c of charts) drawChart(c);
  drawEventOverlay();
  drawHover();
}

let overlaySvg = null;

// Hendelser som bånd gjennom alle grafene: svak fargefylling i kategorifargen,
// med tydelige kanter, slik at start og slutt kan leses mot helsedataene.
function drawEventOverlay() {
  if (!overlaySvg) return;
  const root = $("#charts");
  const rr = root.getBoundingClientRect();
  overlaySvg.setAttribute("width", rr.width);
  overlaySvg.setAttribute("height", rr.height);
  overlaySvg.setAttribute("viewBox", `0 0 ${rr.width} ${rr.height}`);
  overlaySvg.innerHTML = "";
  const ref = charts.find((c) => c.x && !c.spec.events) || charts.find((c) => c.x);
  if (!ref) return;
  const first = charts[0], last = charts[charts.length - 1];
  const fr = first.svg.getBoundingClientRect(), lr = last.svg.getBoundingClientRect();
  const top = fr.top - rr.top, bottom = lr.top - rr.top + (last.h || lr.height);
  const off = fr.left - rr.left, W = fr.width;
  const { days, view } = state;
  for (const e of allEvents()) {
    const s = Math.round((toDate(e.start) - days[0].t) / DAY);
    const en = Math.round((toDate(e.end) - days[0].t) / DAY);
    if (en < view.from || s > view.to) continue;
    const x0 = Math.max(M.l, ref.x(Math.max(s, view.from) - 0.5)), x1 = Math.min(W - M.r, ref.x(Math.min(en, view.to) + 0.5));
    const color = `var(--cat-${CATS[e.category] ? e.category : "annet"})`;
    const w = Math.max(2, x1 - x0);
    overlaySvg.appendChild(svgEl("rect", { x: off + x0, y: top, width: w, height: bottom - top, fill: color, "fill-opacity": 0.09 }));
    const edges = w > 4 ? [x0, x0 + w] : [x0 + w / 2];
    for (const ex of edges)
      overlaySvg.appendChild(svgEl("line", { x1: off + ex, x2: off + ex, y1: top, y2: bottom, stroke: color, "stroke-opacity": 0.6, "stroke-width": w > 4 ? 1.25 : 2 }));
  }
}

function drawChart(c) {
  const { spec, svg } = c;
  const width = svg.clientWidth || svg.parentElement.clientWidth;
  const { days, analysis, view } = state;
  const x = xScale(width);
  svg.innerHTML = "";

  if (spec.events) return drawEvents(c, width, x);

  const h = spec.key === "_score" ? 130 : 96;
  c.h = h;
  svg.setAttribute("height", h + 18 * (spec.key === "load" ? 1 : 0));
  svg.setAttribute("viewBox", `0 0 ${width} ${h + (spec.key === "load" ? 18 : 0)}`);

  svg.innerHTML = `<defs><pattern id="gap-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--grid)" stroke-width="2"/></pattern></defs>`;
  const raw = spec.key === "_score" ? analysis.score : days.map((d) => d[spec.key] ?? null);
  const smooth = spec.key === "_score" ? analysis.smooth
    : spec.bars && !spec.optional ? rolling(raw.map((v, i) => (v == null && i < days.length ? 0 : v)), state.settings.smoothWindow)
    : rolling(raw, state.settings.smoothWindow);
  const vis = [];
  for (let i = view.from; i <= view.to; i++) {
    if (raw[i] != null) vis.push(raw[i]);
    if (spec.band && days[i][spec.band[0]] != null) vis.push(days[i][spec.band[0]], days[i][spec.band[1]]);
  }
  if (!vis.length) {
    const t = svgEl("text", { x: M.l, y: h / 2 });
    t.textContent = "Ingen data i valgt periode";
    svg.appendChild(t);
    c.stat.textContent = "";
    return;
  }
  let lo = Math.min(...vis), hi = Math.max(...vis);
  if (spec.bars || spec.key === "load") lo = 0;
  if (spec.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (spec.key === "_score") {
    // Tilpass til synlige verdier, men behold 0 (= din normal) som referanse.
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
    if (hi - lo < 0.5) { const m = (hi + lo) / 2; lo = m - 0.25; hi = m + 0.25; }
  }
  const pad = (hi - lo) * 0.08 || 1;
  if (!(spec.bars)) { lo -= pad; } hi += pad;
  const y = (v) => M.t + (1 - (v - lo) / (hi - lo)) * (h - M.t - M.b);

  // Periodebånd
  for (const p of analysis.periods) {
    if (p.end < view.from || p.start > view.to) continue;
    const x0 = Math.max(M.l, x(Math.max(p.start, view.from) - 0.5)), x1 = Math.min(width - M.r, x(Math.min(p.end, view.to) + 0.5));
    svg.appendChild(svgEl("rect", { x: x0, y: 0, width: Math.max(1, x1 - x0), height: h, fill: p.kind === "good" ? "var(--good-band)" : "var(--bad-band)" }));
  }

  // Hull på 3+ dager uten data merkes, så det er tydelig at Garmin ikke har verdier der.
  if (!spec.bars && spec.key !== "_score") {
    let g0 = null;
    for (let i = view.from; i <= view.to + 1; i++) {
      const missing = i <= view.to && raw[i] == null;
      if (missing && g0 == null) g0 = i;
      if (!missing && g0 != null) {
        if (i - g0 >= 3) {
          const x0 = Math.max(M.l, x(g0 - 0.5)), x1 = Math.min(width - M.r, x(i - 0.5));
          const r = svgEl("rect", { x: x0, y: 0, width: x1 - x0, height: h, fill: "url(#gap-hatch)" });
          const title = svgEl("title");
          title.textContent = `Ingen ${short(spec).toLowerCase()} fra Garmin ${fmtDate(days[g0].date)} – ${fmtDate(days[i - 1].date)} (${i - g0} dager)`;
          r.appendChild(title);
          svg.appendChild(r);
          if (x1 - x0 > 56) {
            const t = svgEl("text", { x: (x0 + x1) / 2, y: h - 8, "text-anchor": "middle", class: "gap-label" });
            t.textContent = "ingen data";
            svg.appendChild(t);
          }
        }
        g0 = null;
      }
    }
  }

  // Rutenett + y-akse
  const ticks = niceTicks(lo, hi, 3);
  for (const t of ticks) {
    svg.appendChild(svgEl("line", { x1: M.l, x2: width - M.r, y1: y(t), y2: y(t), stroke: "var(--grid)", "stroke-width": 1 }));
    const tx = svgEl("text", { x: M.l - 6, y: y(t) + 4, "text-anchor": "end" });
    tx.textContent = fmt(t, Math.abs(hi - lo) < 5 ? 1 : 0);
    svg.appendChild(tx);
  }
  if (spec.zero) svg.appendChild(svgEl("line", { x1: M.l, x2: width - M.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)", "stroke-width": 1 }));
  if (spec.key === "_score") {
    svg.appendChild(svgEl("line", { x1: M.l, x2: width - M.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)", "stroke-width": 1 }));
    const thr = state.settings.threshold;
    for (const t of [thr, -thr].filter((t) => t > lo && t < hi)) svg.appendChild(svgEl("line", { x1: M.l, x2: width - M.r, y1: y(t), y2: y(t), stroke: "var(--ink-2)", "stroke-width": 1, "stroke-dasharray": "3 4", opacity: 0.6 }));
  }

  // Garmins baselinebånd for HRV
  if (spec.band) {
    let d = "";
    const top = [], bot = [];
    for (let i = view.from; i <= view.to; i++) {
      const a = days[i][spec.band[0]], b = days[i][spec.band[1]];
      if (a != null && b != null) { top.push([x(i), y(b)]); bot.push([x(i), y(a)]); }
      else if (top.length) { d += area(top, bot); top.length = 0; bot.length = 0; }
    }
    if (top.length) d += area(top, bot);
    if (d) svg.appendChild(svgEl("path", { d, fill: "var(--ref-band)" }));
  }

  const span = view.to - view.from;
  if (spec.bars) {
    const bw = Math.max(1, ((width - M.l - M.r) / (span + 1)) * 0.7);
    for (let i = view.from; i <= view.to; i++) {
      if (!raw[i]) continue;
      svg.appendChild(svgEl("rect", { x: x(i) - bw / 2, y: y(raw[i]), width: bw, height: Math.max(0.5, y(0) - y(raw[i])), fill: "var(--dots)", rx: Math.min(2, bw / 2) }));
    }
  } else if (spec.key !== "_score") {
    const r = span > 400 ? 1.2 : span > 150 ? 1.8 : 2.6;
    for (let i = view.from; i <= view.to; i++) {
      if (raw[i] == null) continue;
      if (days[i][spec.key + "Est"]) {
        // Utregnet verdi: hul prikk, litt større så den skiller seg ut.
        const c = svgEl("circle", { cx: x(i), cy: y(raw[i]), r: Math.max(r + 0.8, 2.4), fill: "var(--surface)", stroke: "var(--line)", "stroke-width": 1.5 });
        const t = svgEl("title");
        t.textContent = `${fmtDate(days[i].date)}: ${fmt(raw[i], spec.dec)} ${spec.unit} – estimert fra Garmins 7-dagers snitt (±2–4 ms)`;
        c.appendChild(t);
        svg.appendChild(c);
      } else svg.appendChild(svgEl("circle", { cx: x(i), cy: y(raw[i]), r, fill: "var(--dots)" }));
    }
  } else {
    for (let i = view.from; i <= view.to; i++) {
      if (raw[i] == null) continue;
      svg.appendChild(svgEl("circle", { cx: x(i), cy: y(raw[i]), r: span > 400 ? 1 : 1.6, fill: "var(--ink-2)", opacity: 0.35 }));
    }
  }
  const line = path(smooth, x, y);
  if (line) svg.appendChild(svgEl("path", { d: line, fill: "none", stroke: spec.key === "_score" || spec.bars ? "var(--ink)" : "var(--line)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));

  // X-akse under siste graf
  if (spec.key === "load") drawXAxis(svg, x, width, h);

  // Stat i hodet: snitt i visningen
  const inView = raw.slice(view.from, view.to + 1).filter((v) => v != null);
  const avg = mean(inView);
  c.stat.textContent = spec.bars ? `snitt ${fmt(avg, 0)}/dag` : `snitt ${fmt(avg, spec.dec ?? 0)}`;

  // Hover-elementer
  c.cross = svgEl("line", { y1: 0, y2: h, stroke: "var(--ink-2)", "stroke-width": 1, visibility: "hidden" });
  c.marker = svgEl("circle", { r: 4, fill: spec.key === "_score" ? "var(--ink)" : "var(--line)", stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" });
  c.sel = svgEl("rect", { y: 0, height: h, class: "sel", visibility: "hidden" });
  c.value = svgEl("text", { class: "hover-label", visibility: "hidden" });
  svg.append(c.sel, c.cross, c.marker, c.value);
  c.x = x; c.y = y; c.raw = raw;
}

// Bredden på en tekst i SVG-ens skrift (11px), målt med canvas.
const measureCtx = document.createElement("canvas").getContext("2d");
function textWidth(text, px = 11) {
  measureCtx.font = `${px}px ${getComputedStyle(document.body).fontFamily}`;
  return measureCtx.measureText(text).width;
}

function drawEvents(c, width, x) {
  const { days, view } = state;
  const events = allEvents();
  // Hvert felt har en liste med opptatte [fra, til]-intervaller (bånd + etikett).
  const lanes = [];
  const placed = [];
  for (const e of events) {
    const s = Math.round((toDate(e.start) - days[0].t) / DAY);
    const en = Math.round((toDate(e.end) - days[0].t) / DAY);
    if (en < view.from || s > view.to) continue;
    const x0 = x(Math.max(s, view.from) - 0.5), x1 = Math.max(x0 + 4, x(Math.min(en, view.to) + 0.5));
    const labelW = textWidth(e.label) + 4;
    // Etiketten står til høyre for båndet, eller til venstre hvis den ikke får plass.
    const left = x1 + 4 + labelW > width;
    const from = left ? x0 - 4 - labelW : x0, to = left ? x1 : x1 + 4 + labelW;
    let lane = lanes.findIndex((occ) => occ.every(([a, b]) => to + 6 <= a || from >= b + 6));
    if (lane === -1) { lane = lanes.length; lanes.push([]); }
    lanes[lane].push([from, to]);
    placed.push({ e, x0, x1, lane, left });
  }
  const rowH = 18;
  const h = Math.max(1, lanes.length) * rowH + 4;
  c.h = h;
  svg_set(c.svg, width, h);
  if (!placed.length) {
    const t = svgEl("text", { x: M.l, y: 13 });
    t.textContent = "Ingen hendelser i valgt periode – legg til i events.csv eller under";
    c.svg.appendChild(t);
  }
  for (const { e, x0, x1, lane, left } of placed) {
    const g = svgEl("g");
    const yy = 2 + lane * rowH;
    g.appendChild(svgEl("rect", { x: x0, y: yy + 3, width: x1 - x0, height: 8, rx: 3, fill: `var(--cat-${CATS[e.category] ? e.category : "annet"})` }));
    const t = svgEl("text", { x: x1 + 4, y: yy + 11 });
    t.textContent = e.label;
    if (left) { t.setAttribute("x", x0 - 4); t.setAttribute("text-anchor", "end"); }
    const title = svgEl("title");
    title.textContent = `${CATS[e.category] || e.category}: ${e.label} (${fmtDate(e.start)}${e.end !== e.start ? " – " + fmtDate(e.end) : ""})`;
    g.append(t, title);
    c.svg.appendChild(g);
  }
  c.stat.textContent = `${placed.length} i visningen`;
  c.cross = svgEl("line", { y1: 0, y2: h, stroke: "var(--ink-2)", "stroke-width": 1, visibility: "hidden" });
  c.sel = svgEl("rect", { y: 0, height: h, class: "sel", visibility: "hidden" });
  c.svg.append(c.sel, c.cross);
  c.x = x;
}

function svg_set(svg, w, h) { svg.setAttribute("height", h); svg.setAttribute("viewBox", `0 0 ${w} ${h}`); }

function drawXAxis(svg, x, width, h) {
  const { days, view } = state;
  const span = view.to - view.from;
  const step = span > 500 ? 3 : span > 200 ? 2 : 1; // måneder mellom etiketter
  for (let i = view.from; i <= view.to; i++) {
    const d = toDate(days[i].date);
    if (d.getUTCDate() !== 1 || d.getUTCMonth() % step) continue;
    const label = d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : d.toLocaleDateString("nb-NO", { month: "short", timeZone: "UTC" });
    svg.appendChild(svgEl("line", { x1: x(i), x2: x(i), y1: h - 2, y2: h + 3, stroke: "var(--ink-2)" }));
    const t = svgEl("text", { x: x(i), y: h + 15, "text-anchor": "middle" });
    t.textContent = label;
    if (x(i) > M.l + 10 && x(i) < width - 20) svg.appendChild(t);
  }
}

// Sentrert glidende snitt over w dager: dagen selv, floor((w−1)/2) dager før og resten etter.
// Krever at minst halvparten av dagene i vinduet har verdi.
function rolling(arr, w) {
  const before = Math.floor((w - 1) / 2), after = w - 1 - before;
  const need = Math.ceil(w / 2);
  return arr.map((_, i) => {
    let sum = 0, n = 0;
    for (let j = i - before; j <= i + after; j++) if (j >= 0 && j < arr.length && arr[j] != null) { sum += arr[j]; n++; }
    return n >= need ? sum / n : null;
  });
}
function path(arr, x, y) {
  let d = "", pen = false;
  for (let i = state.view.from; i <= state.view.to; i++) {
    if (arr[i] == null) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(arr[i]).toFixed(1)}`;
    pen = true;
  }
  return d;
}
function area(top, bot) {
  return "M" + top.map((p) => p.join(",")).join("L") + "L" + bot.reverse().map((p) => p.join(",")).join("L") + "Z";
}
function niceTicks(lo, hi, count) {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) || raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(6));
  return out;
}

// ---------- Hover ----------
function indexAt(ev, svg) {
  const rect = svg.getBoundingClientRect();
  const { from, to } = state.view;
  const i = Math.round(from + ((ev.clientX - rect.left - M.l) / (rect.width - M.l - M.r)) * (to - from));
  return Math.max(from, Math.min(to, i));
}

function onHover(ev, svg) {
  const c = charts.find((ch) => ch.svg === svg);
  if (!c || !c.x) return;
  state.hover = indexAt(ev, svg);
  if (state.drag) { state.drag.cur = state.hover; state.drag.moved ||= Math.abs(ev.clientX - state.drag.x0) > 4; }
  drawHover();
}

// ---------- Dra for å zoome ----------
// Klikk og dra over en graf markerer en periode; slipp for å zoome alle grafene inn.
// Dobbeltklikk, «Tilbake» eller Esc går tilbake til forrige utsnitt.
const zoomHistory = [];

function onDragStart(ev, svg) {
  if (corr.picking) return; // i velgemodus er klikk et valg, ikke zoom
  if (ev.button !== 0 || ev.pointerType === "touch") return; // touch: behold vanlig scrolling
  ev.preventDefault();
  try { svg.setPointerCapture(ev.pointerId); } catch { /* syntetiske hendelser */ }
  const i = indexAt(ev, svg);
  state.drag = { start: i, cur: i, x0: ev.clientX, moved: false };
  document.body.classList.add("dragging");
}

function onDragEnd(ev, svg) {
  const d = state.drag;
  if (!d) return;
  try { svg.releasePointerCapture(ev.pointerId); } catch { /* ikke fanget */ }
  cancelDrag();
  const a = Math.min(d.start, d.cur), b = Math.max(d.start, d.cur);
  if (d.moved && b - a >= 2) zoomTo(a, b);
}

function cancelDrag() {
  state.drag = null;
  document.body.classList.remove("dragging");
  drawHover();
}

function zoomTo(from, to) {
  zoomHistory.push({ ...state.view });
  document.querySelectorAll("#range button").forEach((b) => b.classList.remove("on"));
  setView(from, to);
}

function zoomBack() {
  const prev = zoomHistory.pop();
  if (prev) setView(prev.from, prev.to);
  else return;
  if (!zoomHistory.length) {
    // Tilbake på et forhåndsvalg? Marker knappen igjen.
    const n = state.days.length, d = state.settings.rangeDays;
    const pre = { from: d ? Math.max(0, n - d) : 0, to: n - 1 };
    if (pre.from === prev.from && pre.to === prev.to)
      document.querySelectorAll("#range button").forEach((b) => b.classList.toggle("on", +b.dataset.days === d));
  }
}

// Dagens verdi som tall ved siden av prikken (eller over søylen) i grafen.
function showValue(c, i, xx) {
  const v = c.raw?.[i];
  if (v == null) { c.value.setAttribute("visibility", "hidden"); return; }
  const sp = c.spec;
  const est = state.days[i]?.[sp.key + "Est"] ? " (est.)" : "";
  const text = (sp.key === "_score" || sp.signed ? signed(v, sp.dec) : fmt(v, sp.dec ?? 0)) + (sp.unit && sp.key !== "_score" ? " " + sp.unit : "") + est + (sp.hover ? sp.hover(state.days[i]) : "");
  c.value.textContent = text;
  const w = textWidth(text, 12);
  const right = xx + 8 + w <= c.svg.clientWidth - M.r;
  const yv = c.y(v);
  const yy = Math.max(12, sp.bars ? yv - 5 : yv - 7);
  c.value.setAttribute("x", sp.bars ? xx : right ? xx + 8 : xx - 8);
  c.value.setAttribute("y", yy);
  c.value.setAttribute("text-anchor", sp.bars ? "middle" : right ? "start" : "end");
  c.value.setAttribute("visibility", "visible");
}

function drawHover() {
  const i = state.hover;
  const drag = state.drag && state.drag.moved ? state.drag : null;
  for (const c of charts) {
    if (c.sel) {
      if (drag) {
        const a = Math.min(drag.start, drag.cur), b = Math.max(drag.start, drag.cur);
        const w = c.svg.clientWidth;
        const x0 = Math.max(M.l, c.x(a - 0.5)), x1 = Math.min(w - M.r, c.x(b + 0.5));
        c.sel.setAttribute("x", x0); c.sel.setAttribute("width", Math.max(1, x1 - x0)); c.sel.setAttribute("visibility", "visible");
      } else c.sel.setAttribute("visibility", "hidden");
    }
    if (!c.cross) continue;
    if (i == null) {
      c.cross.setAttribute("visibility", "hidden");
      c.marker?.setAttribute("visibility", "hidden");
      c.value?.setAttribute("visibility", "hidden");
      continue;
    }
    const xx = c.x(i);
    c.cross.setAttribute("x1", xx); c.cross.setAttribute("x2", xx); c.cross.setAttribute("visibility", "visible");
    if (c.marker) {
      const v = c.raw?.[i];
      if (v != null && !c.spec.bars) {
        c.marker.setAttribute("cx", xx); c.marker.setAttribute("cy", c.y(v)); c.marker.setAttribute("visibility", "visible");
      } else c.marker.setAttribute("visibility", "hidden");
    }
    if (c.value) showValue(c, i, xx);
  }
  // Readouten har alltid samme struktur (verdirad + én ekstralinje med fast høyde),
  // slik at høyden ikke endrer seg når man beveger musa.
  const out = $("#readout");
  const d = i == null ? null : state.days[i];
  const sc = d ? state.analysis.score[i] : null;
  const period = i == null ? null : state.analysis.periods.find((p) => p.start <= i && i <= p.end);
  const head = `<span class="day">${drag ? dragLabel(drag) : d ? fmtDate(d.date) : "Ingen dag valgt"}</span>` +
    (d && !drag ? dayVerdict(i, period) : "");
  const cells = [
    `<span class="cell"><span class="lbl">Score</span> <b>${d ? signed(sc, 2) : "–"}</b></span>`,
    ...METRICS.map((m) => `<span class="cell"><span class="lbl">${esc(short(m))}</span> <b>${d ? (m.signed ? signed(d[m.key], m.dec) : fmt(d[m.key], m.dec)) : "–"}</b>${m.unit ? " " + esc(m.unit) : ""}${d && d[m.key + "Est"] ? ` <span class="lbl" title="Estimert fra Garmins 7-dagers snitt">(est.)</span>` : ""}</span>`),
  ];
  let extra = `<span class="muted">Hold over en graf for å se dagsverdier</span>`;
  if (d) {
    const bits = [];
    const acts = state.activities.filter((a) => a.date === d.date);
    if (acts.length) bits.push(`<span class="muted">${acts.map((a) => esc(a.name) + (a.min ? ` ${fmt(a.min)} min` : "")).join(", ")}</span>`);
    for (const e of allEvents().filter((e) => e.start <= d.date && e.end >= d.date))
      bits.push(`<span class="ev"><span class="dot" style="background:var(--cat-${CATS[e.category] ? e.category : "annet"})"></span>${esc(e.label)}</span>`);
    extra = bits.length ? bits.join("") : `<span class="muted">Ingen aktiviteter eller hendelser</span>`;
  }
  out.innerHTML = `<div class="head">${head}</div><div class="vals">${cells.join("")}</div><div class="extra">${extra}</div>`;
  // Samme farge som periodebåndet i grafene, så det er lett å se om dagen er i en god eller dårlig periode.
  out.classList.toggle("good", period?.kind === "good");
  out.classList.toggle("bad", !!period && period.kind !== "good");
}

// Vurderingen ved siden av datoen: gjennomsnittlig, bedre eller verre, og hvorfor –
// samme regler som periodene (terskel, sluttgrense, varseltegn, minste lengde).
function dayVerdict(i, period) {
  const { smooth, signs } = state.analysis;
  const { threshold: T, smoothWindow: w, baseline, minLen, showGood } = state.settings;
  const v = smooth[i], sg = signs[i] || [];
  const win = w === 1 ? "Helsescoren" : `Helsescoren (${w}-dagers snitt)`;
  const ref = baseline === "global" ? "hele datasettet" : `siste ${BASELINE_DAYS} dager`;
  const dist = (x) => `${fmt(Math.abs(x), 2)} σ ${x < 0 ? "under" : "over"} normalen (${ref})`;
  const signTxt = sg.length ? `${sg.length} varseltegn: ${sg.map((k) => SIGNS[k]).join(", ")}` : "";
  const why = [];
  let kind = "", label = "Gjennomsnittlig";
  if (period) {
    const bad = period.kind !== "good", s = bad ? -1 : 1;
    kind = bad ? "bad" : "good";
    label = bad ? "▼ Verre" : "▲ Bedre";
    if (v != null && s * v >= T) why.push(`${win} er ${dist(v)}, terskel ${fmt(T, 2)}`);
    else if (v != null && s * v >= T / 2) why.push(`${win} er ${dist(v)}. Perioden varer til den er ${bad ? "over −" : "under +"}${fmt(T / 2, 2)}`);
    if (bad && sg.length >= 2) why.push(signTxt);
    if (!why.length) why.push(`Kort opphold i en ${bad ? "dårlig" : "god"} periode (helsescoren ${signed(v, 2)} σ)`);
    if (!bad && sg.length) why.push(signTxt);
  } else {
    if (v != null) why.push(`${win} er ${dist(v)}`);
    const wouldBad = sg.length >= 2 || (v != null && v <= -T);
    const wouldGood = showGood && !sg.length && v != null && v >= T;
    if (wouldBad || wouldGood) why.push(`over terskelen, men for kort til en periode (under ${minLen} dager)`);
    else if (v != null && Math.abs(v) < T) why.push(`innenfor ±${fmt(T, 2)}`);
    if (sg.length) why.push(signTxt);
  }
  const txt = why.join(" · ");
  return `<span class="verdict ${kind}" title="${esc(label + ": " + txt)}"><b>${label}</b> <span class="why">${esc(txt)}</span></span>`;
}

function dragLabel(drag) {
  const a = Math.min(drag.start, drag.cur), b = Math.max(drag.start, drag.cur);
  return `${dShort.format(toDate(state.days[a].date))} – ${dShort.format(toDate(state.days[b].date))} · ${b - a + 1} d`;
}

// ---------- Paneler ----------
function renderPeriods() {
  const { periods } = state.analysis;
  const { days, view } = state;
  const visible = periods.filter((p) => p.end >= view.from && p.start <= view.to).reverse();
  const good = visible.filter((p) => p.kind === "good").length;
  const bad = visible.length - good;
  $("#period-count").textContent = state.settings.showGood
    ? `· ${bad} dårlige, ${good} gode i visningen`
    : `· ${bad} dårlige i visningen`;
  const root = $("#periods");
  if (!visible.length) { root.innerHTML = `<div class="empty">Ingen perioder i utsnittet med valgt terskel og lengde.</div>`; return; }
  root.innerHTML = visible.map((p, k) => {
    const drivers = p.drivers.slice(0, 3).map((d) =>
      `<li>${esc(short(d.m))}: ${fmt(d.avg, d.m.dec)}${d.m.unit ? " " + esc(d.m.unit) : ""} <span class="muted">(${signed(d.delta, d.m.dec || 1)} mot normal)</span></li>`).join("");
    const load = p.loadRatio == null ? "" : `<li>Trening: ${fmt(p.loadRatio * 100)} % av normal belastning</li>`;
    const signs = p.signCounts.map((x) => `<li class="sign">⚠ ${esc(SIGNS[x.k])}: ${x.n} av ${p.length} dager</li>`).join("");
    const why = p.kind === "good" ? "" : p.byScore && p.bySigns ? "lav score og varseltegn" : p.bySigns ? "varseltegn" : "lav score";
    const evs = p.events.map((e) => `<span class="tag"><span class="dot" style="background:var(--cat-${CATS[e.category] ? e.category : "annet"})"></span>${esc(e.label)}</span>`).join("");
    return `<button class="period ${p.kind}" data-k="${k}">
      <div><span class="kind">${p.kind === "good" ? "▲ God periode" : "▼ Dårlig periode"}</span> <span class="muted">· ${p.length} dager · score ${signed(p.score, 2)}</span></div>
      <div>${fmtDate(p.from)} – ${fmtDate(p.to)}${why ? ` <span class="muted small">· utløst av ${why}</span>` : ""}</div>
      <ul>${signs}${drivers}${load}</ul>
      ${evs ? `<div style="margin-top:6px">${evs}</div>` : ""}
    </button>`;
  }).join("");
  root.querySelectorAll(".period").forEach((el) => el.addEventListener("click", () => {
    const p = visible[+el.dataset.k];
    const padDays = Math.max(21, Math.round(p.length * 0.75));
    zoomTo(Math.max(0, p.start - padDays), Math.min(days.length - 1, p.end + padDays));
    $("#charts").scrollIntoView({ behavior: "smooth" });
  }));
}

function renderEvents() {
  const events = allEvents().reverse();
  const cell = (v) => `<td class="num ${v > 0.15 ? "pos" : v < -0.15 ? "neg" : ""}">${signed(v, 2)}</td>`;
  const srcLabel = { fil: backend.events?.name ?? "events.csv", nettleser: "nettleser", demo: "demo", klokke: "klokke" };
  const rows = events.map((e) => {
    const s = eventScore(e);
    const editable = e.source === "fil" ? state.api : e.source === "nettleser";
    const isEditing = state.editing && state.editing.source === e.source && state.editing.idx === e.idx;
    const actions = editable
      ? `<button class="act" data-act="edit" data-src="${e.source}" data-idx="${e.idx}" title="Rediger">Rediger</button>` +
        (e.source === "nettleser" && state.api ? `<button class="act" data-act="move" data-idx="${e.idx}" title="Flytt til events.csv">→ csv</button>` : "") +
        `<button class="act del" data-act="del" data-src="${e.source}" data-idx="${e.idx}" title="Slett" aria-label="Slett">✕</button>`
      : "";
    return `<tr class="${isEditing ? "editing" : ""}">
      <td>${fmtDate(e.start)}${e.end !== e.start ? " – " + fmtDate(e.end) : ""}</td>
      <td><span class="dot" style="background:var(--cat-${CATS[e.category] ? e.category : "annet"})"></span> ${esc(CATS[e.category] || e.category)}</td>
      <td>${esc(e.label)}</td>
      ${cell(s.before)}${cell(s.during)}${cell(s.after)}
      <td class="muted">${srcLabel[e.source]}</td>
      <td class="actions">${actions}</td>
    </tr>`;
  }).join("");
  $("#events-table").innerHTML = `<thead><tr><th>Dato</th><th>Kategori</th><th>Beskrivelse</th><th class="num">2 uker før</th><th class="num">Under</th><th class="num">2 uker etter</th><th>Kilde</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="8" class="muted">Ingen hendelser ennå.</td></tr>`}</tbody>`;
  document.querySelectorAll("#events-table .act").forEach((b) => b.addEventListener("click", () => eventAction(b.dataset)));

  const hasLocal = state.localEvents.length > 0;
  $("#copy-csv").hidden = state.api || !hasLocal;
  $("#move-local").hidden = !state.api || !hasLocal;
}

// ---------- Redigering av hendelser ----------
const listFor = (src) => (src === "fil" ? state.fileEvents : state.localEvents);
let undo = null;

function status(html, kind = "") {
  const el = $("#event-status");
  el.className = `event-status small ${kind}`;
  el.innerHTML = html;
  const btn = el.querySelector("[data-undo]");
  if (btn) btn.addEventListener("click", async () => { const u = undo; undo = null; if (u) await u(); });
}

async function saveFile(events) {
  state.fileEvents = await backend.events.save(events);
}

// Lagre en ny versjon av en liste (events.csv eller nettleseren) og tegn på nytt.
async function commit(src, events) {
  if (src === "fil") await saveFile(events);
  else { state.localEvents = events; lsSet(LS_EVENTS, events); }
  refresh();
}

async function eventAction({ act, src, idx }) {
  idx = +idx;
  try {
    if (act === "edit") {
      const e = listFor(src)[idx];
      state.editing = { source: src, idx };
      const f = $("#event-form");
      f.start.value = e.start; f.end.value = e.end !== e.start ? e.end : ""; f.category.value = e.category; f.label.value = e.label;
      $("#event-submit").textContent = "Lagre endring";
      $("#event-cancel").hidden = false;
      f.label.focus();
      renderEvents();
    } else if (act === "del") {
      const before = [...listFor(src)];
      const removed = before[idx];
      await commit(src, before.filter((_, i) => i !== idx));
      if (state.editing?.source === src) cancelEdit();
      undo = () => commit(src, before).then(() => status("Gjenopprettet."));
      status(`Slettet «${esc(removed.label)}». <button class="link" data-undo>Angre</button>`);
    } else if (act === "move") {
      await moveLocal([idx]);
    }
  } catch (err) {
    status(`Kunne ikke lagre: ${esc(err.message)}`, "error");
  }
}

async function moveLocal(indexes) {
  const moving = indexes.map((i) => state.localEvents[i]);
  await saveFile([...state.fileEvents, ...moving]);
  state.localEvents = state.localEvents.filter((_, i) => !indexes.includes(i));
  lsSet(LS_EVENTS, state.localEvents);
  cancelEdit();
  refresh();
  status(`Flyttet ${moving.length} ${moving.length === 1 ? "hendelse" : "hendelser"} til events.csv.`);
}

function cancelEdit() {
  state.editing = null;
  $("#event-form").reset();
  $("#event-submit").textContent = "Legg til";
  $("#event-cancel").hidden = true;
}

// ---------- Kontroller ----------
function setView(from, to) {
  state.view = { from, to };
  const back = $("#zoom-back");
  if (back) back.hidden = zoomHistory.length === 0;
  const rt = $("#view-range");
  if (rt && state.days.length) rt.textContent = `${fmtDate(state.days[from].date)} – ${fmtDate(state.days[to].date)}`;
  drawAll();
  renderPeriods();
}
function applyRange() {
  const n = state.days.length;
  const d = state.settings.rangeDays;
  setView(d ? Math.max(0, n - d) : 0, n - 1);
}
function refresh() {
  analyse();
  drawAll();
  renderPeriods();
  renderEvents();
}
function saveSettings() { lsSet(LS_SETTINGS, state.settings); }

function initControls() {
  const s = state.settings;
  document.querySelectorAll("#range button").forEach((b) => {
    b.classList.toggle("on", +b.dataset.days === s.rangeDays);
    b.addEventListener("click", () => {
      document.querySelectorAll("#range button").forEach((x) => x.classList.toggle("on", x === b));
      zoomHistory.length = 0;
      s.rangeDays = +b.dataset.days; saveSettings(); applyRange();
    });
  });
  const thr = $("#threshold"), ml = $("#minlen"), bl = $("#baseline");
  const sw = $("#smooth");
  thr.value = s.threshold; ml.value = s.minLen; bl.value = s.baseline; sw.value = s.smoothWindow;
  const showVals = () => {
    $("#threshold-out").textContent = fmt(+thr.value, 2);
    $("#minlen-out").textContent = `${ml.value} d`;
    const w = +sw.value;
    $("#smooth-out").textContent = w === 1 ? "av" : `${w} d`;
    const txt = w === 1 ? "dagsverdier" : `${w}-dagers snitt`;
    document.querySelectorAll(".smooth-label").forEach((el) => { el.textContent = w === 1 ? "Linje gjennom dagsverdier" : `${w}-dagers glidende snitt`; });
    const ps = $("#period-smooth"); if (ps) ps.textContent = txt;
  };
  showVals();
  thr.addEventListener("input", () => { s.threshold = +thr.value; showVals(); saveSettings(); refresh(); });
  ml.addEventListener("input", () => { s.minLen = +ml.value; showVals(); saveSettings(); refresh(); });
  sw.addEventListener("input", () => { s.smoothWindow = +sw.value; showVals(); saveSettings(); refresh(); });
  bl.addEventListener("change", () => { s.baseline = bl.value; saveSettings(); refresh(); });
  const us = $("#use-signs"), sg = $("#show-good");
  us.checked = s.useSigns; sg.checked = s.showGood;
  us.addEventListener("change", () => { s.useSigns = us.checked; saveSettings(); refresh(); });
  sg.addEventListener("change", () => { s.showGood = sg.checked; saveSettings(); refresh(); });

  $("#score-metrics").innerHTML = METRICS.filter((m) => m.dir !== 0).map((m) =>
    `<label><input type="checkbox" value="${m.key}" ${s.scoreKeys.includes(m.key) ? "checked" : ""}> ${esc(m.label)}${m.dir < 0 ? " (lavere er bedre)" : ""}</label>`).join("");
  $("#score-metrics").addEventListener("change", () => {
    s.scoreKeys = [...document.querySelectorAll("#score-metrics input:checked")].map((i) => i.value);
    saveSettings(); refresh();
  });

  $("#event-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const start = f.get("start");
    const end = f.get("end") && f.get("end") >= start ? f.get("end") : start;
    const item = { start, end, category: f.get("category"), label: f.get("label").trim() };
    const src = state.editing ? state.editing.source : state.api ? "fil" : "nettleser";
    const list = [...listFor(src)];
    if (state.editing) list[state.editing.idx] = item; else list.push(item);
    try {
      await commit(src, list);
      const verb = state.editing ? "Oppdatert" : "La til";
      cancelEdit();
      refresh();
      status(`${verb} «${esc(item.label)}»${src === "fil" ? " i events.csv" : " i nettleseren"}.`);
    } catch (err) {
      status(`Kunne ikke lagre: ${esc(err.message)}`, "error");
    }
  });
  $("#event-cancel").addEventListener("click", () => { cancelEdit(); renderEvents(); });
  $("#move-local").addEventListener("click", () =>
    moveLocal(state.localEvents.map((_, i) => i)).catch((err) => status(`Kunne ikke lagre: ${esc(err.message)}`, "error")));
  $("#copy-csv").addEventListener("click", async () => {
    const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = state.localEvents.map((e) => [e.start, e.end === e.start ? "" : e.end, e.category, q(e.label)].join(",")).join("\n");
    try {
      await navigator.clipboard.writeText(csv);
      status("Kopiert – lim inn nederst i events.csv og kjør <code>mise run bygg</code>.");
    } catch {
      status("Kunne ikke kopiere til utklippstavlen.", "error");
    }
  });

  $("#zoom-back").addEventListener("click", zoomBack);
  window.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || (ev.target instanceof Element && ev.target.closest("input, select, textarea"))) return;
    if (corr.picking || corr.active) resetCorr();
    else if (state.drag) cancelDrag(); else zoomBack();
  });

  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(drawAll, 120); });
  initCorr();
}

// ---------- Info om helsescoren ----------
// ⓘ-knapp: etiketten «Informasjon» vises med en gang ved hover, forklaringen
// åpnes etter 1 sekund hover eller ved klikk (klikk fester den til man lukker).
function scoreInfoHTML() {
  const st = state.settings;
  const on = (k) => st.scoreKeys.includes(k);
  const row = (k, name, kind, dir) =>
    `<tr><td>${name}</td><td>${kind}</td><td>${dir}</td><td class="num">${on(k) ? "✓" : "–"}</td></tr>`;
  const mi = (x) => `<mi>${x}</mi>`;
  return `
  <div class="info-head"><h3>Slik regnes helsescoren</h3><button class="info-close" aria-label="Lukk">✕</button></div>
  <p>Helsescoren er <b>appens egen formel</b>, ikke et tall fra Garmin. Den viser hvor langt en dag ligger fra <i>din egen normal</i>, slått sammen for flere metrikker.</p>
  <table class="info-table">
    <thead><tr><th>Metrikk</th><th>Kilde</th><th>Retning (<i>s</i>)</th><th class="num">Med nå</th></tr></thead>
    <tbody>
      ${row("hrv", "HRV (natt)", "måling (ms)", "høyere er bedre (+1)")}
      ${row("sleepScore", "Søvnscore", "Garmins beregning", "høyere er bedre (+1)")}
      ${row("rhr", "Hvilepuls", "måling", "lavere er bedre (−1)")}
      ${row("stress", "Stress", "Garmins beregning", "lavere er bedre (−1)")}
      ${row("bbHigh", "Body Battery maks", "Garmins beregning", "høyere er bedre (+1)")}
    </tbody>
  </table>

  <h4>1. Din normal</h4>
  <p>Normalen skal beskrive din vanlige hverdag, ikke et snitt av gode og dårlige tider. For hver metrikk <i>m</i> og dag <i>d</i> regnes median og MAD (typisk avstand fra medianen)
  over ${st.baseline === "global" ? "<b>hele datasettet</b>" : "<b>de siste 180 dagene før dagen</b>"}, <b>uten dager som er markert dårlige</b> (mengden <i>B</i>):</p>
  <math display="block"><mrow>
    <msub>${mi("med")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub><mo>=</mo><mo>median</mo><mo>{</mo>
    <msub>${mi("x")}<mrow>${mi("m")}<mo>,</mo>${mi("j")}</mrow></msub><mo>:</mo>
    ${st.baseline === "global" ? "" : `${mi("d")}<mo>−</mo><mn>180</mn><mo>≤</mo>${mi("j")}<mo>&lt;</mo>${mi("d")}<mo>,</mo>`}
    ${mi("j")}<mo>∉</mo>${mi("B")}<mo>}</mo>
  </mrow></math>
  <math display="block"><mrow>
    <msub>${mi("MAD")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub><mo>=</mo><mo>median</mo><mo>|</mo>
    <msub>${mi("x")}<mrow>${mi("m")}<mo>,</mo>${mi("j")}</mrow></msub><mo>−</mo><msub>${mi("med")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub><mo>|</mo>
  </mrow></math>
  <p>Beregningen kjøres i to runder: første runde finner dårlige dager, andre runde regner normalen på nytt uten dem. Slik blir ikke en lang dårlig periode «den nye normalen», og du får ikke en falsk god periode når du er tilbake.
  ${st.baseline === "global" ? "" : "De første dagene i datasettet, før det finnes 30 dager historikk, bruker normalen fra de første 180 dagene."}</p>

  <h4>2. Avvik per metrikk og dag</h4>
  <math display="block"><mrow>
    <msub>${mi("z")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub><mo>=</mo>
    <mo>clamp</mo><mo>(</mo>
      <mfrac><mrow><msub>${mi("s")}${mi("m")}</msub><mo>·</mo><mo>(</mo><msub>${mi("x")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub><mo>−</mo><msub>${mi("med")}${mi("m")}</msub><mo>)</mo></mrow>
             <mrow><mn>1,4826</mn><mo>·</mo><msub>${mi("MAD")}${mi("m")}</msub></mrow></mfrac>
      <mo>,</mo><mo>−</mo><mn>3</mn><mo>,</mo><mn>3</mn>
    <mo>)</mo>
  </mrow></math>
  <p>Faktoren 1,4826 gjør MAD sammenlignbar med et standardavvik. <i>s</i> = −1 for hvilepuls og stress, slik at positivt alltid er bra. Avviket kappes ved ±3, så én ekstrem natt ikke dominerer.</p>

  <h4>3. Dagens helsescore</h4>
  <math display="block"><mrow>
    <msub>${mi("H")}${mi("d")}</msub><mo>=</mo>
    <mfrac><mn>1</mn><mrow><mo>|</mo><msub>${mi("M")}${mi("d")}</msub><mo>|</mo></mrow></mfrac>
    <munder><mo>∑</mo><mrow>${mi("m")}<mo>∈</mo><msub>${mi("M")}${mi("d")}</msub></mrow></munder>
    <msub>${mi("z")}<mrow>${mi("m")}<mo>,</mo>${mi("d")}</mrow></msub>
    <mspace width="1.5em"/><mtext>der </mtext><mo>|</mo><msub>${mi("M")}${mi("d")}</msub><mo>|</mo><mo>≥</mo><mn>2</mn>
  </mrow></math>
  <p><i>M<sub>d</sub></i> er de valgte metrikkene som har verdi dag <i>d</i>. Med færre enn to står dagen tom. <i>H</i> = −1 betyr at dagen i snitt lå ett typisk avvik dårligere enn normalen.</p>

  <h4>4. Glidende snitt</h4>
  <math display="block"><mrow>
    <msub><mover>${mi("H")}<mo>‾</mo></mover>${mi("d")}</msub><mo>=</mo>
    <mfrac><mn>1</mn><msub>${mi("n")}${mi("d")}</msub></mfrac>
    <munderover><mo>∑</mo><mrow>${mi("k")}<mo>=</mo><mo>−</mo><mn>${Math.floor((st.smoothWindow - 1) / 2)}</mn></mrow><mn>${st.smoothWindow - 1 - Math.floor((st.smoothWindow - 1) / 2)}</mn></munderover>
    <msub>${mi("H")}<mrow>${mi("d")}<mo>+</mo>${mi("k")}</mrow></msub>
  </mrow></math>
  <p>Sentrert snitt over <b>${st.smoothWindow}</b> ${st.smoothWindow === 1 ? "dag (ingen glatting)" : "dager"}; <i>n<sub>d</sub></i> er antall dager med verdi, minst ${Math.ceil(st.smoothWindow / 2)}. Velges med «Snittvindu».</p>

  <h4>5. Varseltegn ${st.useSigns ? "" : "(slått av nå)"}</h4>
  <p>Fem konkrete tegn, hvert vurdert over de siste 3 dagene (minst 2 med verdi). Antall aktive tegn dag <i>d</i> kalles <i>S<sub>d</sub></i>.</p>
  <ul class="info-list">
    <li><b>HRV under baseline:</b> snitt av siste 3 netter under Garmins nedre baseline-grense (uten baseline: normal − 1 MAD-σ).</li>
    <li><b>Hvilepuls forhøyet:</b> snitt av siste 3 dager ≥ normal + ${RHR_SIGN_BPM} slag/min.</li>
    <li><b>Dårlig søvn:</b> søvnscore under ${SLEEP_SIGN_SCORE} minst 2 av siste 3 netter.</li>
    <li><b>Forhøyet pust:</b> minst ${RESP_SIGN} åndedrag per minutt over normalen minst 2 av siste 3 netter. Et vanlig tegn på sykdom. Finnes fra august 2025.</li>
    <li><b>Urolige netter:</b> ${WAKE_SIGN_COUNT} eller flere oppvåkninger (Garmins telling) minst 2 av siste 3 netter. Finnes fra august 2025.</li>
  </ul>

  <h4>6. Dårlige perioder (med hysterese)</h4>
  <p>Normalt er bra – det er avvikene nedover som markeres. En dårlig periode <b>starter</b> når</p>
  <math display="block"><mrow>
    <msub><mover>${mi("H")}<mo>‾</mo></mover>${mi("d")}</msub><mo>≤</mo><mo>−</mo>${mi("T")}<mspace width="0.8em"/><mtext>eller</mtext><mspace width="0.8em"/><msub>${mi("S")}${mi("d")}</msub><mo>≥</mo><mn>2</mn>
  </mrow></math>
  <p>og <b>varer</b> så lenge</p>
  <math display="block"><mrow>
    <msub><mover>${mi("H")}<mo>‾</mo></mover>${mi("d")}</msub><mo>≤</mo><mo>−</mo><mfrac>${mi("T")}<mn>2</mn></mfrac><mspace width="0.8em"/><mtext>eller</mtext><mspace width="0.8em"/><msub>${mi("S")}${mi("d")}</msub><mo>≥</mo><mn>2</mn>
  </mrow></math>
  <p>Nå er <i>T</i> = <b>${fmt(st.threshold, 2)}</b>. Den lavere sluttgrensen hindrer at perioder hakkes opp når snittet vipper rundt terskelen. Opphold på inntil 3 dager slås sammen, og perioder kortere enn <b>${st.minLen}</b> dager vises ikke.
  ${st.showGood ? `Gode perioder er speilbildet: de starter ved <i>H̄</i> ≥ +${fmt(st.threshold, 2)} uten varseltegn og varer til <i>H̄</i> &lt; +${fmt(st.threshold / 2, 2)} eller et varseltegn slår ut.` : "Gode perioder kan slås på med «Vis gode perioder»."}</p>

  <h4>Verdt å vite</h4>
  <p>Metrikkene er ikke uavhengige: Garmin bruker HRV til å beregne stress og Body Battery, og trolig også søvnscoren, så HRV teller i praksis mer enn de andre.
  Under «Metrikker i score» kan du velge for eksempel bare HRV, hvilepuls og søvnscore for mindre dobbeltelling. Dette er et verktøy for egen refleksjon, ikke en medisinsk vurdering.</p>`;
}

function addScoreInfo(wrap) {
  addInfo(wrap, "Slik regnes helsescoren", scoreInfoHTML);
}

// Info-boks for en graf med `info: { title, html }` i METRICS.
function addMetricInfo(wrap, info) {
  addInfo(wrap, info.title, () =>
    `<div class="info-head"><h3>${esc(info.title)}</h3><button class="info-close" aria-label="Lukk">✕</button></div>${info.html}`);
}

function addInfo(wrap, label, htmlFn) {
  const title = wrap.querySelector(".chart-title");
  const btn = document.createElement("button");
  btn.className = "info-btn";
  btn.type = "button";
  btn.setAttribute("aria-label", `Informasjon: ${label}`);
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="4.6" r="1" fill="currentColor"/><rect x="7.25" y="6.6" width="1.5" height="5.4" rx="0.75" fill="currentColor"/></svg><span class="info-tip" role="tooltip">Informasjon</span>`;
  title.appendChild(btn);
  const pop = document.createElement("div");
  pop.className = "info-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", label);
  wrap.appendChild(pop);

  let timer = null, pinned = false, closeTimer = null;
  const open = () => {
    clearTimeout(closeTimer);
    if (!pop.hidden) return;
    pop.innerHTML = htmlFn();
    pop.querySelector(".info-close").addEventListener("click", (e) => { e.stopPropagation(); close(true); });
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    btn.classList.add("open");
  };
  const close = (force = false) => {
    if (pinned && !force) return;
    pinned = false;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    btn.classList.remove("open");
  };
  // Hover i mer enn 1 sekund åpner; å forlate både knapp og boks lukker (hvis ikke festet med klikk).
  btn.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") timer = setTimeout(open, 1000); });
  btn.addEventListener("pointerleave", () => { clearTimeout(timer); closeTimer = setTimeout(() => close(), 250); });
  pop.addEventListener("pointerenter", () => clearTimeout(closeTimer));
  pop.addEventListener("pointerleave", () => { closeTimer = setTimeout(() => close(), 250); });
  btn.addEventListener("click", (e) => {
    e.stopPropagation(); // ikke la klikket velge grafen i korrelasjonsmodus
    clearTimeout(timer);
    if (pinned) close(true);
    else { open(); pinned = true; }
  });
  pop.addEventListener("click", (e) => e.stopPropagation());
  pop.addEventListener("pointerdown", (e) => e.stopPropagation());
  document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close(true); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { close(true); btn.focus(); } }, true);
}

// ---------- Korrelasjon ----------
// Knappen slår på velgemodus: første klikk på en graf = y-akse, andre = x-akse.
// Deretter erstattes grafene av et punktdiagram med justerbart snittvindu og forsinkelse.
const corr = { active: false, picking: 0, y: null, x: null, hover: null, pts: [] };
const SCORE_SPEC = { key: "_score", label: "Helsescore", unit: "σ", dec: 2 };
const specFor = (key) => (key === "_score" ? SCORE_SPEC : METRICS.find((m) => m.key === key));
const unitOf = (sp) => (sp.unit ? ` (${sp.unit})` : "");
// Sekvensiell blåskala (eldre = lys, nyere = mørk), steg 250–700 fra referansepaletten.
const RAMP = ["#84b9f3", "#519ced", "#257de0", "#1b64be", "#0f4a96", "#0e3d7e"];

function rampColor(t) {
  const p = Math.max(0, Math.min(1, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(p)), f = p - i;
  const a = RAMP[i].match(/\w\w/g).map((h) => parseInt(h, 16)), b = RAMP[i + 1].match(/\w\w/g).map((h) => parseInt(h, 16));
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
}

function seriesFor(key) {
  if (key === "_score") return state.analysis.score;
  const m = specFor(key);
  // Treningsbelastning: dager uten økt er 0, men bare etter første registrerte økt.
  // Før det vet vi ikke om det ble trent (f.eks. annen klokke), så da er verdien ukjent.
  const first = m.bars ? state.days.findIndex((d) => d[key] != null) : -1;
  return state.days.map((d, i) => d[key] ?? (m.bars && first >= 0 && i >= first ? 0 : null));
}

function trailingMean(arr, w) {
  const need = Math.max(1, Math.ceil(w / 2));
  return arr.map((_, i) => {
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - w + 1); j <= i; j++) if (arr[j] != null) { sum += arr[j]; n++; }
    return n >= need ? sum / n : null;
  });
}

function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  if (!sxx || !syy) return null;
  return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, intercept: my - (sxy / sxx) * mx };
}

function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

// Par (x[i], y[i+lag]) innenfor utsnittet.
function pairsFor(xs, ys, lag) {
  const out = [];
  for (let i = state.view.from; i <= state.view.to; i++) {
    const j = i + lag;
    if (j < 0 || j >= state.days.length) continue;
    if (xs[i] != null && ys[j] != null) out.push({ i, j, x: xs[i], y: ys[j] });
  }
  return out;
}

function describeR(r) {
  const a = Math.abs(r);
  const strength = a < 0.1 ? "ingen tydelig" : a < 0.3 ? "svak" : a < 0.5 ? "moderat" : a < 0.7 ? "sterk" : "svært sterk";
  return a < 0.1 ? "ingen tydelig sammenheng" : `${strength} ${r > 0 ? "positiv" : "negativ"} sammenheng`;
}

function setPickHint() {
  const el = $("#pick-hint");
  const btn = $("#corr-btn");
  document.body.classList.toggle("picking", corr.picking > 0);
  btn.setAttribute("aria-pressed", String(corr.picking > 0 || corr.active));
  btn.textContent = corr.active ? "✕ Tilbake til grafer" : corr.picking ? "Avbryt valg" : "Korrelasjon metrikker";
  for (const c of charts) {
    c.wrap.classList.toggle("picked-y", corr.picking === 2 && c.spec.key === corr.y);
    c.wrap.classList.toggle("pickable", corr.picking > 0 && !c.spec.events);
  }
  el.hidden = !corr.picking;
  if (corr.picking === 1) el.innerHTML = `<b>1/2</b> Klikk på grafen som skal være <b>y-aksen</b> (det du vil forklare, f.eks. Helsescore).`;
  if (corr.picking === 2) el.innerHTML = `<b>2/2</b> y-akse: <b>${esc(short(specFor(corr.y)))}</b>. Klikk på grafen som skal være <b>x-aksen</b> (f.eks. Treningsbelastning).`;
}

function onPickChart(spec) {
  if (!corr.picking || spec.events) return;
  if (corr.picking === 1) { corr.y = spec.key; corr.picking = 2; setPickHint(); return; }
  if (spec.key === corr.y) return; // samme metrikk på begge akser gir ingen mening
  corr.x = spec.key;
  corr.picking = 0;
  corr.active = true;
  setPickHint();
  $("#charts").hidden = true;
  $("#corr").hidden = false;
  renderCorr();
  $("#corr").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function resetCorr() {
  corr.active = false; corr.picking = 0; corr.y = corr.x = null; corr.hover = null;
  $("#corr").hidden = true;
  $("#charts").hidden = false;
  setPickHint();
  drawAll();
}

function initCorr() {
  const s = state.settings;
  s.corrWindow ??= 7; s.corrLag ??= 0;
  const w = $("#corr-window"), l = $("#corr-lag");
  w.value = s.corrWindow; l.value = s.corrLag;
  w.addEventListener("input", () => { s.corrWindow = +w.value; saveSettings(); renderCorr(); });
  l.addEventListener("input", () => { s.corrLag = +l.value; saveSettings(); renderCorr(); });
  $("#corr-btn").addEventListener("click", () => {
    if (corr.active || corr.picking) resetCorr();
    else { corr.picking = 1; setPickHint(); }
  });
  $("#corr-reset").addEventListener("click", resetCorr);
  $("#corr-swap").addEventListener("click", () => { [corr.x, corr.y] = [corr.y, corr.x]; s.corrLag = -s.corrLag; l.value = s.corrLag; saveSettings(); renderCorr(); });
  const sc = $("#corr-scatter");
  sc.addEventListener("pointermove", (ev) => {
    const r = sc.getBoundingClientRect();
    const px = ev.clientX - r.left, py = ev.clientY - r.top;
    let best = null, bd = 18 * 18;
    for (const p of corr.pts) { const d = (p.px - px) ** 2 + (p.py - py) ** 2; if (d < bd) { bd = d; best = p; } }
    corr.hover = best;
    state.hover = best ? best.i : null;
    drawCorrHover();
    drawHover();
  });
  sc.addEventListener("pointerleave", () => { corr.hover = null; state.hover = null; drawCorrHover(); drawHover(); });
}

function renderCorr() {
  if (!corr.active) return;
  const s = state.settings;
  const sy = specFor(corr.y), sx = specFor(corr.x);
  const w = s.corrWindow, lag = s.corrLag;
  $("#corr-window-out").textContent = w === 1 ? "1 d (ingen)" : `${w} d`;
  $("#corr-lag-out").textContent = `${lag > 0 ? "+" : ""}${lag} d`;
  $("#corr-lag-help").textContent = lag === 0 ? "samme dag"
    : lag > 0 ? `${short(sy)} ${lag} d etter ${short(sx).toLowerCase()}` : `${short(sy)} ${-lag} d før ${short(sx).toLowerCase()}`;
  $("#corr-title").textContent = `${short(sy)} mot ${short(sx).toLowerCase()}`;

  const xs = trailingMean(seriesFor(corr.x), w), ys = trailingMean(seriesFor(corr.y), w);
  const pairs = pairsFor(xs, ys, lag);
  const fit = pearson(pairs.map((p) => p.x), pairs.map((p) => p.y));
  const rho = pairs.length >= 3 ? pearson(ranks(pairs.map((p) => p.x)), ranks(pairs.map((p) => p.y))) : null;

  const statsEl = $("#corr-stats");
  if (!fit) {
    statsEl.innerHTML = `<span class="muted">For få dager med begge verdiene i utsnittet (${pairs.length}).</span>`;
  } else {
    statsEl.innerHTML =
      `<span class="big">r = ${signed(fit.r, 2)}</span>` +
      `<span><b>${describeR(fit.r)}</b></span>` +
      `<span>Spearman ρ = ${signed(rho?.r ?? null, 2)}</span>` +
      `<span>R² = ${fmt(fit.r * fit.r * 100, 0)} %</span>` +
      `<span>${pairs.length} dager</span>` +
      `<span class="muted">${fmtDate(state.days[state.view.from].date)} – ${fmtDate(state.days[state.view.to].date)}</span>`;
  }

  drawScatter(pairs, fit, sx, sy);
  drawLagChart(xs, ys, lag);
  drawCorrSeries(xs, ys, sx, sy);
  $("#corr-legend").innerHTML =
    `<span><span class="swatch" style="background:linear-gradient(90deg,${RAMP[0]},${RAMP[RAMP.length - 1]});width:48px"></span>eldre → nyere dag</span>` +
    `<span><span class="swatch" style="background:var(--ink);height:2px;vertical-align:3px"></span>Regresjonslinje</span>`;
}

function axisFrame(svg, W, H, m, xlo, xhi, ylo, yhi, xLabel, yLabel, xDec, yDec, xTicks = true) {
  const x = (v) => m.l + ((v - xlo) / (xhi - xlo)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (v - ylo) / (yhi - ylo)) * (H - m.t - m.b);
  for (const t of niceTicks(ylo, yhi, 5)) {
    svg.appendChild(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: "var(--grid)" }));
    const tx = svgEl("text", { x: m.l - 6, y: y(t) + 4, "text-anchor": "end" }); tx.textContent = fmt(t, yDec); svg.appendChild(tx);
  }
  for (const t of xTicks ? niceTicks(xlo, xhi, 6) : []) {
    svg.appendChild(svgEl("line", { x1: x(t), x2: x(t), y1: m.t, y2: H - m.b, stroke: "var(--grid)" }));
    const tx = svgEl("text", { x: x(t), y: H - m.b + 16, "text-anchor": "middle" }); tx.textContent = fmt(t, xDec); svg.appendChild(tx);
  }
  if (xLabel) { const t = svgEl("text", { x: (m.l + W - m.r) / 2, y: H - 4, "text-anchor": "middle", class: "axis-title" }); t.textContent = xLabel; svg.appendChild(t); }
  if (yLabel) {
    const t = svgEl("text", { x: -(m.t + H - m.b) / 2, y: 14, "text-anchor": "middle", transform: "rotate(-90)", class: "axis-title" });
    t.textContent = yLabel; svg.appendChild(t);
  }
  return { x, y };
}

const padRange = (lo, hi) => { const p = (hi - lo) * 0.06 || Math.abs(lo) * 0.1 || 1; return [lo - p, hi + p]; };
const decFor = (lo, hi, base) => (hi - lo < 3 ? Math.max(base ?? 0, 2) : hi - lo < 20 ? Math.max(base ?? 0, 1) : 0);

function drawScatter(pairs, fit, sx, sy) {
  const svg = $("#corr-scatter");
  const W = svg.clientWidth || 800, H = Math.min(440, Math.max(300, W * 0.55));
  svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = "";
  corr.pts = [];
  if (!pairs.length) return;
  const [xlo, xhi] = padRange(Math.min(...pairs.map((p) => p.x)), Math.max(...pairs.map((p) => p.x)));
  const [ylo, yhi] = padRange(Math.min(...pairs.map((p) => p.y)), Math.max(...pairs.map((p) => p.y)));
  const m = { l: 56, r: 12, t: 10, b: 40 };
  const { x, y } = axisFrame(svg, W, H, m, xlo, xhi, ylo, yhi,
    `${short(sx)}${unitOf(sx)}${state.settings.corrWindow > 1 ? `, snitt ${state.settings.corrWindow} d` : ""}`,
    `${short(sy)}${unitOf(sy)}${state.settings.corrLag ? ` (${state.settings.corrLag > 0 ? "+" : ""}${state.settings.corrLag} d)` : ""}`,
    decFor(xlo, xhi, sx.dec), decFor(ylo, yhi, sy.dec));
  if (sy.key === "_score" && ylo < 0 && yhi > 0)
    svg.appendChild(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)" }));
  const n = pairs.length;
  const r = n > 400 ? 3 : n > 150 ? 3.5 : 4.5;
  pairs.forEach((p, k) => {
    p.px = x(p.x); p.py = y(p.y);
    svg.appendChild(svgEl("circle", { cx: p.px, cy: p.py, r, fill: rampColor(n > 1 ? k / (n - 1) : 1), stroke: "var(--surface)", "stroke-width": 1, opacity: 0.9 }));
    corr.pts.push(p);
  });
  if (fit) {
    svg.appendChild(svgEl("line", { x1: x(xlo), y1: y(fit.intercept + fit.slope * xlo), x2: x(xhi), y2: y(fit.intercept + fit.slope * xhi),
      stroke: "var(--ink)", "stroke-width": 2, "clip-path": "inset(0)" }));
  }
  corr.hoverDot = svgEl("circle", { r: r + 3, fill: "none", stroke: "var(--ink)", "stroke-width": 2, visibility: "hidden" });
  corr.hoverLabel = svgEl("text", { class: "hover-label", visibility: "hidden" });
  svg.append(corr.hoverDot, corr.hoverLabel);
  // Klipp regresjonslinja til plottområdet
  const clip = svgEl("clipPath", { id: "corr-clip" });
  clip.appendChild(svgEl("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b }));
  svg.prepend(clip);
  svg.querySelector("line[clip-path]")?.setAttribute("clip-path", "url(#corr-clip)");
  drawCorrHover();
}

function drawCorrHover() {
  const p = corr.hover, dot = corr.hoverDot, lab = corr.hoverLabel;
  if (!dot) return;
  if (!p) { dot.setAttribute("visibility", "hidden"); lab.setAttribute("visibility", "hidden"); return; }
  const sx = specFor(corr.x), sy = specFor(corr.y);
  dot.setAttribute("cx", p.px); dot.setAttribute("cy", p.py); dot.setAttribute("visibility", "visible");
  const W = $("#corr-scatter").clientWidth;
  lab.textContent = `${fmtDate(state.days[p.i].date)} · ${short(sx)} ${fmt(p.x, Math.max(1, sx.dec ?? 0))} · ${short(sy)} ${fmt(p.y, Math.max(1, sy.dec ?? 0))}`;
  const right = p.px > W * 0.6;
  lab.setAttribute("x", right ? p.px - 12 : p.px + 12); lab.setAttribute("y", p.py - 10);
  lab.setAttribute("text-anchor", right ? "end" : "start");
  lab.setAttribute("visibility", "visible");
}

function drawLagChart(xs, ys, cur) {
  const svg = $("#corr-lagchart");
  const W = svg.clientWidth || 800, H = 130;
  svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = "";
  const lags = [];
  for (let L = -21; L <= 21; L++) {
    const p = pairsFor(xs, ys, L);
    const f = pearson(p.map((q) => q.x), p.map((q) => q.y));
    lags.push({ L, r: f ? f.r : null });
  }
  const amax = Math.max(0.2, ...lags.map((l) => Math.abs(l.r ?? 0)));
  const m = { l: 56, r: 12, t: 8, b: 26 };
  const { y } = axisFrame(svg, W, H, m, -21.5, 21.5, -amax * 1.1, amax * 1.1, "", "r", 0, 2, false);
  const bw = (W - m.l - m.r) / 43;
  const xOf = (L) => m.l + (L + 21.5) * bw;
  svg.appendChild(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)" }));
  let best = lags.filter((l) => l.r != null).sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0];
  for (const l of lags) {
    if (l.r == null) continue;
    const y0 = y(0), y1 = y(l.r);
    const rect = svgEl("rect", { x: xOf(l.L) - bw * 0.35, width: bw * 0.7, y: Math.min(y0, y1), height: Math.max(1, Math.abs(y1 - y0)), rx: 2,
      fill: l.L === cur ? "var(--ink)" : "var(--dots)", class: "lagbar" });
    const t = svgEl("title"); t.textContent = `Forsinkelse ${l.L > 0 ? "+" : ""}${l.L} d: r = ${signed(l.r, 2)}`;
    rect.appendChild(t);
    rect.addEventListener("click", () => { state.settings.corrLag = l.L; $("#corr-lag").value = l.L; saveSettings(); renderCorr(); });
    svg.appendChild(rect);
  }
  for (const L of [-21, -14, -7, 0, 7, 14, 21]) {
    const t = svgEl("text", { x: xOf(L), y: H - m.b + 16, "text-anchor": "middle" }); t.textContent = `${L > 0 ? "+" : ""}${L} d`; svg.appendChild(t);
  }
  if (best) {
    const bx = xOf(best.L);
    const anchor = bx > W - 120 ? "end" : bx < m.l + 120 ? "start" : "middle";
    const t = svgEl("text", { x: anchor === "end" ? bx + bw * 0.35 : anchor === "start" ? bx - bw * 0.35 : bx, y: best.r > 0 ? y(best.r) - 5 : y(best.r) + 13, "text-anchor": anchor, class: "best-label" });
    t.textContent = `sterkest: ${best.L > 0 ? "+" : ""}${best.L} d (r ${signed(best.r, 2)})`;
    svg.appendChild(t);
  }
}

function drawCorrSeries(xs, ys, sx, sy) {
  const svg = $("#corr-series");
  const W = svg.clientWidth || 800, H = 170;
  svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = "";
  const { from, to } = state.view;
  const z = (arr) => {
    const v = arr.slice(from, to + 1).filter((a) => a != null);
    const m = mean(v), sd = Math.sqrt(mean(v.map((a) => (a - m) ** 2))) || 1;
    return arr.map((a, i) => (a == null || i < from || i > to ? null : (a - m) / sd));
  };
  const zx = z(xs), zy = z(ys);
  const all = [...zx, ...zy].filter((v) => v != null);
  if (!all.length) return;
  const lo = Math.min(-1, ...all), hi = Math.max(1, ...all);
  const m = { l: 56, r: 12, t: 8, b: 22 };
  const { x, y } = axisFrame(svg, W, H, m, from, Math.max(from + 1, to), lo, hi, "", "σ", 0, 0, false);
  svg.appendChild(svgEl("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)" }));
  const line = (arr, color) => {
    let d = "", pen = false;
    for (let i = from; i <= to; i++) { if (arr[i] == null) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(arr[i]).toFixed(1)}`; pen = true; }
    svg.appendChild(svgEl("path", { d, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round" }));
  };
  line(zx, "var(--cat-jobb)");
  line(zy, "var(--line)");
  // Månedsetiketter
  const span = to - from, step = span > 500 ? 3 : span > 200 ? 2 : 1;
  for (let i = from; i <= to; i++) {
    const d = toDate(state.days[i].date);
    if (d.getUTCDate() !== 1 || d.getUTCMonth() % step) continue;
    const t = svgEl("text", { x: x(i), y: H - 6, "text-anchor": "middle" });
    t.textContent = d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : d.toLocaleDateString("nb-NO", { month: "short", timeZone: "UTC" });
    svg.appendChild(t);
  }
  $("#corr-series-legend").innerHTML =
    `<span><span class="swatch" style="background:var(--line);height:3px;vertical-align:3px"></span>${esc(short(sy))} (y)</span>` +
    `<span><span class="swatch" style="background:var(--cat-jobb);height:3px;vertical-align:3px"></span>${esc(short(sx))} (x)</span>`;
}

// ---------- Oppstart ----------
export async function start(b) {
  backend = b;
  const { daily = [], activities = [], events = [], meta = {} } = await backend.load();
  if (!daily.length) {
    $("#subtitle").textContent = "Fant ingen data.";
    document.body.classList.add("no-data");
    $("#charts").innerHTML = `<div class="empty">${backend.emptyHtml}</div>`;
    return;
  }
  // Fyll ut en kontinuerlig dagsliste slik at hull vises som hull.
  const map = new Map(daily.map((d) => [d.date, d]));
  const t0 = toDate(daily[0].date).getTime(), t1 = toDate(daily[daily.length - 1].date).getTime();
  for (let t = t0; t <= t1; t += DAY) { const k = iso(t); state.days.push({ ...(map.get(k) || {}), date: k, t }); }
  // Skjermtid lagres i minutter, men vises i timer.
  for (const d of state.days) {
    for (const [from, to] of [["phoneMin", "phoneH"], ["macMin", "macH"], ["screenEveMin", "screenEveH"]]) {
      if (d[from] != null) d[to] = Math.round(d[from] / 6) / 10;
    }
  }
  for (let i = METRICS.length - 1; i >= 0; i--) {
    if (METRICS[i].optional && !state.days.some((d) => d[METRICS[i].key] != null)) METRICS.splice(i, 1);
  }
  // Dyp søvn og REM lagres i timer, men vises i minutter.
  for (const d of state.days) {
    if (d.deepH != null) d.deepMin = Math.round(d.deepH * 60);
    if (d.remH != null) d.remMin = Math.round(d.remH * 60);
  }
  state.activities = activities;
  state.demoEvents = events.filter((e) => e.demo);
  state.watchEvents = events.filter((e) => e.watch);
  state.fileEvents = events.filter((e) => !e.demo && !e.watch);
  // I appen lagres hendelsene permanent; på en statisk side bare i nettleseren.
  if (backend.events) {
    state.fileEvents = await backend.events.load();
    state.api = true;
  }
  $("#events-mode").innerHTML = backend.events
    ? backend.events.mode
    : "Fra <code>events.csv</code>. Hendelser du legger til her lagres bare i denne nettleseren.";
  state.meta = meta;
  $("#demo-badge").hidden = !meta.demo;
  $("#subtitle").textContent = `${fmtDate(daily[0].date)} – ${fmtDate(daily[daily.length - 1].date)} · oppdatert ${meta.built ? new Date(meta.built).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" }) : "ukjent"}`;
  initControls();
  analyse();
  state.hover = null;
  buildCharts();
  applyRange();
  renderEvents();
}

