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
 * An opacity channel on `el`: the `opacity` and `visibility` attributes on SVG, the same style properties on HTML.
 * At 0 the element is hidden (not drawn, so the check does not count it); above 0 its visibility is "inherit", so a
 * hidden ancestor still hides it.
 */
export function fader(el: Element, init = 1): { v: number } {
  const write = el instanceof HTMLElement
    ? (o: string, vis: string) => { el.style.opacity = o; el.style.visibility = vis; }
    : (o: string, vis: string) => { el.setAttribute("opacity", o); el.setAttribute("visibility", vis); };
  return channel(init, (v) => write(n3(clamp(v)), v > 0.001 ? "inherit" : "hidden"));
}

/** An HTML piece with the entrance: hidden and `px` (default RISE.px) low from now on, `show` fades and raises it. */
export function rises<E extends HTMLElement>(el: E, o: { px?: number } = {}): Shown & { el: E } {
  gsap.set(el, { autoAlpha: 0, y: o.px ?? RISE.px });
  return { el, show(tl, at) { tl.to(el, { autoAlpha: 1, y: 0, duration: RISE.dur, ease: EASE.enter }, at); } };
}

/**
 * SVG `parts` in one group (class `cls`) that enter as one piece: hidden and RISE.px low from now on, `show` fades
 * and raises the group, at the pace of rises().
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
 * Rows (inside a sheet, a list) entering one after the other from `at`, `each` s apart (default RISE.each). Hide
 * them with hideRows() at mount. Returns the time the last row starts.
 */
export function rowsIn(tl: Timeline, rows: Element[], at: number, each: number = RISE.each): number {
  rows.forEach((r, i) => tl.to(r, { autoAlpha: 1, y: 0, duration: RISE.dur, ease: EASE.enter }, at + i * each));
  return at + Math.max(0, rows.length - 1) * each;
}

/** Hides rows until rowsIn(): call it once, at mount. */
export function hideRows(rows: Element[], px: number = RISE.px): void {
  for (const r of rows) gsap.set(r, { autoAlpha: 0, y: px });
}

/**
 * `el` is not drawn at all until `at`, then it is (visibility "inherit"). For a part that pops in from scale 0: at
 * scale 0 its strokes would still be drawn, as lines 0 px wide, and the check would report them. The switch is a
 * short tween starting at `at`, not a set, so the part is still hidden at `at` itself (a hold at the start of the
 * step that shows it). A descendant that writes its own visibility="visible" (an iso block, a drawn path) is not
 * hidden by it.
 */
export function hiddenUntil(el: SVGElement, tl: Timeline, at: number): void {
  const on = channel(0, (v) => el.setAttribute("visibility", v > 0 ? "inherit" : "hidden"));
  tl.to(on, { v: 1, duration: 0.02, ease: EASE.linear }, at);
}
