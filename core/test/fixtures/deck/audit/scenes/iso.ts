// Fixture scene for the deck audit: the kit's iso parts. Not reported: their 0.6 px seam strokes (stroke = fill, on
// every face, window and door) and the block's 1.6 px rim, both accepted parts of the frozen kit. Reported: a visible
// 1 px rule drawn in the same SVG, so the exemption is the kit's parts and not the layer they sit in.
import { isoBlock, isoBuilding, place, steps, svgEl, svgLayer, type SlideCtx } from "../../../../../src/deck/index.ts";

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y, w, h } = ctx.content;
  const svg = svgLayer(root, ctx.size);
  const frame = { ox: x + w / 2, oy: y + 120, u: 72 };
  const block = isoBlock(frame, { x: -3, y: 0, w: 2, d: 2, h: 1, material: "concrete" });
  const building = isoBuilding(frame, { x: 1, y: -1 });
  const rule = svgEl("line", { class: "visible-rule", x1: x, y1: y + h - 40, x2: x + 600, y2: y + h - 40 });
  rule.style.cssText = "stroke:#1b2130;stroke-width:1";
  svg.append(block.el, building.el, rule);
  const s = steps();
  s.step("build", (tl) => {
    place(tl, building, 0);
  });
  return s.done();
}
