// Oppstart: velg hvor dataene kommer fra.
//
// - Statisk modus: finnes data/meta.json ved siden av siden (GitHub Pages, eller testene
//   med GG_DATA_DIR), vises de ferdigbygde dataene. Nye hendelser lagres i nettleseren.
// - Appmodus: ellers hentes rådata fra Garmin inn i appens eget lager og bygges her.
//   Se app.ts.
import type { Event } from "./core/events.ts";
import { start } from "./ui/app.js";

async function json<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    return r.ok && (r.headers.get("content-type") ?? "").includes("json") ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const meta = await json<Record<string, unknown>>("data/meta.json");
  if (meta) {
    await start({
      load: async () => {
        const [daily, activities, events] = await Promise.all([json<unknown[]>("data/daily.json"), json<unknown[]>("data/activities.json"), json<Event[]>("data/events.json")]);
        return { daily: daily ?? [], activities: activities ?? [], events: events ?? [], meta };
      },
      emptyHtml: "Ingen data i <code>data/</code>.",
    });
    return;
  }
  const { startApp } = await import("./app.ts");
  await startApp();
}

main();
