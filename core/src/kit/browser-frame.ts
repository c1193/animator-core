// browserFrame(): a browser window drawn around a screen (a recorded demo, a screenshot of an app): a title bar with
// three dots and the page's address, and the screen under it, where the caller puts the picture. Paper and ink of
// the kit's world (--paper, --paper-shade, --ink, --ink-soft): neutral, because it frames the content and means
// nothing itself. Text goes through ctx.text.th.
import type { TextCtx } from "./label.ts";
import { BEAT, EASE, gsap, htmlEl, n3, preroll, tl0, type Box, type Part } from "./util.ts";

/**
 * px. bar: the title bar's height, its bottom rule included; outline: the frame's ink outline (the kit's --line);
 * rule: the bar's bottom rule (--line-thin); dot: a dot's diameter, its outline included; radius: the frame's corners.
 */
export const BROWSER_FRAME = { bar: 56, outline: 3, rule: 2, dot: 14, radius: 18 } as const;

export interface BrowserFrameOpts {
  x: number; y: number; w: number; h: number;
  /** the address shown in the bar (no address: an empty field) */
  url?: string;
  /** the entrance (fade + 24 px rise) at this time; without it the frame is shown as it is, from time 0 */
  at?: number;
  /** the screen's width over its height: the frame is then as large as fits the box with a screen of that shape, centred in it */
  aspect?: number;
}

/**
 * A browser window in the box (x, y, w, h). `screen` is the element under the bar (overflow hidden, ink behind):
 * append the picture to it, at its own (0, 0). `screenBox` is that screen in the same px as the box. With `url`,
 * pass `ctx` (the address goes through th); without one the field is empty.
 */
export function browserFrame(o: BrowserFrameOpts, ctx?: TextCtx): Part<HTMLDivElement> & { screen: HTMLElement; screenBox: Box } {
  const F = BROWSER_FRAME;
  let { x, y, w, h } = o;
  if (o.aspect !== undefined) {
    if (!(o.aspect > 0)) throw new Error(`browserFrame: aspect must be above 0, got ${o.aspect}`);
    const sw = Math.min(w - 2 * F.outline, (h - 2 * F.outline - F.bar) * o.aspect);
    const fw = sw + 2 * F.outline;
    const fh = sw / o.aspect + 2 * F.outline + F.bar;
    x += (w - fw) / 2;
    y += (h - fh) / 2;
    w = fw;
    h = fh;
  }
  const screenBox: Box = { x: x + F.outline, y: y + F.outline + F.bar, w: w - 2 * F.outline, h: h - 2 * F.outline - F.bar };
  if (!(screenBox.w > 0 && screenBox.h > 0)) throw new Error(`browserFrame: the box ${n3(o.w)}×${n3(o.h)} leaves no room for a screen under the bar`);

  const el = htmlEl("div", `position:absolute;left:${n3(x)}px;top:${n3(y)}px;width:${n3(w)}px;height:${n3(h)}px;box-sizing:border-box;`
    + `border:${F.outline}px solid var(--ink);border-radius:${F.radius}px;overflow:hidden;background:var(--paper-shade);`
    + "box-shadow:8px 10px 0 0 color-mix(in srgb, var(--ink) 15%, transparent)", "k-browser");
  // the bar: a flex row of the dots and the address field (the field is a block, so its word spans keep their spaces)
  const bar = htmlEl("div", `position:absolute;left:0;top:0;right:0;height:${F.bar}px;box-sizing:border-box;display:flex;align-items:center;gap:10px;`
    + `padding:0 18px 0 20px;border-bottom:${F.rule}px solid var(--ink);background:var(--paper-shade)`, "k-browser-bar");
  for (let i = 0; i < 3; i++) {
    bar.append(htmlEl("span", `flex:none;width:${F.dot}px;height:${F.dot}px;box-sizing:border-box;border-radius:50%;`
      + `border:${F.rule}px solid var(--ink-soft);background:var(--paper)`, "k-browser-dot"));
  }
  const field = htmlEl("div", "flex:1;min-width:0;margin-left:14px;padding:0 20px;border-radius:999px;background:var(--paper);"
    + "color:var(--ink-soft);font:400 var(--fs-chip)/var(--lh-th) var(--font-body);white-space:nowrap;overflow:hidden", "k-browser-url");
  if (o.url) {
    if (!ctx) throw new Error("browserFrame: a url needs ctx (its text goes through ctx.text.th)");
    ctx.text.th(field, o.url);
  } else {
    // an empty field keeps the height of one line
    field.style.height = "calc(var(--lh-th) * var(--fs-chip))";
  }
  bar.append(field);
  const screen = htmlEl("div", `position:absolute;left:0;top:${F.bar}px;width:${n3(screenBox.w)}px;height:${n3(screenBox.h)}px;`
    + "overflow:hidden;background:var(--ink)", "k-browser-screen");
  el.append(bar, screen);

  const tl = tl0();
  if (o.at !== undefined) {
    gsap.set(el, { autoAlpha: 0, y: 24 });
    tl.to(el, { autoAlpha: 1, y: 0, duration: BEAT.enter, ease: EASE.enter }, o.at);
  }
  preroll(tl);
  return { el, tl, screen, screenBox };
}
