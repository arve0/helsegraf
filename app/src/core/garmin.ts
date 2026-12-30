// Klient for Garmin Personal API (https://personal.connectapi.garmin.com), samme kall som
// Garmins Python-bibliotek garmin-personal-api.
//
// Innlogging: den personlige API-nøkkelen byttes mot et token (JWT) som varer en stund.
// Tokenet lagres (TokenCache) og gjenbrukes til det har under én time igjen.
//
// `fetch` sendes inn, så samme klient fungerer i Node (global fetch), i nettleseren via
// Vite-proxyen (baseUrl "/garmin") og i Tauri (HTTP-pluginen, uten CORS-sperre).

export const DEFAULT_BASE_URL = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const REFRESH_WINDOW_S = 60 * 60;

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
export type CachedToken = { fingerprint: string; access_token: string; expires_at: number };
export interface TokenCache {
  read(): Promise<CachedToken | null>;
  write(token: CachedToken): Promise<void>;
}

export class GarminError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "GarminError";
    this.status = status;
  }
  /** Nøkkelen er feil, slettet eller utløpt. */
  get unauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export const KEY_HINT = "Nøkkelen er ugyldig eller utløpt – lag en ny i Garmin Connect.";

async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function jwtExpiration(token: string): number {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4))).exp;
    if (typeof exp !== "number") throw new Error();
    return exp;
  } catch {
    throw new GarminError("Garmin svarte ikke med et gyldig token.");
  }
}

export type GarminOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchFn;
  tokenCache?: TokenCache;
  /** Vent før nytt forsøk ved 429/5xx (ms per forsøk). Standard 15 s. */
  retryWaitMs?: number;
  log?: (msg: string) => void;
};

export class Garmin {
  readonly baseUrl: string;
  private opts: GarminOptions;
  private fetchFn: FetchFn;
  private token: string | null = null;

  constructor(opts: GarminOptions) {
    this.opts = opts;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  /** Hent token (fra cache eller ved å bytte inn nøkkelen). Kaster GarminError ved feil nøkkel. */
  async login(): Promise<void> {
    const key = this.opts.apiKey.trim();
    if (!key) throw new GarminError("Mangler API-nøkkel.");
    // Tokenet gjelder bare for samme adresse og nøkkel (samme fingeravtrykk som Garmins Python-bibliotek).
    const fingerprint = await sha256Hex(`${this.baseUrl}\u0000${key}`);
    const cached = await this.opts.tokenCache?.read().catch(() => null);
    if (cached?.fingerprint === fingerprint && cached.expires_at - Date.now() / 1000 > REFRESH_WINDOW_S) {
      this.token = cached.access_token;
      return;
    }
    let r: Response;
    try {
      r = await this.fetchFn(this.baseUrl + TOKEN_PATH, { method: "POST", headers: { Accept: "*/*", Authorization: `ApiKey ${key}` } });
    } catch (e) {
      throw new GarminError(`Fikk ikke kontakt med Garmin: ${(e as Error).message}`);
    }
    if (!r.ok) throw new GarminError(`Innlogging feilet (HTTP ${r.status}).${r.status === 401 || r.status === 403 ? ` ${KEY_HINT}` : ""}`, r.status);
    const token = (await r.text()).trim();
    this.token = token;
    await this.opts.tokenCache?.write({ fingerprint, access_token: token, expires_at: jwtExpiration(token) });
  }

  private async request(path: string, params: Record<string, string | number> | undefined, accept: string): Promise<Response> {
    if (!this.token) await this.login();
    const qs = params ? "?" + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString() : "";
    const attempts = 4;
    for (let attempt = 0; ; attempt++) {
      const r = await this.fetchFn(this.baseUrl + path + qs, { headers: { Accept: accept, Authorization: `Bearer ${this.token}` } });
      if (r.ok) return r;
      if ([429, 500, 502, 503, 504].includes(r.status) && attempt < attempts - 1) {
        const wait = (this.opts.retryWaitMs ?? 15_000) * (attempt + 1);
        this.opts.log?.(`HTTP ${r.status} – venter ${Math.round(wait / 1000)} s og prøver igjen`);
        await new Promise((ok) => setTimeout(ok, wait));
        continue;
      }
      throw new GarminError(`GET ${path} feilet (HTTP ${r.status})`, r.status);
    }
  }

  async get(path: string, params?: Record<string, string | number>): Promise<unknown> {
    const r = await this.request(path, params, "application/json");
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  /** Original aktivitetsfil (ZIP med én FIT-fil). */
  async downloadActivity(id: string | number): Promise<Uint8Array> {
    if (!/^\d+$/.test(String(id))) throw new GarminError("Ugyldig aktivitets-id");
    const r = await this.request(`/download-service/files/activity/${id}`, undefined, "application/zip, application/x-zip-compressed, application/octet-stream");
    const data = new Uint8Array(await r.arrayBuffer());
    if (!data.length) throw new GarminError("Tom aktivitetsfil fra Garmin");
    return data;
  }

  // Endepunktene garmin-graf bruker. Datoer er «ÅÅÅÅ-MM-DD», begge inkludert.
  hrv = (s: string, e: string) => this.get(`/hrv-service/hrv/daily/${s}/${e}`);
  sleep = (s: string, e: string) => this.get("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: s, endDate: e });
  stress = (s: string, e: string) => this.get(`/usersummary-service/stats/stress/daily/${s}/${e}`);
  bodyBattery = (s: string, e: string) => this.get("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: s, endDate: e });
  summaries = (s: string, e: string) => this.get("/usersummary-service/v2/dailysummaries", { startDate: s, endDate: e });
  searchActivities = (start: number, limit: number, s: string, e: string) =>
    this.get("/activitylist-service/activities/search/activities", { start, limit, startDate: s, endDate: e });
}
