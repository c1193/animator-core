// E2E sequence 2: nested beat-param strings (panel.label, panel.tags[0]) rendered with ctx.text.th.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";

export const texts = ["สถานะ"];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const doc = root.ownerDocument;
  const panel = ctx.beats[0]!.params.panel as { label: string; tags: string[] };
  const box = doc.createElement("div");
  box.style.cssText = "position:absolute;left:460px;top:300px;width:1000px;text-align:center;" +
    "font-family:var(--font-display);font-size:var(--fs-title);line-height:var(--lh-th);color:var(--accent-1)";
  root.append(box);
  ctx.text.th(box, panel.label, { maxWidth: 1000 });
  for (const [i, s] of [texts[0]!, panel.tags[0]!].entries()) {
    const tag = doc.createElement("div");
    tag.style.cssText = `position:absolute;left:${660 + i * 340}px;top:560px;width:260px;text-align:center;` +
      "font-family:var(--font-body);font-size:var(--fs-label);line-height:var(--lh-th);color:var(--ink)";
    root.append(tag);
    ctx.text.th(tag, s, { maxWidth: 260 });
  }
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  tl.fromTo(box, { y: 20 }, { y: 0, duration: 0.4, ease: "power2.out" }, ctx.cues.status! - 0.4);
  return tl;
}
