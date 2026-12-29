// Et falskt Garmin Personal API som serverer testdataene i tests/fixtures/.
//
// Etterligner de delene av https://personal.connectapi.garmin.com som garmin-graf bruker:
//
//   POST /personalapitoken-service/personal-api/personal-api-key/token   Authorization: ApiKey <nøkkel>
//        → JWT (tekst) med exp langt fram i tid
//   GET  (alle under)                                                    Authorization: Bearer <jwt>
//        /hrv-service/hrv/daily/{start}/{slutt}                          → {hrvSummaries: [...]}
//        /sleep-service/sleep/dailySleepSummariesByDate?startDate&endDate → [...]
//        /usersummary-service/stats/stress/daily/{start}/{slutt}         → [...]
//        /wellness-service/wellness/bodyBattery/reports/daily?startDate&endDate → [...]
//        /usersummary-service/v2/dailysummaries?startDate&endDate        → {data: [...]}
//        /activitylist-service/activities/search/activities?start&limit&startDate&endDate → [...] (sidevis)
//        /download-service/files/activity/{id}                           → ZIP med <id>_ACTIVITY.fit
//
// Alle forespørsler logges i `requests`, slik at testene kan sjekke hva klienten spurte om.

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import zlib from "node:zlib";
import { FIXTURES } from "./impl.ts";

export const API_KEY = "test-nokkel-123";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

export type LoggedRequest = { method: string; path: string; query: Record<string, string>; auth: string | undefined; origin: string | undefined };

type Rec = Record<string, unknown>;

function readKind(kind: string): Rec[] {
  const dir = path.join(FIXTURES, "raw", kind);
  const out: Rec[] = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8"));
    const list = Array.isArray(data) ? data : (data.hrvSummaries ?? data.data ?? []);
    out.push(...list);
  }
  return out;
}

function b64url(s: string): string {
  return Buffer.from(s).toString("base64url");
}

/** Minimal ZIP (lagret, ukomprimert) med én fil – nok til at klienten kan pakke ut FIT-fila. */
export function zipOne(name: string, data: Buffer): Buffer {
  const nameBuf = Buffer.from(name);
  const crc = zlib.crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
  local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10); central.writeUInt32LE(0, 12); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38); central.writeUInt32LE(0, 42);
  const centralOffset = local.length + nameBuf.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12); end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
}

export class FakeGarmin {
  requests: LoggedRequest[] = [];
  baseUrl = "";
  readonly token = `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ sub: "test", exp: 4102444800 }))}.sig`;
  private server: http.Server;
  private data = {
    hrv: readKind("hrv"), sleep: readKind("sleep"), stress: readKind("stress"),
    body_battery: readKind("body_battery"), summaries: readKind("summaries"), activities: readKind("activities"),
  };

  constructor() {
    this.server = http.createServer((req, res) => this.handle(req, res));
  }

  /** Start på en ledig port (eller `port`). Returnerer adressen. */
  async start(port = 0): Promise<string> {
    await new Promise<void>((ok, fail) => { this.server.once("error", fail); this.server.listen(port, "127.0.0.1", ok); });
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.baseUrl;
  }

  async stop(): Promise<void> {
    await new Promise<void>((ok) => this.server.close(() => ok()));
  }

  /** Datoområdene (start, slutt) klienten har bedt om for et endepunkt. */
  ranges(prefix: string): [string, string][] {
    return this.requests.filter((r) => r.path.startsWith(prefix)).map((r) => {
      if (r.query.startDate) return [r.query.startDate, r.query.endDate] as [string, string];
      const m = r.path.match(/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/);
      return m ? ([m[1], m[2]] as [string, string]) : ["", ""];
    });
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? "/", "http://x");
    const query = Object.fromEntries(url.searchParams);
    const auth = req.headers.authorization;
    this.requests.push({ method: req.method ?? "GET", path: url.pathname, query, auth, origin: req.headers.origin });
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === TOKEN_PATH) {
      if (req.method !== "POST") return json(405, { error: "POST" });
      if (auth !== `ApiKey ${API_KEY}`) return json(401, { message: "Invalid API key" });
      res.writeHead(200, { "content-type": "text/plain" });
      return void res.end(this.token);
    }
    if (auth !== `Bearer ${this.token}`) return json(401, { message: "Unauthorized" });

    const between = (list: Rec[], key: string, a: string, b: string) =>
      list.filter((r) => { const d = String(r[key] ?? "").slice(0, 10); return d >= a && d <= b; });
    let m: RegExpMatchArray | null;
    if ((m = url.pathname.match(/^\/hrv-service\/hrv\/daily\/([\d-]+)\/([\d-]+)$/)))
      return json(200, { hrvSummaries: between(this.data.hrv, "calendarDate", m[1], m[2]), userProfilePk: 1 });
    if (url.pathname === "/sleep-service/sleep/dailySleepSummariesByDate")
      return json(200, between(this.data.sleep, "calendarDate", query.startDate, query.endDate));
    if ((m = url.pathname.match(/^\/usersummary-service\/stats\/stress\/daily\/([\d-]+)\/([\d-]+)$/)))
      return json(200, between(this.data.stress, "calendarDate", m[1], m[2]));
    if (url.pathname === "/wellness-service/wellness/bodyBattery/reports/daily")
      return json(200, between(this.data.body_battery, "date", query.startDate, query.endDate));
    if (url.pathname === "/usersummary-service/v2/dailysummaries")
      return json(200, { data: between(this.data.summaries, "calendarDate", query.startDate, query.endDate) });
    if (url.pathname === "/activitylist-service/activities/search/activities") {
      const all = between(this.data.activities, "startTimeLocal", query.startDate, query.endDate)
        .sort((a, b) => String(b.startTimeGMT).localeCompare(String(a.startTimeGMT))); // nyeste først, som Garmin
      const start = Number(query.start ?? 0), limit = Number(query.limit ?? 20);
      return json(200, all.slice(start, start + limit));
    }
    if ((m = url.pathname.match(/^\/download-service\/files\/activity\/(\d+)$/))) {
      const file = path.join(FIXTURES, "garmin", "fit", `${m[1]}.fit`);
      if (!fs.existsSync(file)) return json(404, { message: "Not found" });
      res.writeHead(200, { "content-type": "application/zip" });
      return void res.end(zipOne(`${m[1]}_ACTIVITY.fit`, fs.readFileSync(file)));
    }
    json(404, { message: `Ukjent endepunkt ${url.pathname}` });
  }
}
