// Fixture scene: two steps of 0.4 s, each fading one line in.
// Imports the kit and the deck types by relative path until core/src/deck/index.ts exists.
import { steps } from "../../../../../src/kit/index.ts";
import type { SlideCtx } from "../../../../../src/deck/runtime/types.ts";

export const texts = ["Pulse one", "Pulse two"];

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y, w } = ctx.content;
  const s = steps();
  texts.forEach((t, i) => {
    const el = document.createElement("div");
    el.className = "pulse";
    el.style.cssText = `position:absolute;left:${x}px;top:${y + i * 120}px;width:${w}px;font-size:64px;line-height:1.2;color:var(--deck-ink)`;
    ctx.text.th(el, t);
    root.append(el);
    s.step(`pulse-${i + 1}`, (tl) => {
      tl.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, ease: "none" }, 0);
    });
  });
  return s.done();
}
