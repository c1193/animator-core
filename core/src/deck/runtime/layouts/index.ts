// The classic layouts by name: the `layout` field of a deck.yaml slide. Browser code (the deck bundle imports it).
// A new layout is a SlideModule added here; the player needs no change.
import type { SlideModule } from "../types.ts";
import { agenda } from "./agenda.ts";
import { bullets } from "./bullets.ts";
import { columns } from "./columns.ts";
import { end } from "./end.ts";
import { figure } from "./figure.ts";
import { stats } from "./stats.ts";
import { statement } from "./statement.ts";
import { table } from "./table.ts";
import { timeline } from "./timeline.ts";
import { title } from "./title.ts";
import { video } from "./video.ts";

export const LAYOUTS: Record<string, SlideModule> = { title, statement, bullets, table, columns, stats, figure, timeline, agenda, end, video };
