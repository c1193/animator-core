// Layout `figure`: an image (`src`, an ImageRef from the build) fitted (contain) into ctx.content on a plate,
// centred across it, with GEOMETRY.figure.caption px kept under the plate for the caption. Hold 0 shows the whole
// figure; each of `spots` is one more press: one kit spotlight (its ring in the accent) moves onto the spot, mapped
// from source pixels to the displayed box, then the spot's label rises in next to it: right of the spot if a label
// GEOMETRY.figure.label px wide fits there inside ctx.content, else left of it, else under it. The previous label
// fades out as the spotlight moves on. data-x/y/w/h on the plate: its stage box.
import { artLayers } from "../../../kit/art.ts";
import { stagger } from "../../../kit/fx.ts";
import { spotlight } from "../../../kit/spotlight.ts";
import { steps } from "../../../kit/steps.ts";
import { EASE, htmlEl, n3, padTo, place, preroll, svgEl, type Box } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { ImageRef, SlideModule } from "../types.ts";
import { layoutBox, stageBox, textEl } from "./shared.ts";

interface Spot { x: number; y: number; w: number; h: number; label?: string }
interface FigureParams { src: ImageRef; caption?: string; spots?: Spot[] }

export const figure: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as FigureParams;   // shape checked by the loader (spec.ts); src resolved by the build
    const box = layoutBox(root, ctx, "figure");
    const G = GEOMETRY.figure;
    const c = ctx.content;
    // contain: the larger scale at which the image fits the room above the caption
    const s = Math.min(c.w / p.src.w, (c.h - (p.caption ? G.caption : 0)) / p.src.h);
    const w = p.src.w * s;
    const h = p.src.h * s;
    const x = (c.w - w) / 2;
    const plate = htmlEl("div", `margin-left:${n3(x)}px;width:${n3(w)}px;height:${n3(h)}px`, "l-plate");
    stageBox(plate, ctx, { x, y: 0, w, h });
    // the image at the plate's size (artLayers draws it bottom-centre at the origin)
    const img = svgEl("svg", { width: n3(w), height: n3(h), viewBox: `0 0 ${n3(w)} ${n3(h)}` });
    const g = svgEl("g", { transform: `translate(${n3(w / 2)} ${n3(h)})` });
    g.append(artLayers({ href: p.src.url, w: p.src.w, h: p.src.h }, h, 0).art);
    img.append(g);
    plate.append(img);
    box.append(plate);
    const figureEls: HTMLElement[] = [plate];
    if (p.caption) {
      const cap = textEl(ctx, "div", "l-figcap", p.caption);
      cap.style.marginLeft = `${n3(x)}px`;
      box.append(cap);
      figureEls.push(cap);
    }

    // spots in plate px, and each label next to its spot (box px, outside the ring)
    const spots: Box[] = (p.spots ?? []).map((sp) => ({ x: sp.x * s, y: sp.y * s, w: sp.w * s, h: sp.h * s }));
    const labels = (p.spots ?? []).map((sp, i) => {
      if (!sp.label) return null;
      const b = spots[i]!;
      const left = x + b.x - G.pad;
      const right = x + b.x + b.w + G.pad;
      const top = b.y - G.pad;
      let pos: string;
      if (c.w - (right + G.gap) >= G.label) pos = `left:${n3(right + G.gap)}px;top:${n3(top)}px`;
      else if (left - G.gap >= G.label) pos = `right:${n3(c.w - (left - G.gap))}px;top:${n3(top)}px`;
      else pos = `left:${n3(left)}px;top:${n3(b.y + b.h + G.pad + G.gap)}px`;
      const el = textEl(ctx, "div", "l-spot-label", sp.label);
      el.style.cssText = `${pos};max-width:${n3(G.label)}px`;
      box.append(el);
      return el;
    });

    const move = MOTION.enter;
    const st = steps();
    st.step("figure", (tl) => stagger(tl, figureEls, 0, { kind: "rise", each: MOTION.stagger }));
    spots.forEach((_, i) => st.step(`spot-${i}`, (tl) => {
      const prev = labels[i - 1];
      if (prev) tl.to(prev, { autoAlpha: 0, duration: MOTION.swapOut, ease: EASE.exit }, 0);
      const label = labels[i];
      if (label) stagger(tl, [label], move, { kind: "rise" });
      padTo(tl, move);
    }));
    const { tl, holds } = st.done();
    if (spots.length) {
      // one spotlight for every spot: spot i is lit from the start of its step, holds[i] (it lands `move` later)
      const light = spotlight({ w, h }, spots.map((b, i) => ({ at: holds[i]!, box: b })), { color: "--deck-accent", pad: G.pad, move });
      plate.append(light.el);
      place(tl, light, 0);
      preroll(tl);
    }
    return { tl, holds };
  },
};
