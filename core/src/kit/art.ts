// SVG art intake: parse icon/emoji markup once, scope its ids per instance, recolour it to tokens,
// and build the "sticker" layers (silhouette outline + flat offset shadow) WITHOUT filters.
import { svgEl, uid } from "./util.ts";

/** Raster art (e.g. a Fluent 3D PNG imported through the build's file loader). */
export interface RasterArt { href: string; w: number; h: number }
export type Art = string | RasterArt;

export interface ParsedArt { vx: number; vy: number; vw: number; vh: number; nodes: Element[] }

const SHAPES = "path,rect,circle,ellipse,polygon,polyline,line";

/** Parses SVG markup (an Iconify file, a drawn snippet). Refuses scripts and foreign objects. */
export function parseSvg(markup: string): ParsedArt {
  if (/<script|<foreignObject|\son[a-z]+=/i.test(markup)) throw new Error("kit art: SVG with script, foreignObject or event handlers refused");
  const parsed = new DOMParser().parseFromString(markup, "image/svg+xml");
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") throw new Error("kit art: markup is not an <svg>");
  const vb = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  let [vx, vy, vw, vh] = vb.length === 4 && vb.every(Number.isFinite) ? vb as [number, number, number, number] : [0, 0, 0, 0];
  if (!(vw > 0 && vh > 0)) {
    vx = 0; vy = 0;
    vw = Number.parseFloat(root.getAttribute("width") ?? "") || 24;
    vh = Number.parseFloat(root.getAttribute("height") ?? "") || 24;
  }
  const doc = document;
  const nodes = [...root.children].map((c) => doc.importNode(c, true) as Element);
  return { vx, vy, vw, vh, nodes };
}

/** Rewrites ids and their url(#)/href="#" references with a per-instance prefix. */
function scopeIds(nodes: Element[], prefix: string): void {
  const ids = new Set<string>();
  for (const n of nodes) {
    if (n.id) ids.add(n.id);
    for (const e of n.querySelectorAll("[id]")) ids.add(e.id);
  }
  if (ids.size === 0) return;
  const fix = (v: string) => v.replace(/url\(#([^)]+)\)/g, (m, id: string) => (ids.has(id) ? `url(#${prefix}-${id})` : m));
  const visit = (e: Element) => {
    if (e.id && ids.has(e.id)) e.id = `${prefix}-${e.id}`;
    for (const a of [...e.attributes]) {
      if (a.value.includes("url(#")) e.setAttribute(a.name, fix(a.value));
      if ((a.name === "href" || a.name === "xlink:href") && a.value.startsWith("#") && ids.has(a.value.slice(1))) {
        e.setAttribute(a.name, `#${prefix}-${a.value.slice(1)}`);
      }
    }
    for (const c of e.children) visit(c);
  };
  nodes.forEach(visit);
}

/**
 * Recolours literal fills/strokes on parsed nodes: `map` keys are source hex colours (case-insensitive),
 * values are tokens ("--paper") or CSS colours. Written as inline style (style beats presentation
 * attributes and accepts var()). Unmapped colours are left alone.
 */
export function recolorNodes(nodes: Element[], map: Record<string, string>): void {
  const norm = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v.startsWith("--") ? `var(${v})` : v]));
  if (norm.size === 0) return;
  for (const n of nodes) {
    for (const e of [n, ...n.querySelectorAll("*")]) {
      for (const attr of ["fill", "stroke", "stop-color"]) {
        const v = e.getAttribute(attr)?.toLowerCase();
        const to = v ? norm.get(v) : undefined;
        if (to) (e as SVGElement).style.setProperty(attr, to);
      }
    }
  }
}

/** String form of recolorNodes (parse, recolour, serialise). */
export function recolor(markup: string, map: Record<string, string>): string {
  const p = new DOMParser().parseFromString(markup, "image/svg+xml");
  recolorNodes([p.documentElement], map);
  return new XMLSerializer().serializeToString(p.documentElement);
}

/** Every distinct literal fill/stroke colour in the markup (for building recolour maps). */
export function colorsOf(markup: string): string[] {
  return [...new Set([...markup.matchAll(/(?:fill|stroke|stop-color)="(#[0-9a-fA-F]{3,8})"/g)].map((m) => m[1]!.toLowerCase()))];
}

/** Clone of the art as one flat silhouette: every shape filled + stroked with `color` (`grow` = stroke width). */
function silhouette(nodes: Element[], color: string, grow: number): Element[] {
  return nodes
    .filter((n) => n.tagName.toLowerCase() !== "defs")
    .map((n) => {
      const c = n.cloneNode(true) as Element;
      const all = [c, ...c.querySelectorAll("*")];
      for (const e of all) {
        e.removeAttribute("id");
        e.removeAttribute("clip-path");
        e.removeAttribute("mask");
        e.removeAttribute("opacity");
        e.removeAttribute("fill-opacity");
        e.removeAttribute("stroke-opacity");
        if (e.matches(SHAPES)) {
          e.setAttribute("style", `fill:${color};stroke:${color};stroke-width:${grow};stroke-linejoin:round;stroke-linecap:round`);
        } else {
          e.removeAttribute("style");
          e.removeAttribute("fill");
        }
      }
      return c;
    });
}

export interface ArtLayers {
  /** The art scaled to `height` px, bottom-centre at (0,0). */
  art: SVGGElement;
  /** Ink silhouette `outline` px wider on every side, same placement (empty group for raster art). */
  outline: SVGGElement;
  /** Flat ink silhouette for an offset shadow (empty group for raster art). */
  shadow: SVGGElement;
  w: number;
  h: number;
}

/** Builds the art and its sticker layers, bottom-centred at the origin, `height` px tall. */
export function artLayers(art: Art, height: number, outline: number, colors: Record<string, string> = {}, inkVar = "var(--ink)"): ArtLayers {
  const mk = (cls: string) => svgEl("g", { class: cls });
  const g = mk("k-art");
  const out = mk("k-outline");
  const sh = mk("k-shadow-art");
  if (typeof art !== "string") {
    const w = (art.w / art.h) * height;
    g.append(svgEl("image", { href: art.href, x: -w / 2, y: -height, width: w, height, preserveAspectRatio: "xMidYMid meet" }));
    return { art: g, outline: out, shadow: sh, w, h: height };
  }
  const p = parseSvg(art);
  const s = height / p.vh;
  const w = p.vw * s;
  const tf = `translate(${-w / 2} ${-height}) scale(${s}) translate(${-p.vx} ${-p.vy})`;
  scopeIds(p.nodes, uid("kx"));
  recolorNodes(p.nodes, colors);
  g.setAttribute("transform", tf);
  g.append(...p.nodes);
  if (outline > 0) {
    out.setAttribute("transform", tf);
    out.append(...silhouette(p.nodes, inkVar, (2 * outline) / s));
  }
  sh.setAttribute("transform", tf);
  sh.append(...silhouette(p.nodes, inkVar, (2 * Math.max(outline, 0)) / s));
  return { art: g, outline: out, shadow: sh, w, h: height };
}
