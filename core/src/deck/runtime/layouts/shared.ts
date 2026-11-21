// Pieces every classic layout shares: the layout box, text blocks, the brand mark and the press-by-press build.
// Browser code, deterministic (slide-module rules). Positions come from ctx.content and FRAME; everything inside
// the layout box is laid out by styles.css with the deck tokens, so one pass there retunes every layout.
import { stagger } from "../../../kit/fx.ts";
import { logo } from "../../../kit/logo.ts";
import { steps } from "../../../kit/steps.ts";
import { doc, htmlEl, n3, type Part, type Timeline } from "../../../kit/util.ts";
import { FRAME, MOTION } from "../motion.ts";
import type { SlideCtx } from "../types.ts";

/** `div.deck-layout.layout-<name>` filling ctx.content, appended to `root`. */
export function layoutBox(root: HTMLElement, ctx: SlideCtx, name: string): HTMLDivElement {
  const b = ctx.content;
  const box = htmlEl("div", `left:${n3(b.x)}px;top:${n3(b.y)}px;width:${n3(b.w)}px;height:${n3(b.h)}px`, `deck-layout layout-${name}`, root.ownerDocument);
  root.append(box);
  return box;
}

/**
 * A `tag` element of class `cls` whose text goes through ctx.text.th (word spans). Pass a block tag (div), or a
 * class that styles.css makes a block: text holders are never flex containers (spec §10). `maxWidth` goes to th()
 * for its over-long-word check, which measures, so it only acts on an element that is already laid out.
 */
export function textEl(ctx: SlideCtx, tag: string, cls: string, text: string, maxWidth?: number): HTMLElement {
  const el = doc().createElement(tag);
  el.className = cls;
  ctx.text.th(el, text, maxWidth === undefined ? undefined : { maxWidth });
  return el;
}

/** The deck's brand mark in the FRAME.logo slot, appended to `root` and hidden until its tl runs; null without one. */
export function brandMark(root: HTMLElement, ctx: SlideCtx): Part | null {
  const m = ctx.brand?.logo;
  if (!m) return null;
  const s = FRAME.logo;
  const part = logo({ href: m.url, w: m.w, h: m.h }, { x: s.x, y: s.y, h: Math.min(s.h, s.w * (m.h / m.w)) });
  root.append(part.el);
  return part;
}

/**
 * The build of a classic layout. `all`: one step in which `lead` (if any) runs, then every element of every group
 * rises in (fade + 24 px, MOTION.stagger apart). `each`: the first step is `lead` plus group 0, then one step per
 * remaining group (no groups: as `all`). A hold at the end of each step. Elements start hidden (set now, at mount).
 */
export function buildSteps(groups: Element[][], mode: "all" | "each", lead?: (tl: Timeline) => void): { tl: Timeline; holds: number[] } {
  const rise = (tl: Timeline, els: Element[]) => {
    if (els.length) stagger(tl, els as (HTMLElement | SVGElement)[], tl.duration(), { kind: "rise", each: MOTION.stagger });
  };
  const s = steps();
  if (mode === "all" || groups.length === 0) {
    s.step("all", (tl) => {
      lead?.(tl);
      rise(tl, groups.flat());
    });
  } else {
    groups.forEach((g, i) => s.step(`group-${i}`, (tl) => {
      if (i === 0) lead?.(tl);
      rise(tl, g);
    }));
  }
  const { tl, holds } = s.done();
  return { tl, holds };
}
