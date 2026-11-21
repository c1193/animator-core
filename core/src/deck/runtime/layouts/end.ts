// Layout `end`: the closing page, built like `title` so the deck opens and closes the same way (chrome off, so it
// draws the slide title itself). The accent bar draws, the headline and the contact lines rise in. One hold.
import { wipe } from "../../../kit/fx.ts";
import { htmlEl, place } from "../../../kit/util.ts";
import { MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { brandMark, buildSteps, layoutBox, textEl } from "./shared.ts";

interface EndParams { lines?: string[] }

export const end: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as EndParams;
    const box = layoutBox(root, ctx, "end");
    const bar = htmlEl("div", "", "l-bar");
    box.append(bar);
    const texts: HTMLElement[] = [];
    if (ctx.slide.title) texts.push(textEl(ctx, "div", "l-headline", ctx.slide.title));
    for (const line of p.lines ?? []) texts.push(textEl(ctx, "div", "l-line", line));
    box.append(...texts);
    const mark = brandMark(root, ctx);
    return buildSteps(texts.map((t) => [t]), "all", (tl) => {
      wipe(tl, bar, 0, { dir: "right", dur: MOTION.enter });
      if (mark) place(tl, mark, 0);
    });
  },
};
