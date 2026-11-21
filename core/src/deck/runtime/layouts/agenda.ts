// Layout `agenda`: the talk's sections in order, one row each (number, label, optional tag chip, optional minutes).
// With `current` (1-based) it doubles as a section divider: that row takes the accent, the others step back to
// --deck-ink-soft (colour only: opacity belongs to the entrance). One hold.
// LISTS.agendaSplit items or more (the loader accepts up to 12) are set in two columns: `is-split` on the box and
// --l-rows (rows per column, the left one filled first) for the CSS grid. The rows stay in order in the DOM.
// data-n on the box is the item count.
import { htmlEl } from "../../../kit/util.ts";
import { LISTS } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

interface AgendaItem { label: string; tag?: string; minutes?: number }
interface AgendaParams { items: AgendaItem[]; current?: number }

export const agenda: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as AgendaParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "agenda");
    const n = p.items.length;
    box.dataset.n = String(n);
    if (n >= LISTS.agendaSplit) {
      box.classList.add("is-split");
      box.style.setProperty("--l-rows", String(Math.ceil(n / 2)));
    }
    if (p.current !== undefined) box.classList.add("has-current");
    const rows = p.items.map((it, i) => {
      const row = htmlEl("div", "", "l-row");
      if (p.current !== undefined) row.dataset.current = String(i + 1 === p.current);
      row.append(textEl(ctx, "div", "l-num", String(i + 1)), textEl(ctx, "div", "l-label", it.label));
      if (it.tag) row.append(textEl(ctx, "div", "deck-chip l-tag", it.tag));
      if (it.minutes !== undefined) row.append(textEl(ctx, "div", "l-minutes", `${it.minutes} min`));
      box.append(row);
      return [row];
    });
    return buildSteps(rows, "all");
  },
};
