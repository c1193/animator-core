// Pieces every classic layout shares: the layout box, text blocks, the paper vessels (plate, banner, badge), marks,
// the brand mark, equal slots, gap arrows, the fit steps and the press-by-press build. Browser code, deterministic
// (slide-module rules). Positions come from ctx.content, FRAME and GEOMETRY; everything else inside the layout box
// is laid out by styles.css with the deck tokens, so one pass there retunes every layout.
// The vessels follow the Explainer Kit's grammar (core/kit/STYLE.md), each used for what it means: a plate is a
// sheet of paper holding the content, a plate with an accent bar states a fact, a banner names a group, a badge
// numbers a sequence, a pill names a thing, a sticky note is an aside.
import { stagger } from "../../../kit/fx.ts";
import { label, type Label, type LabelOpts } from "../../../kit/label.ts";
import { logo } from "../../../kit/logo.ts";
import { arrow, type DrawnPath } from "../../../kit/path.ts";
import { steps } from "../../../kit/steps.ts";
import { EASE, channel, doc, htmlEl, n3, place, svgEl, type Part, type Timeline } from "../../../kit/util.ts";
import { picture } from "../art.ts";
import { FRAME, GEOMETRY, MOTION, REST } from "../motion.ts";
import { hasThai } from "../text.ts";
import type { Picture, SlideCtx } from "../types.ts";

/** `div.deck-layout.layout-<name>` filling ctx.content, appended to `root`. */
export function layoutBox(root: HTMLElement, ctx: SlideCtx, name: string): HTMLDivElement {
  const b = ctx.content;
  const box = htmlEl("div", `left:${n3(b.x)}px;top:${n3(b.y)}px;width:${n3(b.w)}px;height:${n3(b.h)}px`, `deck-layout layout-${name}`, root.ownerDocument);
  if (ctx.art) box.classList.add("has-art");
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

/**
 * A display line (a headline, the statement): textEl, marked `is-latin` when its text has no Thai. styles.css sets
 * those lines tighter: Thai needs the face's whole glyph box for the marks it stacks above and below a line, and
 * Latin set that loose falls apart at display sizes. The page title does the same (chrome.ts).
 */
export function displayEl(ctx: SlideCtx, tag: string, cls: string, text: string): HTMLElement {
  const el = textEl(ctx, tag, cls, text);
  if (!hasThai(text)) el.classList.add("is-latin");
  return el;
}

/** A sheet of paper (`div.d-plate`): ink outline, hard shadow. `bar`: with the accent bar down its left edge. */
export function plate(cls: string, bar = false): HTMLDivElement {
  return htmlEl("div", "", `d-plate${bar ? " has-bar" : ""} ${cls}`);
}

/** A banner (`div.d-banner`, the kit's notched ribbon, set in flow so a long name wraps): the name of a group. */
export function banner(ctx: SlideCtx, text: string, cls = ""): HTMLElement {
  return textEl(ctx, "div", `d-banner${cls ? ` ${cls}` : ""}`, text);
}

/** A number badge (`div.d-badge`): a place in a sequence. The number is text like any other (through th). */
export function badge(ctx: SlideCtx, n: number, cls = ""): HTMLElement {
  return textEl(ctx, "div", `d-badge${cls ? ` ${cls}` : ""}`, String(n));
}

/**
 * A kit label set in flow: the kit places a label absolutely at a point; here its element is a flex or block child
 * of the layout, at its natural size. No entrance of its own (the layout rises it with the text around it).
 */
export function flowLabel(ctx: SlideCtx, text: string, o: Omit<LabelOpts, "x" | "y" | "anchor" | "enter">, cls = ""): Label {
  const l = label(ctx, text, { ...o, x: 0, y: 0, anchor: "top-left" });
  l.el.style.position = "relative";
  l.el.style.transform = "none";
  l.el.classList.add("d-label");
  if (cls) l.el.classList.add(cls);
  return l;
}

/**
 * An item's picture (`icon` in the yaml, a Picture after the build) `h` px tall, class `l-icon`. Its width follows
 * the picture's shape: a layout that gives the icon a slot of its own passes `maxW`, the widest it may be (a wider
 * picture is drawn less tall, and is then centred in the slot's height: its margins make up the `h` px); in a row
 * that makes room for it (agenda, a scaled timeline, a column's head) it is left as wide as it comes.
 */
export function iconEl(icon: Picture, h: number, maxW?: number): HTMLElement {
  const el = picture(icon, h, { cls: "l-icon", ...(maxW === undefined ? {} : { maxW }) });
  const short = h - parseFloat(el.style.height);
  if (short > 0.5) el.style.margin = `${n3(short / 2)}px 0`;
  return el;
}

/**
 * Wraps the words of `el` (just filled by th() with `text`) that spell `phrase` in a `span.d-mark`, widened to
 * whole words, and returns it; null when the phrase is not in the text (the loader refuses that) or covers no word.
 * The mark is inline, so it follows the text when it wraps. `swipe()` draws it.
 */
export function markPhrase(el: HTMLElement, text: string, phrase: string): HTMLElement | null {
  const start = text.indexOf(phrase);
  if (start < 0 || phrase === "") return null;
  const end = start + phrase.length;
  const nodes = [...el.childNodes];
  let pos = 0;
  let first = -1;
  let last = -1;
  nodes.forEach((n, i) => {
    const len = (n.textContent ?? "").length;
    // a word span that shares at least one character with the phrase
    if (n.nodeType === 1 && pos < end && pos + len > start) {
      if (first < 0) first = i;
      last = i;
    }
    pos += len;
  });
  if (first < 0) return null;
  const mark = htmlEl("span", "", "d-mark", el.ownerDocument);
  el.insertBefore(mark, nodes[first]!);
  for (let i = first; i <= last; i++) mark.append(nodes[i]!);
  return mark;
}

/**
 * The marker swipe on a `span.d-mark`: the highlighter's band (styles.css) grows left to right behind the words,
 * from `at`, like the kit's highlight(). Hidden from mount until then. A pure function of timeline time.
 */
export function swipe(tl: Timeline, mark: HTMLElement, at: number, dur = 0.5): void {
  const c = channel(0, (p) => { mark.style.backgroundSize = `${n3(p * 100)}% 47%`; });
  tl.to(c, { v: 1, duration: dur, ease: EASE.enter }, at);
}

/** The classic entrance for one element at `at` (fade + rise): for a sheet that arrives with the first of its rows. Hidden from mount until then. */
export function riseIn(tl: Timeline, el: HTMLElement | SVGElement, at: number): void {
  stagger(tl, [el], at, { kind: "rise", each: MOTION.stagger });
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
 * `svg.l-arrow` appended to `parent` (GEOMETRY.arrow: box height, inset from each end, stroke). Solid ink: the
 * kit's line for what people do. It shows as it is until the caller draws it with `draw(tl, at)`, which hides it
 * from then (at mount) until `at`.
 */
export function gapArrow(parent: HTMLElement, x: number, y: number, len: number): DrawnPath {
  const { h, inset, stroke } = GEOMETRY.arrow;
  const svg = svgEl("svg", { class: "l-arrow", width: n3(len), height: n3(h), viewBox: `0 0 ${n3(len)} ${n3(h)}` }, parent.ownerDocument);
  svg.style.cssText = `left:${n3(x)}px;top:${n3(y - h / 2)}px;width:${n3(len)}px;height:${n3(h)}px`;
  const a = arrow({ x: inset, y: h / 2 }, { x: len - inset, y: h / 2 }, { bend: 0, color: "--deck-ink", width: stroke });
  svg.append(a.el);
  parent.append(svg);
  return a;
}

/**
 * Steps a layout down while its content is taller than its box (ctx.content): adds the classes of `classes` one
 * after the other until it fits (styles.css makes each a smaller setting). Measured, so it acts only where the slide
 * is mounted laid out (the player's live mount, fonts loaded); elsewhere (the probe mount, tests without a layout
 * engine) it is a no-op. Call it before the build: the entrance offsets are not set yet. It never changes the DOM
 * structure, so the holds are the same either way. Returns whether the content fits at the end.
 */
export function fitSteps(box: HTMLElement, classes: string[]): boolean {
  if (!(box.clientHeight > 0)) return true;
  const fits = () => box.scrollHeight <= box.clientHeight + 1;
  for (const cls of classes) {
    if (fits()) return true;
    box.classList.add(cls);
  }
  return fits();
}

/**
 * Rests a layout that is shorter than its box at REST.share of the free height: the box (and with it everything the
 * layout placed in it) moves down by that much, and the stage positions on its parts (data-y) follow. Measured from
 * the laid-out heights, which entrance offsets do not change, so the player calls it once the layout is mounted; a
 * no-op where nothing is laid out (the probe mount, tests without a layout engine) and when the content fills the
 * box or runs past it. Returns the px moved.
 */
export function restBox(box: HTMLElement): number {
  if (!(box.clientHeight > 0)) return 0;
  let used = 0;
  for (const c of box.children) if (c instanceof HTMLElement) used = Math.max(used, c.offsetTop + c.offsetHeight);
  const dy = Math.round((box.clientHeight - used) * REST.share);
  if (!(used > 0) || dy < 1) return 0;
  box.style.top = `${n3(parseFloat(box.style.top) + dy)}px`;
  for (const el of box.querySelectorAll<HTMLElement>("[data-y]")) el.dataset.y = n3(Number(el.dataset.y) + dy);
  return dy;
}

/**
 * The build of a classic layout. `all`: one step in which `lead` (if any) runs, then every element of every group
 * rises in (fade + 24 px, MOTION.stagger apart). `each`: the first step is `lead` plus group 0, then one step per
 * remaining group (no groups: as `all`). A hold at the end of each step. Elements start hidden (set now, at mount).
 * `enter` (optional) adds a group's own tweens (a draw, a wipe, a count) at the moment the group starts: in `each`
 * the start of its step (after `lead` in the first), in `all` when the group's first element starts to rise.
 * `art` (ctx.art, the slide's art column) plays from the start of the first step, beside the lead and the first
 * group, and the step lasts at least as long as it does: the art has finished by the first hold.
 */
export function buildSteps(
  groups: Element[][], mode: "all" | "each", lead?: (tl: Timeline) => void, enter?: (tl: Timeline, group: number, at: number) => void,
  art?: { tl: Timeline },
): { tl: Timeline; holds: number[] } {
  const rise = (tl: Timeline, els: Element[], at: number) => {
    if (els.length) stagger(tl, els as (HTMLElement | SVGElement)[], at, { kind: "rise", each: MOTION.stagger });
  };
  const s = steps();
  if (mode === "all" || groups.length === 0) {
    s.step("all", (tl) => {
      lead?.(tl);
      const at = tl.duration();
      if (art) place(tl, art, 0);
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
      if (i === 0 && art) place(tl, art, 0);
      enter?.(tl, i, at);
      rise(tl, g, at);
    }));
  }
  const { tl, holds } = s.done();
  return { tl, holds };
}
