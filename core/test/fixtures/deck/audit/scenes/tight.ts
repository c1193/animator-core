// Fixture scene for the deck audit: a line-height below the font's glyph box (IBM Plex Sans Thai's is 1.65 em, the
// room its Thai marks above and below the line need). Reported: a one-line label whose glyphs hang out of its box
// (text-overflow), and two such labels set one line box apart, whose glyph boxes collide (overlap).
import type { SlideCtx } from "../../../../../src/deck/index.ts";

export const texts = ["A tight line", "Upper tight", "Lower tight"];

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y } = ctx.content;
  const label = (cls: string, text: string, left: number, top: number) => {
    const el = document.createElement("div");
    el.className = cls;
    // 44 px at line-height 1.3: a 57.2 px line box in a 72.6 px glyph box, 7.7 px over each edge
    el.style.cssText = `position:absolute;left:${left}px;top:${top}px;font-size:44px;line-height:1.3;white-space:nowrap;color:var(--deck-ink)`;
    ctx.text.th(el, text);
    root.append(el);
  };
  label("tight", "A tight line", x, y);
  // line boxes touching, glyph boxes 15.4 px into each other
  label("upper-tight", "Upper tight", x + 900, y);
  label("lower-tight", "Lower tight", x + 900, y + 57.2);
  return ctx.gsap.timeline({ paused: true });
}
