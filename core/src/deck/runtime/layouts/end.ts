// Layout `end`: the closing page, built like `title` so the deck opens and closes the same way (chrome off, so it
// draws the slide title itself). The headline, then each of `lines` as a pill (a name: an address, a person, a
// link), rise in; the brand mark sits top-left. With `art` the art column stands beside the text. One hold.
import { place } from "../../../kit/util.ts";
import type { SlideModule } from "../types.ts";
import { brandMark, buildSteps, displayEl, flowLabel, layoutBox } from "./shared.ts";

interface EndParams { lines?: string[] }

export const end: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as EndParams;
    const box = layoutBox(root, ctx, "end");
    const texts: HTMLElement[] = [];
    if (ctx.slide.title) texts.push(displayEl(ctx, "div", "l-headline", ctx.slide.title));
    for (const line of p.lines ?? []) texts.push(flowLabel(ctx, line, { variant: "pill", size: "md" }, "l-line").el);
    box.append(...texts);
    const mark = brandMark(root, ctx);
    return buildSteps(texts.map((t) => [t]), "all", mark ? (tl) => place(tl, mark, 0) : undefined, undefined, ctx.art);
  },
};
