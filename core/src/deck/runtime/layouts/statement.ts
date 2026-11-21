// Layout `statement`: one large sentence with an accent bar down its left edge, and an optional short note under
// it. The bar draws down, then the statement and the note rise in. One hold.
import { wipe } from "../../../kit/fx.ts";
import { htmlEl } from "../../../kit/util.ts";
import { MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

interface StatementParams { text: string; sub?: string }

export const statement: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as StatementParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "statement");
    const quote = htmlEl("div", "", "l-quote");
    const bar = htmlEl("div", "", "l-bar");
    const main = textEl(ctx, "div", "l-statement", p.text);
    quote.append(bar, main);
    box.append(quote);
    const groups: Element[][] = [[main]];
    if (p.sub) {
      const note = textEl(ctx, "div", "l-note", p.sub);
      box.append(note);
      groups.push([note]);
    }
    return buildSteps(groups, "all", (tl) => wipe(tl, bar, 0, { dir: "down", dur: MOTION.enter }));
  },
};
