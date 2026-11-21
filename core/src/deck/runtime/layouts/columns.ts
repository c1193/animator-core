// Layout `columns`: 2 to 4 equal columns across ctx.content, GEOMETRY.columns.gap apart, each on a rule with the
// accent tab: an optional icon (inline SVG markup, resolved by the build) in the accent at GEOMETRY.columns.icon
// px, a heading, an optional text and optional points. `arrows: true` draws an arrow in each gap, on the rule
// line, as part of the later column's group. `build: each` brings one column per press, `all` (the default) every
// column at once. data-x/data-w on a column: the stage box it is drawn at.
import { icon } from "../../../kit/card.ts";
import { htmlEl, n3 } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, gapArrow, layoutBox, slots, stageBox, textEl } from "./shared.ts";

interface ColumnItem { heading: string; text?: string; points?: string[]; icon?: string }
interface ColumnsParams { items: ColumnItem[]; build?: "all" | "each"; arrows?: boolean }

export const columns: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as ColumnsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "columns");
    const { gap } = GEOMETRY.columns;
    const at = slots(ctx.content.w, p.items.length, gap);
    const cols = p.items.map((it, i) => {
      const { x, w } = at[i]!;
      const col = htmlEl("div", `left:${n3(x)}px;width:${n3(w)}px`, "l-col");
      stageBox(col, ctx, { x, w });
      if (it.icon) {
        const ic = icon(it.icon, GEOMETRY.columns.icon, "--deck-accent");
        ic.classList.add("l-icon");
        col.append(ic);
      }
      col.append(textEl(ctx, "div", "l-heading", it.heading));
      if (it.text) col.append(textEl(ctx, "div", "l-coltext", it.text));
      for (const point of it.points ?? []) col.append(textEl(ctx, "div", "l-point", point));
      box.append(col);
      return col;
    });
    // arrow k sits in the gap before column k + 1, on the rule line (the top of the columns)
    const arrows = p.arrows ? at.slice(1).map((s) => gapArrow(box, s.x - gap, 0, gap)) : [];
    return buildSteps(cols.map((c) => [c]), p.build ?? "all", undefined, (tl, i, t) => arrows[i - 1]?.draw(tl, t, MOTION.enter));
  },
};
