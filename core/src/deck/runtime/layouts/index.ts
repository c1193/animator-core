// The classic layouts by name: the `layout` field of a deck.yaml slide. Browser code (the deck bundle imports it).
// A new layout is a SlideModule added here; the player needs no change.
import type { SlideModule } from "../types.ts";
import { agenda } from "./agenda.ts";
import { bullets } from "./bullets.ts";
import { end } from "./end.ts";
import { statement } from "./statement.ts";
import { title } from "./title.ts";

export const LAYOUTS: Record<string, SlideModule> = { title, statement, bullets, agenda, end };
