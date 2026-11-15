// A 200x200 #ff0000 square moving linearly x 0 -> 1720 over the whole sequence (top 440: covers y 540).
import type { SequenceCtx } from "../../../../src/runtime/index.ts";

export const texts: string[] = [];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const sq = root.ownerDocument.createElement("div");
  sq.className = "red-square";
  sq.style.cssText = "position:absolute;left:0;top:440px;width:200px;height:200px;background:#ff0000";
  root.append(sq);
  const tl = ctx.gsap.timeline({ paused: true });
  tl.fromTo(sq, { x: 0 }, { x: 1720, duration: ctx.duration, ease: "none", immediateRender: true }, 0);
  return tl;
}
