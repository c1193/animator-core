// logo(): a brand mark (SVG markup or a raster ref) at a fixed height, in its own colours. Optional plate in
// paper or ink behind it. Fades and rises in like every other entrance (BEAT.enter, EASE.enter, 24 px).
import { artLayers, type Art } from "./art.ts";
import { BEAT, EASE, gsap, htmlEl, n3, preroll, svgEl, tl0, type Box, type Part } from "./util.ts";

export interface LogoOpts { x: number; y: number; h: number; at?: number; plate?: "none" | "light" | "dark"; pad?: number }

/**
 * A brand mark at height `h`, top-left at (x, y), never recoloured. `art` is SVG markup or a raster ref.
 * `box` is the mark's own box ({ x, y, w: h × the art's aspect, h }). A plate (light = --paper, dark = --ink,
 * radius 12) is drawn `pad` px (default 12) outside that box; with no plate, `pad` is ignored.
 * The entrance runs at `at` (default 0, a sequence time): until then the mark is hidden.
 */
export function logo(art: Art, o: LogoOpts): Part<HTMLDivElement> & { box: Box } {
  const plate = o.plate ?? "none";
  const pad = plate === "none" ? 0 : (o.pad ?? 12);
  // no outline, no colour map: the art is only scaled (and its ids scoped per instance)
  const layers = artLayers(art, o.h, 0);
  const w = layers.w;
  const box: Box = { x: o.x, y: o.y, w, h: o.h };

  const fill = plate === "light" ? "background:var(--paper);border-radius:12px;" : plate === "dark" ? "background:var(--ink);border-radius:12px;" : "";
  const el = htmlEl("div", `position:absolute;left:${n3(o.x - pad)}px;top:${n3(o.y - pad)}px;width:${n3(w + 2 * pad)}px;height:${n3(o.h + 2 * pad)}px;`
    + `box-sizing:border-box;padding:${n3(pad)}px;${fill}`, "k-logo");
  const svg = svgEl("svg", { width: n3(w), height: n3(o.h), viewBox: `0 0 ${n3(w)} ${n3(o.h)}` });
  svg.style.cssText = "display:block;overflow:visible";
  // artLayers draws bottom-centre at the origin: move it back into the top-left box
  const g = svgEl("g", { transform: `translate(${n3(w / 2)} ${n3(o.h)})` });
  g.append(layers.art);
  svg.append(g);
  el.append(svg);

  const tl = tl0();
  gsap.set(el, { autoAlpha: 0, y: 24 });
  tl.to(el, { autoAlpha: 1, y: 0, duration: BEAT.enter, ease: EASE.enter }, o.at ?? 0);
  preroll(tl);
  return { el, tl, box };
}
