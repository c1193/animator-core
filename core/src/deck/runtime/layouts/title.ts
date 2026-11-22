// Layout `title`: the opening page (chrome off, so it draws the slide title itself). The text is set low on the
// left, straight on the table: the kicker as a banner (the name of the occasion), the headline, the subtitle; the
// brand mark sits top-left. With `art` (the slide's common field) the art column stands beside the text. One hold.
import { place } from "../../../kit/util.ts";
import type { SlideModule } from "../types.ts";
import { banner, brandMark, buildSteps, displayEl, layoutBox, textEl } from "./shared.ts";

interface TitleParams { subtitle?: string; kicker?: string }

export const title: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as TitleParams;
    const box = layoutBox(root, ctx, "title");
    const texts: HTMLElement[] = [];
    if (p.kicker) texts.push(banner(ctx, p.kicker, "l-kicker"));
    if (ctx.slide.title) texts.push(displayEl(ctx, "div", "l-headline", ctx.slide.title));
    if (p.subtitle) texts.push(textEl(ctx, "div", "l-subtitle", p.subtitle));
    box.append(...texts);
    const mark = brandMark(root, ctx);
    return buildSteps(texts.map((t) => [t]), "all", mark ? (tl) => place(tl, mark, 0) : undefined, undefined, ctx.art);
  },
};
