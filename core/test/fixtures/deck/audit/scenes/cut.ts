// Fixture scene for the deck audit: a block one line tall holding two lines. Its text is cut off (it runs out of
// its box), which is reported as text-overflow.
import type { SlideCtx } from "../../../../../src/deck/index.ts";

export const texts = ["Two lines of text in a box that is one line tall"];

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y } = ctx.content;
  const el = document.createElement("div");
  el.className = "one-line";
  // 44 px at line-height 1.65: one line is 72.6 px; 600 px wide wraps this sentence onto two
  el.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:600px;height:73px;font-size:44px;line-height:1.65;color:var(--deck-ink)`;
  ctx.text.th(el, texts[0]!);
  root.append(el);
  return ctx.gsap.timeline({ paused: true });
}
