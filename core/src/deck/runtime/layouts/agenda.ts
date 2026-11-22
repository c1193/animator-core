// Layout `agenda`: the talk's sections in order on a sheet of paper, one row each: a number badge (they are a
// sequence), an optional icon, the label, an optional tag chip and optional minutes. With `current` (1-based) it
// doubles as a section divider: the highlighter marks that row and the others step back to --deck-ink-soft (colour
// only: opacity belongs to the entrance). One hold.
// LISTS.agendaSplit items or more (the loader accepts up to 12) are set on two sheets side by side, the left one
// filled first: `is-split` on the box. The rows stay in order in the DOM. A list still taller than ctx.content takes
// the tight step where it can be measured (fitSteps); past that the check reports it. data-n on the box is the item
// count. With `art` the art column stands beside the list.
import { htmlEl } from "../../../kit/util.ts";
import { GEOMETRY, LISTS } from "../motion.ts";
import type { Picture, SlideModule } from "../types.ts";
import { badge, buildSteps, fitSteps, iconEl, layoutBox, plate, riseIn, textEl } from "./shared.ts";

interface AgendaItem { label: string; tag?: string; minutes?: number; icon?: Picture }
interface AgendaParams { items: AgendaItem[]; current?: number }

export const agenda: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as AgendaParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "agenda");
    const n = p.items.length;
    box.dataset.n = String(n);
    const split = n >= LISTS.agendaSplit;
    if (split) box.classList.add("is-split");
    if (p.current !== undefined) box.classList.add("has-current");
    if (p.items.some((it) => it.icon !== undefined)) box.classList.add("has-icons");
    if (p.items.some((it) => it.minutes !== undefined)) box.classList.add("has-minutes");
    const perSheet = split ? Math.ceil(n / 2) : n;
    const sheets: HTMLElement[] = [];
    const rows = p.items.map((it, i) => {
      if (i % perSheet === 0) {
        const sheet = plate("l-sheet");
        box.append(sheet);
        sheets.push(sheet);
      }
      const row = htmlEl("div", "", "l-row");
      if (p.current !== undefined) row.dataset.current = String(i + 1 === p.current);
      row.append(badge(ctx, i + 1, "l-num"));
      if (it.icon !== undefined) row.append(iconEl(it.icon, GEOMETRY.icon.agenda));
      row.append(textEl(ctx, "div", "l-label", it.label));
      if (it.tag) row.append(textEl(ctx, "div", "deck-chip l-tag", it.tag));
      if (it.minutes !== undefined) row.append(textEl(ctx, "div", "l-minutes", `${it.minutes} min`));
      sheets[sheets.length - 1]!.append(row);
      return [row];
    });
    fitSteps(box, ["is-tight"]);
    return buildSteps(rows, "all", undefined, (tl, i, at) => {
      // a sheet arrives with its first row
      if (i % perSheet === 0) riseIn(tl, sheets[i / perSheet]!, at);
    }, ctx.art);
  },
};
