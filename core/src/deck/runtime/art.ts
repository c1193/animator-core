// Illustration on classic slides: pictures (an icon beside an item, a still in an art column) and the art column
// itself. Browser code, deterministic (slide-module rules).
// A picture is what the build made of an `icon` or `art.src` file (types.ts Picture): an .svg's markup, drawn in its
// own colours as a kit sticker (ink silhouette outline and a flat offset shadow, like the kit's characters), or a
// raster, drawn as it is on a paper tile. Neither is ever recoloured.
// The art column: the player splits the slide's content box (artSplit), mounts the art in its part (mountArt) and
// hands the layout the narrowed text box as ctx.content and the art's paused timeline as ctx.art; the layout places
// that timeline at the start of its first step (withArt, layouts/shared.ts), so the art has finished by the first hold.
import { artLayers } from "../../kit/art.ts";
import { stagger } from "../../kit/fx.ts";
import { htmlEl, n3, preroll, svgEl, tl0, type Box, type Timeline } from "../../kit/util.ts";
import { MOTION } from "./motion.ts";
import type { ArtData, Picture, SlideCtx, SlideModule, SlideResult } from "./types.ts";

/**
 * gap: space between the text column and the art column, px; outline: the sticker outline of an art picture and of
 * an icon, px; tile: padding of a raster's paper tile as a share of its height, and the least it may be, px;
 * shadow: how far down a sticker's flat shadow is offset, as a share of its height; tileShadow: the same of a tile's
 * shadow, px (styles.css .d-pic-tile).
 */
export const ART = { gap: 64, outline: 5, iconOutline: 3, tile: 0.08, tileMin: 6, shadow: 0.05, tileShadow: 6 } as const;

/** `content` split into the text column and the art column (`size` of its width, on `side`), ART.gap apart. */
export function artSplit(content: Box, art: Pick<ArtData, "side" | "size">): { text: Box; art: Box } {
  const w = Math.round(content.w * art.size);
  const tw = content.w - w - ART.gap;
  return art.side === "left"
    ? { art: { x: content.x, y: content.y, w, h: content.h }, text: { x: content.x + w + ART.gap, y: content.y, w: tw, h: content.h } }
    : { text: { x: content.x, y: content.y, w: tw, h: content.h }, art: { x: content.x + tw + ART.gap, y: content.y, w, h: content.h } };
}

/** The size at which a w:h picture fits (contain) into a box. */
const contain = (w: number, h: number, box: { w: number; h: number }) => {
  const s = Math.min(box.w / w, box.h / h);
  return { w: w * s, h: s * h };
};

/**
 * A picture as one element, in flow (a block, `flex: none`), in its own colours. SVG markup: a sticker `h` px tall,
 * its ink outline `outline` px and its flat shadow drawn outside that height (the svg overflows; the element's box is
 * the art's). A raster: on a paper tile `h` px tall, the picture inset by the tile's padding. `maxW` caps the width
 * (the picture then gets less tall). The picture's own pixels are not the slide's text and rules: the audit skips them.
 */
export function picture(pic: Picture, h: number, o: { outline?: number; maxW?: number; cls?: string } = {}): HTMLElement {
  const cls = `d-pic${o.cls ? ` ${o.cls}` : ""}`;
  if (typeof pic !== "string") {
    const pad = Math.max(ART.tileMin, Math.round(h * ART.tile));
    let size = { w: (pic.w / pic.h) * (h - 2 * pad), h: h - 2 * pad };
    if (o.maxW !== undefined && size.w + 2 * pad > o.maxW) size = contain(pic.w, pic.h, { w: o.maxW - 2 * pad, h: h - 2 * pad });
    const el = htmlEl("div", `width:${n3(size.w + 2 * pad)}px;height:${n3(size.h + 2 * pad)}px;padding:${n3(pad)}px`, `${cls} d-pic-tile`);
    const img = svgEl("svg", { width: n3(size.w), height: n3(size.h), viewBox: `0 0 ${n3(size.w)} ${n3(size.h)}` });
    img.append(svgEl("image", { href: pic.url, x: 0, y: 0, width: n3(size.w), height: n3(size.h), preserveAspectRatio: "xMidYMid meet" }));
    el.append(img);
    el.dataset.audit = "small-ok";
    return el;
  }
  const outline = o.outline ?? ART.iconOutline;
  let layers = artLayers(pic, h, outline, {}, "var(--deck-ink)");
  if (o.maxW !== undefined && layers.w > o.maxW) layers = artLayers(pic, (h * o.maxW) / layers.w, outline, {}, "var(--deck-ink)");
  const { w, h: ah } = layers;
  const el = htmlEl("div", `width:${n3(w)}px;height:${n3(ah)}px`, `${cls} d-pic-sticker`);
  // artLayers draws bottom-centre at the origin: the viewBox puts that at the bottom centre of the box
  const svg = svgEl("svg", { width: n3(w), height: n3(ah), viewBox: `${n3(-w / 2)} ${n3(-ah)} ${n3(w)} ${n3(ah)}` });
  // the kit character's flat shadow: the silhouette, offset by 4 % and 5 % of the height
  const shadow = svgEl("g", { class: "d-pic-shadow", transform: `translate(${n3(ah * 0.04)} ${n3(ah * ART.shadow)})` });
  shadow.append(layers.shadow);
  svg.append(shadow, layers.outline, layers.art);
  el.append(svg);
  el.dataset.audit = "small-ok";
  return el;
}

/**
 * How far under its own box a picture drawn `h` px tall by picture() paints at most, px: a sticker's outline and
 * the offset of its shadow, a tile's shadow.
 */
export const paintsBelow = (pic: Picture, h: number, outline: number = ART.iconOutline): number =>
  typeof pic === "string" ? outline + h * ART.shadow : ART.tileShadow;

/**
 * Mounts a slide's art into `world`: a `div.deck-art` at the world's origin (so an art scene draws in stage px, like a
 * scene slide), data-x/y/w/h its box. A picture is fitted (contain) into the box, centred, and rises in; a scene
 * module is mounted with `ctx` (whose `content` is the art box) and brings its own timeline, whose holds are dropped:
 * the whole of it plays in the slide's first step. Returns the art's paused timeline and the scene's dispose, if any.
 */
export function mountArt(world: HTMLElement, art: ArtData, box: Box, ctx: SlideCtx, mod: SlideModule | undefined): { tl: Timeline; dispose?: () => void } {
  const root = htmlEl("div", "", "deck-art", world.ownerDocument);
  for (const k of ["x", "y", "w", "h"] as const) root.dataset[k] = n3(box[k]);
  world.append(root);
  if (art.picture !== undefined) {
    const pic = art.picture;
    // a sticker's outline and shadow are drawn outside its box: keep them inside the art box
    const inset = typeof pic === "string" ? ART.outline + Math.ceil(box.h * 0.03) : 0;
    const room = { w: box.w - 2 * inset, h: box.h - 2 * inset };
    const el = picture(pic, room.h, { outline: ART.outline, maxW: room.w, cls: "d-art-pic" });
    const w = parseFloat(el.style.width);
    const h = parseFloat(el.style.height);
    el.style.position = "absolute";
    el.style.left = `${n3(box.x + (box.w - w) / 2)}px`;
    el.style.top = `${n3(box.y + (box.h - h) / 2)}px`;
    root.append(el);
    const tl = tl0();
    stagger(tl, [el], 0, { kind: "rise", each: MOTION.stagger });
    preroll(tl);
    return { tl };
  }
  if (!mod) throw new Error("the art scene's module is missing from the bundle");
  const out = mod.mount(root, ctx);
  const result: SlideResult | undefined = out && typeof (out as Timeline).duration === "function" ? { tl: out as Timeline } : out as SlideResult;
  if (!result?.tl || typeof result.tl.duration !== "function") throw new Error("an art scene's mount must return a paused timeline or { tl }");
  return { tl: result.tl, ...(result.dispose ? { dispose: () => result.dispose!() } : {}) };
}
