// Layout `title`: the opening page (chrome off, so it draws the slide title itself). The accent bar draws, then the
// kicker, the headline and the subtitle rise in, set low on the page; the brand mark sits top-left. One hold.
import { wipe } from "../../../kit/fx.ts";
import { htmlEl, place } from "../../../kit/util.ts";
import { MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { brandMark, buildSteps, layoutBox, textEl } from "./shared.ts";

interface TitleParams { subtitle?: string; kicker?: string }

export const title: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as TitleParams;
    const box = layoutBox(root, ctx, "title");
    const bar = htmlEl("div", "", "l-bar");
    box.append(bar);
    const texts: HTMLElement[] = [];
    if (p.kicker) texts.push(textEl(ctx, "div", "l-kicker", p.kicker));
    if (ctx.slide.title) texts.push(textEl(ctx, "div", "l-headline", ctx.slide.title));
    if (p.subtitle) texts.push(textEl(ctx, "div", "l-subtitle", p.subtitle));
    box.append(...texts);
    const mark = brandMark(root, ctx);
    return buildSteps(texts.map((t) => [t]), "all", (tl) => {
      wipe(tl, bar, 0, { dir: "right", dur: MOTION.enter });
      if (mark) place(tl, mark, 0);
    });
  },
};
