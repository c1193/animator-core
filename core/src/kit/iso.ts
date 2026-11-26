// Isometric (2:1 dimetric) diorama blocks from flat-shaded SVG polygons: 3D feel, no WebGL, no filters.
// World axes: +x runs to the screen's lower right, +y to the lower left, +z up. Light comes from the
// upper left: top face lightest, +y (left) face mid, +x (right) face darkest (STYLE.md §3).
// Blocks "rise" by extruding their height from 0 (a channel), the Manim-like build-up.
import {
  channel, clamp, mixVar, n3, padTo, preroll, rng, svgEl, tl0,
  type Box, type Part, type Pt, type Timeline,
} from "./util.ts";

/** Screen placement of the iso grid: `ox, oy` = screen point of world (0,0,0); `u` = px per unit. */
export interface IsoFrame { ox: number; oy: number; u: number; /** vertical unit scale (default 1.15) */ zs?: number }

export function iso(f: IsoFrame, x: number, y: number, z = 0): Pt {
  return { x: f.ox + (x - y) * f.u, y: f.oy + (x + y) * f.u * 0.5 - z * f.u * (f.zs ?? 1.15) };
}

export type IsoMaterial =
  | "concrete" | "paper" | "system" | "ink" | "night" | "auto" | "ok" | "warn" | "bad" | "addon" | "ground" | "leaf"
  | { top: string; left: string; right: string };

export interface Faces { top: string; left: string; right: string }

/** Face colours for a material: hand-tuned triplets for concrete/paper, derived tints otherwise. */
export function faces(m: IsoMaterial): Faces {
  if (typeof m !== "string") return m;
  if (m === "concrete") return { top: "var(--concrete)", left: "var(--concrete-side)", right: "var(--concrete-deep)" };
  if (m === "paper") return { top: "var(--paper)", left: "var(--paper-shade)", right: "var(--paper-deep)" };
  if (m === "ground") return { top: "var(--ground-pool)", left: "var(--ground)", right: "var(--ground-edge)" };
  const t = `--${m}`;
  return { top: mixVar(t, "--paper", 0.3), left: mixVar(t, "--paper", 0.06), right: mixVar(t, "--ink", 0.26) };
}

/** Screen points as the value of a `points` attribute: "x,y x,y …", each number to 3 decimals (n3). */
export const ptsAttr = (p: Pt[]): string => p.map((q) => `${n3(q.x)},${n3(q.y)}`).join(" ");

/**
 * An empty `<polygon class="cls">` painted flat in `fill`, its outline drawn in the same colour 0.6 px wide: a seam
 * that closes the hairline gaps between neighbouring faces (the deck's check does not count it as a line). `extra` is
 * CSS appended to the style as it is (start it with ";"). Give it its corners with ptsAttr().
 */
export function flatPoly(fill: string, cls: string, extra = ""): SVGPolygonElement {
  const e = svgEl("polygon", { class: cls });
  e.style.cssText = `fill:${fill};stroke:${fill};stroke-width:0.6;stroke-linejoin:round${extra}`;
  return e;
}

export interface IsoPart extends Part<SVGGElement> {
  /** Painter's order key (draw low first). */
  depth: number;
  /** Screen bounding box (from projected corners: pure math, never measured). */
  box: Box;
  /** Screen point at the top centre: where labels, rings and arrows attach. */
  top: Pt;
}

export interface BlockSpec {
  x: number; y: number; z?: number; w: number; d: number; h: number;
  material?: IsoMaterial;
  /** Light rim along the top face's front edges (default true). */
  edge?: boolean;
}

export interface BlockOpts extends BlockSpec {
  /** Extrude from 0 at `at` (default: built, no entrance). */
  rise?: { at: number; dur?: number };
}

export interface IsoBlock extends IsoPart {
  /** Point on a visible face: u along the face's width, v up its height (0..1). */
  faceAt(face: "left" | "right" | "top", u: number, v: number): Pt;
  spec: Required<Omit<BlockSpec, "material" | "edge">>;
  /** Adds an extrude (height 0 → full) to `tl`. */
  rise(tl: Timeline, at: number, dur?: number): void;
}

function boxOf(points: Pt[]): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function isoBlock(f: IsoFrame, o: BlockOpts): IsoBlock {
  const z0 = o.z ?? 0;
  const fc = faces(o.material ?? "concrete");
  const g = svgEl("g", { class: "k-iso-block" });
  const top = flatPoly(fc.top, "k-top");
  const left = flatPoly(fc.left, "k-left");
  const right = flatPoly(fc.right, "k-right");
  const rim = svgEl("polyline", { class: "k-rim" });
  rim.style.cssText = "fill:none;stroke:var(--paper);stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;opacity:0.55";
  g.append(left, right, top);
  if (o.edge !== false) g.append(rim);
  const P = (x: number, y: number, z: number) => iso(f, x, y, z);
  const { x, y, w, d } = o;
  const write = (k: number) => {
    const h = Math.max(0, o.h * k);
    const zt = z0 + h;
    top.setAttribute("points", ptsAttr([P(x, y, zt), P(x + w, y, zt), P(x + w, y + d, zt), P(x, y + d, zt)]));
    left.setAttribute("points", ptsAttr([P(x, y + d, zt), P(x + w, y + d, zt), P(x + w, y + d, z0), P(x, y + d, z0)]));
    right.setAttribute("points", ptsAttr([P(x + w, y, zt), P(x + w, y + d, zt), P(x + w, y + d, z0), P(x + w, y, z0)]));
    rim.setAttribute("points", ptsAttr([P(x, y + d, zt), P(x + w, y + d, zt), P(x + w, y, zt)]));
    const vis = k > 0.001 ? "visible" : "hidden";
    g.setAttribute("visibility", vis);
  };
  const grow = channel(1, write);
  const tl = tl0();
  const corners = [P(x, y, z0), P(x + w, y, z0), P(x + w, y + d, z0), P(x, y + d, z0),
    P(x, y, z0 + o.h), P(x + w, y, z0 + o.h), P(x + w, y + d, z0 + o.h), P(x, y + d, z0 + o.h)];
  const api: IsoBlock = {
    el: g, tl,
    depth: x + w / 2 + y + d / 2 + z0 * 0.01,
    box: boxOf(corners),
    top: P(x + w / 2, y + d / 2, z0 + o.h),
    spec: { x, y, z: z0, w, d, h: o.h },
    faceAt(face, u, v) {
      if (face === "left") return P(x + u * w, y + d, z0 + v * o.h);
      if (face === "right") return P(x + w, y + u * d, z0 + v * o.h);
      return P(x + u * w, y + v * d, z0 + o.h);
    },
    rise(t, at, dur = 0.55) {
      // Scheduling a rise means the block starts flat (hidden) until `at`.
      grow.v = 0;
      t.to(grow, { v: 1, duration: dur, ease: "back.out(1.25)" }, at);
    },
  };
  if (o.rise) api.rise(tl, o.rise.at, o.rise.dur);
  preroll(tl);
  return api;
}

/** A quad on a block face (windows, screens, slots), in face coordinates u0..u1, v0..v1. */
export function faceQuad(b: IsoBlock, face: "left" | "right" | "top", u0: number, v0: number, u1: number, v1: number, fill: string, cls = "k-quad"): SVGPolygonElement {
  const q = flatPoly(fill, cls);
  q.setAttribute("points", ptsAttr([b.faceAt(face, u0, v0), b.faceAt(face, u1, v0), b.faceAt(face, u1, v1), b.faceAt(face, u0, v1)]));
  return q;
}

/** Fades decoration elements in after the blocks have risen (staggered, deterministic). */
function revealAll(tl: Timeline, els: Element[], at: number, each = 0.025): void {
  els.forEach((e, i) => {
    e.setAttribute("opacity", "0");
    const c = channel(0, (v) => e.setAttribute("opacity", n3(v)));
    tl.to(c, { v: 1, duration: 0.2, ease: "power2.out" }, at + i * each);
  });
}

function group(cls: string, blocks: IsoBlock[], extra: Element[] = []): SVGGElement {
  const g = svgEl("g", { class: cls });
  g.append(...blocks.map((b) => b.el), ...extra);
  return g;
}

function propOf(cls: string, blocks: IsoBlock[], deco: Element[], tl: Timeline, after: Element[] = []): IsoPart {
  const all = blocks.flatMap((b) => [b.box.x, b.box.y, b.box.x + b.box.w, b.box.y + b.box.h]);
  const xs = all.filter((_, i) => i % 2 === 0);
  const ys = all.filter((_, i) => i % 2 === 1);
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const base = blocks[0]!;
  return {
    el: group(cls, blocks, [...deco, ...after]),
    tl: preroll(tl),
    depth: base.depth,
    box,
    top: { x: box.x + box.w / 2, y: box.y },
  };
}

// ---- tiles + scene ----------------------------------------------------------

export interface TileOpts { x: number; y: number; w: number; d: number; h?: number; material?: IsoMaterial; at?: number; shadow?: boolean }

/** The ink opacity of each band of a plate's shadow, nearest first. */
const SHADOW_BANDS = [0.07, 0.05, 0.035] as const;
const SHADOW_STEP = 0.22;
const SHADOW_SLANT = 0.55;

/**
 * isoTile's stepped shadow, in grid units. Each band repeats the plate's three front corners at ground level, band i
 * (from 1) moved (i · step) down and (i · step · slant) to the right, so `bands` holds one opacity per band. `down`
 * and `right` are how far the last band reaches past the plate's front corners: the room a picture's extent must
 * keep below and to the right of a plate for its shadow (vignette.fit's span).
 */
export const PLATE_SHADOW = {
  bands: SHADOW_BANDS,
  step: SHADOW_STEP,
  slant: SHADOW_SLANT,
  down: SHADOW_BANDS.length * SHADOW_STEP,
  right: SHADOW_BANDS.length * SHADOW_STEP * SHADOW_SLANT,
} as const;

/** A base plate (the diorama table top) with a stepped flat long shadow (3 tones, no blur). */
export function isoTile(f: IsoFrame, o: TileOpts): IsoPart {
  const h = o.h ?? 0.35;
  const tl = tl0();
  const block = isoBlock(f, { x: o.x, y: o.y, w: o.w, d: o.d, h, material: o.material ?? "concrete" });
  const sh = svgEl("g", { class: "k-plate-shadow" });
  if (o.shadow !== false) {
    const foot = [iso(f, o.x + o.w, o.y), iso(f, o.x + o.w, o.y + o.d), iso(f, o.x, o.y + o.d)];
    PLATE_SHADOW.bands.forEach((a, i) => {
      const off = (i + 1) * f.u * PLATE_SHADOW.step;
      const p = svgEl("polygon", {
        points: ptsAttr([...foot, ...foot.slice().reverse().map((q) => ({ x: q.x + off * PLATE_SHADOW.slant, y: q.y + off }))]),
      });
      p.style.cssText = `fill:var(--ink);opacity:${a}`;
      sh.append(p);
    });
  }
  const g = svgEl("g", { class: "k-iso-tile" });
  g.append(sh, block.el);
  if (o.at !== undefined) {
    // the plate settles in: drops 30 px and fades, shadow follows
    const drop = channel(1, (k) => {
      g.setAttribute("transform", `translate(0 ${n3(-30 * (1 - k))})`);
      g.setAttribute("opacity", n3(clamp(k * 1.6)));
    });
    drop.v = 0;
    tl.to(drop, { v: 1, duration: 0.7, ease: "power3.out" }, o.at);
  }
  return { el: g, tl: preroll(tl), depth: -1e6, box: block.box, top: block.top };
}

/**
 * Plate + props in painter's order. Every part keeps its own times (kit convention: all `at` options
 * are sequence times and parts are placed at 0), so the scene adds each timeline at 0.
 */
export function isoScene(f: IsoFrame, o: { plate?: TileOpts; items: IsoPart[]; duration?: number }): Part<SVGGElement> & { plate?: IsoPart } {
  const tl = tl0();
  const g = svgEl("g", { class: "k-iso-scene" });
  let plate: IsoPart | undefined;
  if (o.plate) {
    plate = isoTile(f, o.plate);
    g.append(plate.el);
    plate.tl.paused(false);
    tl.add(plate.tl, 0);
  }
  const items = o.items.map((part, i) => ({ part, i })).sort((a, b) => a.part.depth - b.part.depth || a.i - b.i);
  for (const it of items) {
    g.append(it.part.el);
    it.part.tl.paused(false);
    tl.add(it.part.tl, 0);
  }
  padTo(tl, o.duration ?? 0);
  return { el: g, tl: preroll(tl), plate };
}

// ---- prefabs ----------------------------------------------------------------

export interface PropOpts { x: number; y: number; at?: number; material?: IsoMaterial }

/** Office/department building: block + window grid on both faces + parapet + door. */
export function isoBuilding(f: IsoFrame, o: PropOpts & { w?: number; d?: number; floors?: number; cols?: number }): IsoPart {
  const w = o.w ?? 1.6, d = o.d ?? 1.4, floors = o.floors ?? 3, cols = o.cols ?? 3;
  const fh = 0.62;
  const at = o.at ?? 0;
  const tl = tl0();
  const body = isoBlock(f, { x: o.x, y: o.y, w, d, h: floors * fh, material: o.material ?? "paper" });
  const cap = isoBlock(f, { x: o.x - 0.04, y: o.y - 0.04, z: floors * fh, w: w + 0.08, d: d + 0.08, h: 0.12, material: "concrete" });
  body.rise(tl, at, 0.6);
  cap.rise(tl, at + 0.45, 0.25);
  const deco: Element[] = [];
  const pane = "var(--system-soft)";
  const paneDark = mixVar("--system-soft", "--ink", 0.28);
  for (let fl = 0; fl < floors; fl++) {
    for (let c = 0; c < cols; c++) {
      const v0 = (fl + 0.3) / floors, v1 = (fl + 0.78) / floors;
      if (!(fl === 0 && c === 0)) deco.push(faceQuad(body, "left", (c + 0.2) / cols, v0, (c + 0.8) / cols, v1, pane, "k-window"));
      deco.push(faceQuad(body, "right", (c + 0.22) / cols, v0, (c + 0.78) / cols, v1, paneDark, "k-window"));
    }
  }
  deco.push(faceQuad(body, "left", 0.07, 0, 0.27, 0.62 / floors, mixVar("--system", "--ink", 0.35), "k-door"));
  revealAll(tl, deco, at + 0.55, 0.012);
  return propOf("k-building", [body], deco, tl, [cap.el]);
}

/** Server rack: dark block, slot lines and blinking status LEDs (seeded, pure function of time). */
export function isoServer(f: IsoFrame, o: PropOpts & { units?: number; blink?: { from: number; to: number; seed?: number } }): IsoPart {
  const units = o.units ?? 5;
  const w = 0.8, d = 0.8, h = units * 0.34;
  const at = o.at ?? 0;
  const tl = tl0();
  const body = isoBlock(f, { x: o.x, y: o.y, w, d, h, material: o.material ?? "night" });
  body.rise(tl, at, 0.55);
  const deco: Element[] = [];
  const leds: SVGPolygonElement[] = [];
  for (let i = 0; i < units; i++) {
    const v0 = (i + 0.22) / units, v1 = (i + 0.78) / units;
    deco.push(faceQuad(body, "left", 0.1, v0, 0.68, v1, mixVar("--night", "--paper", 0.14), "k-slot"));
    const led = faceQuad(body, "left", 0.76, (i + 0.4) / units, 0.86, (i + 0.6) / units, "var(--ok)", "k-led");
    deco.push(led);
    leds.push(led);
  }
  revealAll(tl, deco, at + 0.5, 0.02);
  if (o.blink) {
    const { from, to } = o.blink;
    const r = rng(o.blink.seed ?? 3);
    const spec = leds.map(() => ({ rate: 1.5 + r() * 3, phase: r(), duty: 0.55 + r() * 0.35 }));
    const ch = channel(0, (t) => {
      leds.forEach((l, i) => {
        const s = spec[i]!;
        const on = t <= 0 || ((t * s.rate + s.phase) % 1) < s.duty;
        l.style.fill = on ? "var(--ok)" : mixVar("--ok", "--night", 0.65);
      });
    });
    tl.to(ch, { v: to - from, duration: to - from, ease: "none" }, from);
  }
  return propOf("k-server", [body], deco, tl);
}

/** Desk with a monitor (screen on the left face, where the viewer looks). `monitor: false` = a bare
 *  desk, e.g. a pedestal for a hero character (a hero standing in front of the monitor hides it). */
export function isoDesk(f: IsoFrame, o: PropOpts & { monitor?: boolean }): IsoPart {
  const at = o.at ?? 0;
  const tl = tl0();
  const { x, y } = o;
  const legH = 0.62;
  const legs = [[0.05, 0.05], [1.45, 0.05], [0.05, 0.75], [1.45, 0.75]].map(([lx, ly]) =>
    isoBlock(f, { x: x + lx!, y: y + ly!, w: 0.08, d: 0.08, h: legH, material: "ink", edge: false }));
  const top = isoBlock(f, { x, y, z: legH, w: 1.6, d: 0.9, h: 0.09, material: o.material ?? "concrete" });
  const stand = isoBlock(f, { x: x + 0.55, y: y + 0.18, z: legH + 0.09, w: 0.14, d: 0.12, h: 0.2, material: "ink", edge: false });
  const screen = isoBlock(f, { x: x + 0.25, y: y + 0.2, z: legH + 0.24, w: 0.8, d: 0.06, h: 0.5, material: "ink", edge: false });
  const kb = isoBlock(f, { x: x + 0.3, y: y + 0.52, z: legH + 0.09, w: 0.6, d: 0.2, h: 0.03, material: "paper", edge: false });
  legs.forEach((l, i) => l.rise(tl, at + i * 0.03, 0.4));
  top.rise(tl, at + 0.25, 0.3);
  stand.rise(tl, at + 0.45, 0.2);
  screen.rise(tl, at + 0.55, 0.35);
  kb.rise(tl, at + 0.6, 0.2);
  if (o.monitor === false) {
    const p = propOf("k-desk", [legs[0]!, legs[1]!, legs[2]!, legs[3]!, top], [], tl);
    return { ...p, top: top.top };
  }
  const glass = faceQuad(screen, "left", 0.06, 0.1, 0.94, 0.9, "var(--system-soft)", "k-screen");
  revealAll(tl, [glass], at + 0.85);
  // painter's order: back legs, front legs, top, stand, screen (+glass), keyboard
  const parts = [legs[0]!, legs[1]!, legs[2]!, legs[3]!, top, stand, screen];
  const p = propOf("k-desk", parts, [glass], tl, [kb.el]);
  return { ...p, top: top.top };
}

/** Puffs rising from (x, y, z): paper circles with a flat shade crescent, a pure function of time. */
export function isoSmoke(f: IsoFrame, o: { x: number; y: number; z: number; from: number; to: number; puffs?: number; period?: number; seed?: number; size?: number }): Part<SVGGElement> {
  const n = o.puffs ?? 5;
  const period = o.period ?? 3.2;
  const size = (o.size ?? 0.32) * f.u;
  const base = iso(f, o.x, o.y, o.z);
  const r = rng(o.seed ?? 11);
  const g = svgEl("g", { class: "k-smoke" });
  const puffs = Array.from({ length: n }, (_, i) => {
    const pg = svgEl("g", { class: "k-puff" });
    const c = svgEl("circle", { cx: 0, cy: 0, r: n3(size) });
    c.style.fill = "var(--paper)";
    const s = svgEl("circle", { cx: n3(size * 0.28), cy: n3(size * 0.3), r: n3(size * 0.72) });
    s.style.fill = "var(--paper-shade)";
    const hi = svgEl("circle", { cx: n3(-size * 0.12), cy: n3(-size * 0.12), r: n3(size * 0.66) });
    hi.style.fill = "var(--paper)";
    pg.append(c, s, hi);
    g.append(pg);
    return { pg, off: i / n, drift: (r() - 0.3) * f.u * 0.9, wob: r() * Math.PI * 2 };
  });
  const span = o.to - o.from;
  const ch = channel(0, (t) => {
    for (const p of puffs) {
      // puff i is born at off*period, then loops; it fades out over the last 0.6 s of the span
      const local = t - p.off * period;
      if (t <= 0 || local < 0) { p.pg.setAttribute("opacity", "0"); continue; }
      const k = (local / period) % 1;
      const fade = Math.min(1, k * 5) * (1 - k) * clamp((span - t) / 0.6);
      const x = base.x + p.drift * k + Math.sin(p.wob + k * 4) * f.u * 0.08;
      const y = base.y - k * f.u * 2.2;
      p.pg.setAttribute("transform", `translate(${n3(x)} ${n3(y)}) scale(${n3(0.45 + k * 1.05)})`);
      p.pg.setAttribute("opacity", n3(fade));
    }
  });
  const tl = tl0();
  tl.to(ch, { v: span, duration: span, ease: "none" }, o.from);
  return { el: g, tl: preroll(tl) };
}

/** Factory hall: sawtooth roof with glazing, a round chimney with a band, optional smoke. */
export function isoFactory(f: IsoFrame, o: PropOpts & { w?: number; d?: number; teeth?: number; smoke?: { from: number; to: number; seed?: number } }): IsoPart {
  const w = o.w ?? 2.6, d = o.d ?? 1.8, teeth = o.teeth ?? 3;
  const H = 0.95, T = 0.5;
  const at = o.at ?? 0;
  const tl = tl0();
  const { x, y } = o;
  const hall = isoBlock(f, { x, y, w, d, h: H, material: o.material ?? "concrete" });
  hall.rise(tl, at, 0.55);
  const P = (px: number, py: number, pz: number) => iso(f, px, py, pz);
  const fc = faces("concrete");
  const roof = svgEl("g", { class: "k-sawtooth" });
  const tw = w / teeth;
  for (let i = 0; i < teeth; i++) {
    const x0 = x + i * tw, x1 = x0 + tw;
    const slope = flatPoly(fc.top, "k-roof-slope");
    slope.setAttribute("points", ptsAttr([P(x0, y, H), P(x1, y, H + T), P(x1, y + d, H + T), P(x0, y + d, H)]));
    const side = flatPoly(fc.left, "k-roof-side");
    side.setAttribute("points", ptsAttr([P(x0, y + d, H), P(x1, y + d, H + T), P(x1, y + d, H)]));
    const glazing = flatPoly(mixVar("--system-soft", "--ink", 0.22), "k-roof-glass");
    glazing.setAttribute("points", ptsAttr([P(x1, y, H + T), P(x1, y + d, H + T), P(x1, y + d, H), P(x1, y, H)]));
    const mull = svgEl("polyline", { points: ptsAttr([P(x1, y + d * 0.5, H + T), P(x1, y + d * 0.5, H)]) });
    mull.style.cssText = `fill:none;stroke:${fc.right};stroke-width:2`;
    roof.append(slope, side, glazing, mull);
  }
  // roof grows with a clip-free trick: fade + 14 px drop once the hall is up
  const roofIn = channel(1, (k) => {
    roof.setAttribute("opacity", n3(clamp(k * 2)));
    roof.setAttribute("transform", `translate(0 ${n3(-14 * (1 - k))})`);
  });
  roofIn.v = 0;
  tl.to(roofIn, { v: 1, duration: 0.4, ease: "back.out(1.6)" }, at + 0.45);

  // chimney: a cylinder (two shaded halves + elliptical cap) behind the hall's back-right corner
  const cx = x + w * 0.78, cy = y - 0.05, cr = 0.2, ch = 2.5;
  const chim = svgEl("g", { class: "k-chimney" });
  const halfL = flatPoly(fc.left, "k-chim-l"), halfR = flatPoly(fc.right, "k-chim-r");
  const band = flatPoly("var(--ink)", "k-chim-band");
  const cap = svgEl("ellipse", { class: "k-chim-cap" });
  cap.style.cssText = `fill:${mixVar("--concrete-deep", "--ink", 0.45)};stroke:${fc.top};stroke-width:3`;
  chim.append(halfL, halfR, band, cap);
  const c0 = P(cx, cy, 0);
  const rx = cr * f.u * 1.1, ry = rx * 0.5;
  const grow = channel(1, (k) => {
    const top = P(cx, cy, ch * k);
    const yb = c0.y, yt = top.y;
    halfL.setAttribute("points", ptsAttr([{ x: c0.x - rx, y: yt }, { x: c0.x, y: yt + ry }, { x: c0.x, y: yb + ry }, { x: c0.x - rx, y: yb }]));
    halfR.setAttribute("points", ptsAttr([{ x: c0.x, y: yt + ry }, { x: c0.x + rx, y: yt }, { x: c0.x + rx, y: yb }, { x: c0.x, y: yb + ry }]));
    const b0 = yt + (yb - yt) * 0.1, b1 = yt + (yb - yt) * 0.17;
    band.setAttribute("points", ptsAttr([{ x: c0.x - rx, y: b0 }, { x: c0.x, y: b0 + ry }, { x: c0.x + rx, y: b0 }, { x: c0.x + rx, y: b1 }, { x: c0.x, y: b1 + ry }, { x: c0.x - rx, y: b1 }]));
    band.setAttribute("opacity", k > 0.5 ? "0.85" : "0");
    cap.setAttribute("cx", n3(c0.x));
    cap.setAttribute("cy", n3(yt));
    cap.setAttribute("rx", n3(rx));
    cap.setAttribute("ry", n3(ry));
    chim.setAttribute("visibility", k > 0.001 ? "visible" : "hidden");
  });
  grow.v = 0;
  tl.to(grow, { v: 1, duration: 0.6, ease: "back.out(1.3)" }, at + 0.25);

  const deco: Element[] = [];
  for (let i = 0; i < 4; i++) deco.push(faceQuad(hall, "left", 0.08 + i * 0.23, 0.42, 0.24 + i * 0.23, 0.78, "var(--system-soft)", "k-window"));
  deco.push(faceQuad(hall, "right", 0.25, 0, 0.62, 0.62, mixVar("--concrete-deep", "--ink", 0.4), "k-gate"));
  for (let i = 0; i < 5; i++) deco.push(faceQuad(hall, "right", 0.27, 0.1 + i * 0.1, 0.6, 0.12 + i * 0.1, mixVar("--concrete-deep", "--ink", 0.2), "k-gate-slat"));
  revealAll(tl, deco, at + 0.6, 0.02);

  const extra: Element[] = [];
  if (o.smoke) {
    const sm = isoSmoke(f, { x: cx, y: cy, z: ch + 0.15, from: o.smoke.from, to: o.smoke.to, seed: o.smoke.seed });
    sm.tl.paused(false);
    tl.add(sm.tl, 0);
    extra.push(sm.el);
  }
  const g = svgEl("g", { class: "k-factory" });
  g.append(chim, hall.el, roof, ...deco, ...extra);
  const all = [hall.box, { x: c0.x - rx, y: P(cx, cy, ch).y - ry, w: rx * 2, h: 1 }];
  const bx = Math.min(...all.map((b) => b.x)), by = Math.min(...all.map((b) => b.y));
  const box = { x: bx, y: by, w: Math.max(...all.map((b) => b.x + b.w)) - bx, h: hall.box.y + hall.box.h - by };
  return { el: g, tl: preroll(tl), depth: hall.depth, box, top: P(x + w / 2, y + d / 2, H + T) };
}

/** A small tree (agri and street dressing): trunk block + two stacked canopy blocks. */
export function isoTree(f: IsoFrame, o: PropOpts & { scale?: number }): IsoPart {
  const s = o.scale ?? 1;
  const at = o.at ?? 0;
  const tl = tl0();
  const trunk = isoBlock(f, { x: o.x + 0.2 * s, y: o.y + 0.2 * s, w: 0.16 * s, d: 0.16 * s, h: 0.5 * s, material: { top: "var(--paper-deep)", left: "var(--concrete-deep)", right: mixVar("--concrete-deep", "--ink", 0.3) }, edge: false });
  const c1 = isoBlock(f, { x: o.x, y: o.y, z: 0.45 * s, w: 0.56 * s, d: 0.56 * s, h: 0.5 * s, material: o.material ?? "leaf" });
  const c2 = isoBlock(f, { x: o.x + 0.12 * s, y: o.y + 0.12 * s, z: 0.95 * s, w: 0.32 * s, d: 0.32 * s, h: 0.3 * s, material: o.material ?? "leaf" });
  trunk.rise(tl, at, 0.3);
  c1.rise(tl, at + 0.2, 0.35);
  c2.rise(tl, at + 0.35, 0.3);
  return propOf("k-tree", [trunk, c1, c2], [], tl);
}
