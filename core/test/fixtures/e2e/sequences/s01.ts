// E2E sequence 1: a title from beat params, a card that appears exactly on cue "expire",
// a camera zoom between cues "expire" and "sign", and a line from this module's own `texts`.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";

export const texts = ["ต่ออายุ 30 วันก่อน (DocuSign)", "บันทึกทุกขั้นตอน"];

const TEXT = "position:absolute;left:0;width:1920px;text-align:center;color:var(--ink);line-height:var(--lh-th)";

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const doc = root.ownerDocument;
  const el = (css: string) => {
    const e = doc.createElement("div");
    e.style.cssText = css;
    root.append(e);
    return e;
  };
  const title = el(`${TEXT};top:240px;font-family:var(--font-display);font-size:var(--fs-title);font-weight:600`);
  ctx.text.th(title, String(ctx.beats[0]!.params.title));

  const card = el("position:absolute;left:560px;top:460px;width:800px;padding:24px 0;border-radius:24px;" +
    "background:var(--accent-2);color:var(--bg);text-align:center;font-family:var(--font-body);font-size:var(--fs-label);line-height:var(--lh-th)");
  ctx.text.th(card, texts[0]!, { maxWidth: 800 });

  const note = el(`${TEXT};top:700px;font-family:var(--font-body);font-size:var(--fs-label)`);
  ctx.text.th(note, texts[1]!);

  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0); // exactly ctx.duration long
  tl.set(card, { opacity: 0 }, 0);
  tl.set(card, { opacity: 1 }, ctx.cues.expire!);
  ctx.camera.set({ x: 960, y: 540, zoom: 1 });
  ctx.camera.to(tl, ctx.cues.expire!, { x: 960, y: 560, zoom: 1.1 }, ctx.cues.sign! - ctx.cues.expire!, "power2.inOut");
  return tl;
}
