// Layout `table`: a sheet of paper with a header band over an ink rule, then the rows, a thin rule between them, on
// one column template (`widths`: relative weights, equal by default). The sheet, the header and its rule enter
// first; `build: rows` brings row 0 with them and then one row per press, `all` (the default) the whole table at
// once. `emphasis` (a 0-based column) marks that column's cells data-emphasis: styles.css tints it with the accent
// and sets it in 600. Cells wrap and rows grow (styles.css). A table that would pass ctx.content's bottom steps
// its font down from --fs-deck-body, GEOMETRY.table.step px at a time, to GEOMETRY.table.floor and no further (the
// check reports what still does not fit). That is measured at mount, so it acts only where the slide is mounted
// laid out (the player's live mount); elsewhere it is a no-op.
import { stagger, wipe } from "../../../kit/fx.ts";
import { htmlEl, n3 } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, plate, textEl } from "./shared.ts";

interface TableParams { columns: string[]; rows: string[][]; build?: "all" | "rows"; emphasis?: number; widths?: number[] }

export const table: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as TableParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "table");
    const grid = plate("l-table");
    grid.style.setProperty("--l-cols", p.columns.map((_, i) => `minmax(0, ${n3(p.widths?.[i] ?? 1)}fr)`).join(" "));
    const line = (cls: string, cellCls: string, cells: string[]) => {
      const el = htmlEl("div", "", cls);
      cells.forEach((text, i) => {
        // an empty cell ("") is a cell with no text
        const cell = text === "" ? htmlEl("div", "", cellCls) : textEl(ctx, "div", cellCls, text);
        if (i === p.emphasis) cell.dataset.emphasis = "";
        el.append(cell);
      });
      return el;
    };
    const head = line("l-thead", "l-th", p.columns);
    const rule = htmlEl("div", "", "l-rule");
    const rows = p.rows.map((r) => line("l-tr", "l-td", r));
    grid.append(head, rule, ...rows);
    box.append(grid);
    stepDown(grid, ctx.content.h);
    return buildSteps(rows.map((r) => [r]), p.build === "rows" ? "each" : "all", (tl) => {
      // the sheet lands with its header; the ink rule under the header draws across it
      stagger(tl, [grid], 0, { kind: "rise", each: MOTION.stagger });
      wipe(tl, rule, 0, { dir: "right", dur: MOTION.enter });
    });
  },
};

/** Steps `table`'s font size down while it is taller than `maxH`. Nothing laid out (offsetHeight 0): no-op. */
function stepDown(table: HTMLElement, maxH: number): void {
  const view = table.ownerDocument.defaultView;
  if (!view || !(table.offsetHeight > maxH)) return;
  const { step, floor } = GEOMETRY.table;
  let size = parseFloat(view.getComputedStyle(table).fontSize);
  while (table.offsetHeight > maxH && size > floor) {
    size = Math.max(floor, size - step);
    table.style.fontSize = `${n3(size)}px`;
  }
}
