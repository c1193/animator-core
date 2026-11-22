// Layout `columns`: 2 to 4 equal columns across ctx.content, GEOMETRY.columns.gap apart. Each is a banner with the
// column's name over a sheet of paper with its text and points; an optional icon (a picture, in its own colours)
// stands on the sheet's top edge at the right. A column with only a heading is the banner alone. `arrows: true`
// draws an ink arrow in each gap, level with the banners, as part of the later column's group. `build: each`
// brings one column per press, `all` (the default) every column at once. The sheets are equally tall (the tallest
// column's). data-x/data-w on a column: the stage box it is drawn at.
import { htmlEl, n3 } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { Picture, SlideModule } from "../types.ts";
import { banner, buildSteps, gapArrow, iconEl, layoutBox, plate, slots, stageBox, textEl } from "./shared.ts";

interface ColumnItem { heading: string; text?: string; points?: string[]; icon?: Picture }
interface ColumnsParams { items: ColumnItem[]; build?: "all" | "each"; arrows?: boolean }

/** The head row (banner and icon) is this tall, px: with an icon in any column, without one. styles.css reads it as --l-head. */
const HEAD = { icon: 78, plain: 54 };

export const columns: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as ColumnsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "columns");
    const { gap, icon } = GEOMETRY.columns;
    const at = slots(ctx.content.w, p.items.length, gap);
    const head = p.items.some((it) => it.icon !== undefined) ? HEAD.icon : HEAD.plain;
    box.style.setProperty("--l-head", `${n3(head)}px`);
    box.style.setProperty("--l-cols", `repeat(${p.items.length}, minmax(0, 1fr))`);
    box.style.setProperty("--l-gap", `${n3(gap)}px`);
    const cols = p.items.map((it, i) => {
      const { x, w } = at[i]!;
      const col = htmlEl("div", "", "l-col");
      stageBox(col, ctx, { x, w });
      const top = htmlEl("div", "", "l-col-head");
      top.append(banner(ctx, it.heading, "l-heading"));
      if (it.icon !== undefined) top.append(iconEl(it.icon, icon));
      col.append(top);
      if (it.text || it.points?.length) {
        const sheet = plate("l-col-sheet");
        if (it.text) sheet.append(textEl(ctx, "div", "l-coltext", it.text));
        for (const point of it.points ?? []) sheet.append(textEl(ctx, "div", "l-point", point));
        col.append(sheet);
      }
      box.append(col);
      return col;
    });
    // arrow k sits in the gap before column k + 1, level with the banners (the bottom of the head row)
    const arrows = p.arrows ? at.slice(1).map((s) => gapArrow(box, s.x - gap, head - 27, gap)) : [];
    return buildSteps(cols.map((c) => [c]), p.build ?? "all", undefined, (tl, i, t) => arrows[i - 1]?.draw(tl, t + MOTION.stagger, MOTION.enter));
  },
};
