// Calls ctx.text.th on a string missing from `texts` (and from narration/params): "not pre-segmented".
import type { SequenceCtx } from "../../../../src/runtime/index.ts";

export const texts = ["ประกาศแล้ว"];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const el = root.ownerDocument.createElement("div");
  root.append(el);
  ctx.text.th(el, "ข้อความที่ไม่ได้ประกาศ");
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  return tl;
}
