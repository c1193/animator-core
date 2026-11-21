// Fixture scene: two steps of 0.4 s, each fading one line in.
// Imports only the scene entry point, by relative path, as every deck scene does.
import { steps, type SlideCtx } from "../../../../../src/deck/index.ts";

export const texts = ["Pulse one", "Pulse two"];

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y, w } = ctx.content;
  const s = steps();
  texts.forEach((t, i) => {
    const el = document.createElement("div");
    el.className = "pulse";
    el.style.cssText = `position:absolute;left:${x}px;top:${y + i * 120}px;width:${w}px;font-size:64px;line-height:1.65;color:var(--deck-ink)`;
    ctx.text.th(el, t);
    root.append(el);
    s.step(`pulse-${i + 1}`, (tl) => {
      tl.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, ease: "none" }, 0);
    });
  });
  return s.done();
}
