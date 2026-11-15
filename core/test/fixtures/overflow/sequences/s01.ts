// Deliberately broken layout for the self-check audit:
// - "พนักงานบริษัทใหม่" in a 120 px box WITHOUT maxWidth: nowrap word spans wider than the box -> text-overflow.
// - "ขอบจอ" starts 40 px before the right stage edge (nowrap) -> clipped by the stage -> overflow-stage.
// - "นอกกล้อง" sits entirely right of the stage (camera territory) -> NOT an issue.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";

export const texts = ["พนักงานบริษัทใหม่", "ขอบจอ", "นอกกล้อง"];

const LABEL = "position:absolute;font-family:var(--font-display);font-size:48px;line-height:var(--lh-th);color:var(--ink)";

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const doc = root.ownerDocument;
  const label = (css: string, text: string) => {
    const el = doc.createElement("div");
    el.className = "label";
    el.style.cssText = `${LABEL};${css}`;
    root.append(el);
    ctx.text.th(el, text);
  };
  label("left:200px;top:200px;width:120px", "พนักงานบริษัทใหม่");
  label("left:1880px;top:600px;white-space:nowrap", "ขอบจอ");
  label("left:2400px;top:600px;white-space:nowrap", "นอกกล้อง");
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  return tl;
}
