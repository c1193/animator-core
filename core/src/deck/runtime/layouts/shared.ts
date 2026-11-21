// Pieces every classic layout shares: the layout box, text blocks, the brand mark, equal slots, gap arrows and
// the press-by-press build. Browser code, deterministic (slide-module rules). Positions come from ctx.content,
// FRAME and GEOMETRY; everything else inside the layout box is laid out by styles.css with the deck tokens, so one
// pass there retunes every layout.
import { stagger } from "../../../kit/fx.ts";
import { logo } from "../../../kit/logo.ts";
import { arrow, type DrawnPath } from "../../../kit/path.ts";
import { steps } from "../../../kit/steps.ts";
import { doc, htmlEl, n3, svgEl, type Part, type Timeline } from "../../../kit/util.ts";
import { FRAME, GEOMETRY, MOTION } from "../motion.ts";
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

/** `n` equal slots across `width`, `gap` apart: x from the left edge. */
export function slots(width: number, n: number, gap: number): { x: number; w: number }[] {
  const w = (width - (n - 1) * gap) / n;
  return Array.from({ length: n }, (_, i) => ({ x: i * (w + gap), w }));
}

/** Writes the stage box of an element laid out at `b` (ctx.content px) as data-x/y/w/h, the fields given. */
export function stageBox(el: HTMLElement, ctx: SlideCtx, b: { x: number; y?: number; w?: number; h?: number }): void {
  el.dataset.x = n3(ctx.content.x + b.x);
  if (b.y !== undefined) el.dataset.y = n3(ctx.content.y + b.y);
  if (b.w !== undefined) el.dataset.w = n3(b.w);
  if (b.h !== undefined) el.dataset.h = n3(b.h);
}

/**
 * A straight kit arrow across a gap of `len` px starting at `x`, centred on `y` (px in `parent`), in its own
 * `svg.l-arrow` appended to `parent` (GEOMETRY.arrow: box height, inset from each end, stroke). It shows as it is
 * until the caller draws it with `draw(tl, at)`, which hides it from then (at mount) until `at`.
 */
export function gapArrow(parent: HTMLElement, x: number, y: number, len: number): DrawnPath {
  const { h, inset, stroke } = GEOMETRY.arrow;
  const svg = svgEl("svg", { class: "l-arrow", width: n3(len), height: n3(h), viewBox: `0 0 ${n3(len)} ${n3(h)}` }, parent.ownerDocument);
  svg.style.cssText = `left:${n3(x)}px;top:${n3(y - h / 2)}px;width:${n3(len)}px;height:${n3(h)}px`;
  const a = arrow({ x: inset, y: h / 2 }, { x: len - inset, y: h / 2 }, { bend: 0, color: "--deck-ink-soft", width: stroke });
  svg.append(a.el);
  parent.append(svg);
  return a;
}

/**
 * The build of a classic layout. `all`: one step in which `lead` (if any) runs, then every element of every group
 * rises in (fade + 24 px, MOTION.stagger apart). `each`: the first step is `lead` plus group 0, then one step per
 * remaining group (no groups: as `all`). A hold at the end of each step. Elements start hidden (set now, at mount).
 * `enter` (optional) adds a group's own tweens (a draw, a wipe, a count) at the moment the group starts: in `each`
 * the start of its step (after `lead` in the first), in `all` when the group's first element starts to rise.
 */
export function buildSteps(
  groups: Element[][], mode: "all" | "each", lead?: (tl: Timeline) => void, enter?: (tl: Timeline, group: number, at: number) => void,
): { tl: Timeline; holds: number[] } {
  const rise = (tl: Timeline, els: Element[], at: number) => {
    if (els.length) stagger(tl, els as (HTMLElement | SVGElement)[], at, { kind: "rise", each: MOTION.stagger });
  };
  const s = steps();
  if (mode === "all" || groups.length === 0) {
    s.step("all", (tl) => {
      lead?.(tl);
      const at = tl.duration();
      let before = 0;
      groups.forEach((g, i) => {
        enter?.(tl, i, at + before * MOTION.stagger);
        before += g.length;
      });
      rise(tl, groups.flat(), at);
    });
  } else {
    groups.forEach((g, i) => s.step(`group-${i}`, (tl) => {
      if (i === 0) lead?.(tl);
      const at = tl.duration();
      enter?.(tl, i, at);
      rise(tl, g, at);
    }));
  }
  const { tl, holds } = s.done();
  return { tl, holds };
}
