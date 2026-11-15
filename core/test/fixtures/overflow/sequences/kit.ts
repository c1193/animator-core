// Kit parts the audit must NOT flag at t = 1.0 (they were false positives):
// - ring(): its number is SVG <text> (no meaningful scroll box).
// - counter(): digit cells are clip windows by design; at y 900 the hidden odometer digit "2" crosses the stage bottom.
// - a label whose wipe entrance (at 1.2) has not revealed it yet, straddling the right edge (clip-path hides it).
// Genuine defects it MUST still flag at t = 1.0:
// - "ล้นกล่อง": HTML text in a 20 px tall, overflow:hidden box without data-audit="clip-ok" -> text-overflow.
// - "เผยแล้ว": a wipe label already revealed (entered at 0), straddling the left edge -> overflow-stage.
// - "88": a data-audit="clip-ok" window that itself straddles the right edge -> overflow-stage.
// - "SVG": SVG <text> straddling the right edge -> overflow-stage.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";
import { counter, label, place, ring, svgEl, svgLayer } from "../../../../src/kit/index.ts";

export const texts = ["ยังไม่เผย", "เผยแล้ว", "ล้นกล่อง"];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const doc = root.ownerDocument;
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);

  const svg = svgLayer(root, ctx.size, "k-layer");
  const clock = ring({ x: 300, y: 300, max: 90, value: 30 });
  svg.append(clock.el);
  place(tl, clock, 0);
  const edgeText = svgEl("text", { x: 1900, y: 500, class: "svg-edge" }, doc);
  edgeText.style.cssText = "font-family:var(--font-display);font-size:48px;fill:var(--ink)";
  edgeText.textContent = "SVG";
  svg.append(edgeText);

  const total = counter(ctx, { x: 900, y: 900, from: 0, to: 1200, at: 1.5, dur: 0.4, size: 96, enterAt: 0 });
  root.append(total.el);
  place(tl, total, 0);

  const hidden = label(ctx, "ยังไม่เผย", { x: 1880, y: 300, anchor: "left", enter: { at: 1.2, kind: "wipe" } });
  root.append(hidden.el);
  place(tl, hidden, 0);
  const shown = label(ctx, "เผยแล้ว", { x: -40, y: 700, anchor: "left", enter: { at: 0, kind: "wipe" } });
  root.append(shown.el);
  place(tl, shown, 0);

  const box = doc.createElement("div");
  box.className = "clip-no-optout";
  box.style.cssText = "position:absolute;left:600px;top:200px;width:400px;height:20px;overflow:hidden;font-family:var(--font-display);font-size:48px;line-height:var(--lh-th);color:var(--ink)";
  root.append(box);
  ctx.text.th(box, "ล้นกล่อง");

  const win = doc.createElement("div");
  win.className = "clip-ok-edge";
  win.dataset.audit = "clip-ok";
  win.style.cssText = "position:absolute;left:1880px;top:800px;width:120px;height:60px;overflow:hidden;font:700 48px/60px var(--font-display);color:var(--ink);white-space:nowrap";
  win.textContent = "88";
  root.append(win);
  return tl;
}
