// Layout `figure`: an image (`src`, an ImageRef from the build) in a paper frame (GEOMETRY.figure.frame px of
// paper and outline on every side), fitted (contain) into ctx.content and centred across it, with
// GEOMETRY.figure.caption px kept under the frame for the caption. Hold 0 shows the whole figure; each of `spots` is
// one more press: one kit spotlight (its ring in the accent) moves onto the spot, mapped from source pixels to the
// displayed picture, then the spot's label rises in next to it: right of the spot if a label GEOMETRY.figure.label
// px wide fits there inside ctx.content, else left of it, else under it (above it when the spot lies in the lower
// half of the picture). A label beside a spot in the lower half is set against the spot's bottom and grows upward.
// Where the slide is laid out, a label that would still run past the picture's bottom edge (a long label under or
// beside a spot in the upper half) is set against that edge instead and grows upward, so a label never reaches the
// caption; with no room left it lies over its own spot. The previous label fades out as the spotlight moves on.
// data-x/y/w/h on the picture (.l-shot): its stage box.
import { artLayers } from "../../../kit/art.ts";
import { stagger } from "../../../kit/fx.ts";
import { spotlight } from "../../../kit/spotlight.ts";
import { steps } from "../../../kit/steps.ts";
import { EASE, htmlEl, n3, padTo, place, preroll, svgEl, type Box } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { ImageRef, SlideModule } from "../types.ts";
import { layoutBox, plate, stageBox, textEl } from "./shared.ts";

interface Spot { x: number; y: number; w: number; h: number; label?: string }
interface FigureParams { src: ImageRef; caption?: string; spots?: Spot[] }

export const figure: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as FigureParams;   // shape checked by the loader (spec.ts); src resolved by the build
    const box = layoutBox(root, ctx, "figure");
    const G = GEOMETRY.figure;
    const c = ctx.content;
    // contain: the larger scale at which the image, in its frame, fits the room above the caption
    const F = G.frame;
    const s = Math.min((c.w - 2 * F) / p.src.w, (c.h - 2 * F - (p.caption ? G.caption : 0)) / p.src.h);
    const w = p.src.w * s;
    const h = p.src.h * s;
    // the picture's left and top edge in the layout box; the frame lies F px outside it
    const x = (c.w - w) / 2;
    const y = F;
    const frame = plate("l-plate");
    frame.style.cssText = `margin-left:${n3(x - F)}px;width:${n3(w + 2 * F)}px;height:${n3(h + 2 * F)}px`;
    const shot = htmlEl("div", `width:${n3(w)}px;height:${n3(h)}px`, "l-shot");
    stageBox(shot, ctx, { x, y, w, h });
    // the image at the picture's size (artLayers draws it bottom-centre at the origin)
    const img = svgEl("svg", { width: n3(w), height: n3(h), viewBox: `0 0 ${n3(w)} ${n3(h)}` });
    const g = svgEl("g", { transform: `translate(${n3(w / 2)} ${n3(h)})` });
    g.append(artLayers({ href: p.src.url, w: p.src.w, h: p.src.h }, h, 0).art);
    img.append(g);
    shot.append(img);
    frame.append(shot);
    box.append(frame);
    const figureEls: HTMLElement[] = [frame];
    if (p.caption) {
      const cap = textEl(ctx, "div", "l-figcap", p.caption);
      cap.style.marginLeft = `${n3(x - F)}px`;
      box.append(cap);
      figureEls.push(cap);
    }

    // spots in picture px, and each label next to its spot (box px, outside the ring)
    const spots: Box[] = (p.spots ?? []).map((sp) => ({ x: sp.x * s, y: sp.y * s, w: sp.w * s, h: sp.h * s }));
    const labels = (p.spots ?? []).map((sp, i) => {
      if (!sp.label) return null;
      const b = spots[i]!;
      const left = x + b.x - G.pad;
      const right = x + b.x + b.w + G.pad;
      const top = y + b.y - G.pad;
      const bottom = y + b.y + b.h + G.pad;
      // a spot in the lower half: its label is set against the spot's bottom (or above it) and grows upward, away
      // from the caption
      const low = b.y + b.h / 2 > h / 2;
      const beside = low ? `bottom:${n3(c.h - bottom)}px` : `top:${n3(top)}px`;
      let pos: string;
      if (c.w - (right + G.gap) >= G.label) pos = `left:${n3(right + G.gap)}px;${beside}`;
      else if (left - G.gap >= G.label) pos = `right:${n3(c.w - (left - G.gap))}px;${beside}`;
      else pos = low ? `left:${n3(left)}px;bottom:${n3(c.h - (top - G.gap))}px` : `left:${n3(left)}px;top:${n3(bottom + G.gap)}px`;
      const el = textEl(ctx, "div", "l-spot-label", sp.label);
      el.style.cssText = `${pos};max-width:${n3(G.label)}px`;
      box.append(el);
      // measured, so only where the slide is laid out (elsewhere the placement above stands): the label would run
      // past the picture's bottom edge, towards the caption
      if (el.offsetHeight > 0 && el.offsetTop + el.offsetHeight > y + h) {
        el.style.top = "";
        el.style.bottom = `${n3(c.h - (y + h))}px`;
      }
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
      shot.append(light.el);
      place(tl, light, 0);
      preroll(tl);
    }
    return { tl, holds };
  },
};
