// The one entrance of paper pieces and UI: hidden from mount, then a fade and a short rise, no overshoot. HTML pieces
// tween GSAP's autoAlpha and y; SVG pieces tween channels (fader, xform), so their state is a pure function of time.
// The deck's MOTION reads its entrance numbers from RISE, so classic layouts and scenes enter alike.
import { BEAT, EASE, channel, clamp, gsap, n3, svgEl, xform, type Timeline } from "./util.ts";

/** The entrance: how far a piece rises (px), how long it takes (s), how far apart pieces in a row start (s). */
export const RISE = { px: 24, dur: BEAT.enter, each: BEAT.stagger } as const;

/** The hard shadow's colour: ink at 15 %, with no blur (STYLE.md §3). */
export const SHADOW = "color-mix(in srgb, var(--ink) 15%, transparent)";

/** A hard shadow `dx` px right and `dy` px down, as a box-shadow value: `box-shadow:${hard(6, 7)}`. */
export const hard = (dx: number, dy: number): string => `${n3(dx)}px ${n3(dy)}px 0 0 ${SHADOW}`;

/** A piece that is hidden until `show` puts its entrance on a timeline. */
export interface Shown { show(tl: Timeline, at: number): void }

/**
 * A tweenable `{ v }` (0..1, clamped) that drives `el`'s opacity. On an SVG element it writes the `opacity` and
 * `visibility` attributes, on an HTML element the matching style properties. At v = 0 it also writes "hidden", so the
 * element is not painted and the check skips it; any other v writes "inherit", which leaves a hidden ancestor in
 * charge. `init` (default 1) is written at once.
 */
export function fader(el: Element, init = 1): { v: number } {
  const write = el instanceof HTMLElement
    ? (o: string, vis: string) => { el.style.opacity = o; el.style.visibility = vis; }
    : (o: string, vis: string) => { el.setAttribute("opacity", o); el.setAttribute("visibility", vis); };
  return channel(init, (v) => write(n3(clamp(v)), v > 0.001 ? "inherit" : "hidden"));
}

/**
 * Gives the HTML element `el` the kit's entrance. The call itself makes `el` transparent, hidden and `px` (default
 * RISE.px) below its place, so make it while mounting. `show(tl, at)` adds the tween that brings `el` back to full
 * opacity at its place, starting at `at` and lasting RISE.dur.
 */
export function rises<E extends HTMLElement>(el: E, o: { px?: number } = {}): Shown & { el: E } {
  gsap.set(el, { autoAlpha: 0, y: o.px ?? RISE.px });
  return { el, show(tl, at) { tl.to(el, { autoAlpha: 1, y: 0, duration: RISE.dur, ease: EASE.enter }, at); } };
}

/**
 * Wraps the SVG `parts` in a new `<g class="cls">` and gives that group the same entrance rises() gives an HTML
 * element: from creation it is transparent, hidden and RISE.px lower; `show(tl, at)` tweens its opacity and offset
 * back over RISE.dur. Append the returned `el` to a layer yourself.
 */
export function riser(cls: string, ...parts: Element[]): Shown & { el: SVGGElement } {
  const el = svgEl("g", { class: cls });
  el.append(...parts);
  const pos = xform(el, { y: RISE.px });
  const seen = fader(el, 0);
  return {
    el,
    show(tl, at) {
      tl.to(seen, { v: 1, duration: RISE.dur, ease: EASE.enter }, at);
      tl.to(pos, { y: 0, duration: RISE.dur, ease: EASE.enter }, at);
    },
  };
}

/**
 * Adds the entrance of every element of `rows` to `tl`: row i starts at `at + i * each` (`each` defaults to
 * RISE.each) and takes RISE.dur. Put the rows in their starting state with hideRows() while mounting. Gives back the
 * start time of the final row, for placing what follows the list.
 */
export function rowsIn(tl: Timeline, rows: Element[], at: number, each: number = RISE.each): number {
  rows.forEach((r, i) => tl.to(r, { autoAlpha: 1, y: 0, duration: RISE.dur, ease: EASE.enter }, at + i * each));
  return at + Math.max(0, rows.length - 1) * each;
}

/** Sets each element of `rows` to the state rowsIn() starts from: transparent, hidden, `px` lower. Use at mount. */
export function hideRows(rows: Element[], px: number = RISE.px): void {
  for (const r of rows) gsap.set(r, { autoAlpha: 0, y: px });
}

/**
 * Writes visibility "hidden" on `el` now and "inherit" just after time `at` of `tl`. Meant for a part that pops in
 * from scale 0: a stroke shrunk to nothing is still painted, and the check would flag it as a line too thin. The
 * change is a 0.02 s tween beginning at `at` rather than a set, so at `at` itself (often the hold that opens the
 * step) the part stays hidden. Descendants that set visibility="visible" themselves, such as iso blocks and drawn
 * paths, are not covered.
 */
export function hiddenUntil(el: SVGElement, tl: Timeline, at: number): void {
  const on = channel(0, (v) => el.setAttribute("visibility", v > 0 ? "inherit" : "hidden"));
  tl.to(on, { v: 1, duration: 0.02, ease: EASE.linear }, at);
}
