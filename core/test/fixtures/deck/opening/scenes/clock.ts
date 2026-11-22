// Fixture scene: one 2 s step whose timeline time is written into root.dataset.t (through a kit channel), so a test
// can read the slide clock from the page. A plain block fades in over the same 2 s.
import { channel, steps, type SlideCtx } from "../../../../../src/deck/index.ts";

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y, w, h } = ctx.content;
  const block = document.createElement("div");
  block.className = "clock-block";
  block.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:var(--deck-accent)`;
  root.append(block);
  const clock = channel(0, (v) => { root.dataset.t = String(v); });
  const s = steps();
  s.step("clock", (tl) => {
    tl.to(clock, { v: 2, duration: 2, ease: "none" }, 0);
    tl.fromTo(block, { autoAlpha: 0 }, { autoAlpha: 1, duration: 2, ease: "none" }, 0);
  });
  return s.done();
}
