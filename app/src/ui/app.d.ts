// Typer for grensesnittet i app.js (skrevet i vanlig JavaScript).
import type { Event } from "../core/events.ts";

export type Backend = {
  load(): Promise<{ daily: unknown[]; activities: unknown[]; events: Event[]; meta: Record<string, unknown> }>;
  events?: { name: string; mode: string; load(): Promise<Event[]>; save(events: Event[]): Promise<Event[]> };
  emptyHtml: string;
};

export function start(backend: Backend): Promise<void>;
