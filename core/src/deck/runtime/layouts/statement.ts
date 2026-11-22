// Layout `statement`: one large sentence on a sheet of paper with the accent bar down its left edge (a fact, stated),
// and an optional short note (`sub`) as a sticky note taped to the sheet's lower corner (an aside). `mark` is a
// phrase of the sentence: the highlighter swipes it as the sentence lands. A sentence too long for ctx.content steps
// its size down (fitSteps); past that the check reports it. With `art` the art column stands beside it. One hold.
import { htmlEl } from "../../../kit/util.ts";
import { MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, displayEl, fitSteps, flowLabel, layoutBox, markPhrase, plate, swipe } from "./shared.ts";

interface StatementParams { text: string; sub?: string; mark?: string }

/** The widest the aside may be, px, and its share of the sheet when that is narrower. */
const ASIDE = { w: 560, share: 0.62 };

export const statement: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as StatementParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "statement");
    const quote = plate("l-quote", true);
    const main = displayEl(ctx, "div", "l-statement", p.text);
    const mark = p.mark ? markPhrase(main, p.text, p.mark) : null;
    quote.append(main);
    // the sheet and its note are one stack, as wide as the sheet: the note is taped to the sheet's lower right corner
    const stack = htmlEl("div", "", "l-stack");
    stack.append(quote);
    box.append(stack);
    const groups: Element[][] = [[quote]];
    if (p.sub) {
      const note = flowLabel(ctx, p.sub, { variant: "sticky", maxWidth: Math.min(ASIDE.w, Math.round(ctx.content.w * ASIDE.share)) }, "l-note");
      stack.append(note.el);
      groups.push([note.el]);
    }
    fitSteps(box, ["is-compact", "is-tight"]);
    return buildSteps(groups, "all", undefined, (tl, i, at) => {
      if (i === 0 && mark) swipe(tl, mark, at + MOTION.enter * 0.6);
    }, ctx.art);
  },
};
