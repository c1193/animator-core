// drawPath / arrow / connector / travel: self-drawing strokes. The dasharray technique with
// pathLength="1" (fractions, so Chrome and happy-dom agree and nothing calls getTotalLength); dashed
// paths are revealed through a mask stroke; arrowheads are their own element riding the drawing tip
// (positions from MotionPathPlugin's path maths); tokens travel with MotionPathPlugin.
import {
  EASE, MotionPathPlugin, channel, clamp, cssColor, n3, padTo, preroll, svgEl, tl0, uid,
  type Box, type Part, type Pt, type Timeline,
} from "./util.ts";

type RawPath = ReturnType<typeof MotionPathPlugin.getRawPath>;

export interface StrokeOpts {
  /** Token ("--ink") or CSS colour. Solid ink = a person did it; dashed amber = the system did (STYLE.md §7). */
  color?: string;
  width?: number;
  /** true = [14, 12] dashes, or an explicit [dash, gap] in px. */
  dashed?: boolean | [number, number];
  /** Draw start (sequence time) and length. Omit `at` for a path that is simply there. */
  at?: number;
  dur?: number;
  ease?: string;
  /** Arrowhead at the end (riding the tip while drawing). */
  head?: boolean | { size?: number };
  /** Head at the start too. */
  tail?: boolean;
  /** Erase (draw out from the start) at this time. */
  out?: { at: number; dur?: number };
  opacity?: number;
  duration?: number;
}

export interface DrawnPath extends Part<SVGGElement> {
  d: string;
  /** Point (and angle in degrees) at fraction `p` of the length. */
  pointAt(p: number): Pt & { angle: number };
  /** Adds a draw (0 → 1) to `tl`. */
  draw(tl: Timeline, at: number, dur?: number, ease?: string): void;
}

function measured(d: string): RawPath {
  const raw = MotionPathPlugin.getRawPath(d);
  MotionPathPlugin.cacheRawPathMeasurements(raw);
  return raw;
}

function headShape(size: number): string {
  // tip at (0,0) pointing +x, slightly concave back: reads as drawn, not as a UI chevron
  const l = size, w = size * 0.62;
  return `M0 0 L${n3(-l)} ${n3(-w)} Q${n3(-l * 0.7)} 0 ${n3(-l)} ${n3(w)} Z`;
}

export function drawPath(d: string, o: StrokeOpts = {}): DrawnPath {
  const color = cssColor(o.color ?? "--ink");
  const width = o.width ?? 5;
  const dash = o.dashed === true ? [14, 12] : o.dashed || undefined;
  const raw = measured(d);
  const g = svgEl("g", { class: "k-path" });
  if (o.opacity !== undefined) g.setAttribute("opacity", String(o.opacity));
  const line = svgEl("path", { d, class: "k-stroke" });
  line.style.cssText = `fill:none;stroke:${color};stroke-width:${n3(width)};stroke-linecap:round;stroke-linejoin:round`;
  let reveal: SVGPathElement;
  if (dash) {
    // visible dashes in px; the mask stroke (pathLength 1) does the drawing
    line.style.strokeDasharray = `${dash[0]} ${dash[1]}`;
    const id = uid("kx");
    // explicit region: the userSpaceOnUse default (-10%..120% of the viewport) clips paths that leave the frame
    const mask = svgEl("mask", { id, maskUnits: "userSpaceOnUse", x: -8000, y: -8000, width: 16000, height: 16000 });
    reveal = svgEl("path", { d, pathLength: 1 });
    reveal.style.cssText = `fill:none;stroke:#fff;stroke-width:${n3(width + 6)};stroke-linecap:butt;stroke-dasharray:1 2`;
    mask.append(reveal);
    g.append(mask);
    line.setAttribute("mask", `url(#${id})`);
  } else {
    line.setAttribute("pathLength", "1");
    line.style.strokeDasharray = "1 2";
    reveal = line;
  }
  g.append(line);
  const hs = typeof o.head === "object" ? (o.head.size ?? width * 3.4) : width * 3.4;
  const head = o.head ? svgEl("path", { d: headShape(hs), class: "k-head" }) : undefined;
  const tail = o.tail ? svgEl("path", { d: headShape(hs), class: "k-head" }) : undefined;
  for (const h of [head, tail]) {
    if (!h) continue;
    h.style.cssText = `fill:${color};stroke:${color};stroke-width:2;stroke-linejoin:round`;
    g.append(h);
  }

  const pointAt = (p: number) => {
    const q = MotionPathPlugin.getPositionOnPath(raw, clamp(p, 0, 1), true) as Pt & { angle: number };
    return { x: q.x, y: q.y, angle: q.angle };
  };
  let start = 0, end = 1;
  const write = () => {
    const len = Math.max(0, end - start);
    // dash = drawn part, gap 2 (> length) hides the rest; offset shifts the dash to `start`
    reveal.style.strokeDasharray = `${n3(len)} 2`;
    reveal.style.strokeDashoffset = n3(-start);
    g.setAttribute("visibility", len > 0.0005 ? "visible" : "hidden");
    if (head) {
      const q = pointAt(end);
      head.setAttribute("transform", `translate(${n3(q.x)} ${n3(q.y)}) rotate(${n3(q.angle)}) scale(${n3(clamp(len * 8))})`);
    }
    if (tail) {
      const q = pointAt(start);
      tail.setAttribute("transform", `translate(${n3(q.x)} ${n3(q.y)}) rotate(${n3(q.angle + 180)}) scale(${n3(clamp(len * 8))})`);
    }
  };
  const endCh = channel(1, (v) => { end = v; write(); });
  const startCh = channel(0, (v) => { start = v; write(); });
  const tl = tl0();
  const api: DrawnPath = {
    el: g, tl, d, pointAt,
    draw(t, at, dur = 0.8, ease = EASE.draw) {
      endCh.v = 0;
      t.to(endCh, { v: 1, duration: dur, ease }, at);
    },
  };
  if (o.at !== undefined) api.draw(tl, o.at, o.dur, o.ease);
  if (o.out) tl.to(startCh, { v: 1, duration: o.out.dur ?? 0.5, ease: EASE.draw }, o.out.at);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return api;
}

/** A gently bent arrow from `a` to `b` (bend = sideways offset as a fraction of the distance). */
export function arrowPath(a: Pt, b: Pt, bend = 0.18): string {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  const cx = mx - dy * bend, cy = my + dx * bend;
  return `M${n3(a.x)} ${n3(a.y)} Q${n3(cx)} ${n3(cy)} ${n3(b.x)} ${n3(b.y)}`;
}

export function arrow(a: Pt, b: Pt, o: StrokeOpts & { bend?: number } = {}): DrawnPath {
  return drawPath(arrowPath(a, b, o.bend ?? 0.18), { head: true, ...o });
}

type Side = "left" | "right" | "top" | "bottom";
const sidePoint = (b: Box, s: Side, gap: number): Pt & { nx: number; ny: number } => ({
  left: { x: b.x - gap, y: b.y + b.h / 2, nx: -1, ny: 0 },
  right: { x: b.x + b.w + gap, y: b.y + b.h / 2, nx: 1, ny: 0 },
  top: { x: b.x + b.w / 2, y: b.y - gap, nx: 0, ny: -1 },
  bottom: { x: b.x + b.w / 2, y: b.y + b.h + gap, nx: 0, ny: 1 },
}[s]);

function facing(a: Box, b: Box): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dx) * 0.75 >= Math.abs(dy)) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

/** Cubic connector between two world boxes: leaves and enters along the facing sides' normals. */
export function connectorPath(a: Box, b: Box, o: { from?: Side; to?: Side; gap?: number; pull?: number } = {}): string {
  const [fa, fb] = facing(a, b);
  const gap = o.gap ?? 14;
  const p = sidePoint(a, o.from ?? fa, gap);
  const q = sidePoint(b, o.to ?? fb, gap + 4);
  const dist = Math.hypot(q.x - p.x, q.y - p.y);
  const k = (o.pull ?? 0.42) * dist;
  return `M${n3(p.x)} ${n3(p.y)} C${n3(p.x + p.nx * k)} ${n3(p.y + p.ny * k)} ${n3(q.x + q.nx * k)} ${n3(q.y + q.ny * k)} ${n3(q.x)} ${n3(q.y)}`;
}

export function connector(a: Box, b: Box, o: StrokeOpts & { from?: Side; to?: Side; gap?: number; pull?: number } = {}): DrawnPath {
  return drawPath(connectorPath(a, b, o), { head: true, ...o });
}

export interface TravelOpts extends StrokeOpts {
  /** The moving thing: any SVG element drawn centred on (0,0) (e.g. character(...).el with its base offset). */
  token: SVGElement;
  /** Departure (sequence time) and trip length. */
  at: number;
  dur?: number;
  /** The dashed path draws itself just ahead of the token (true) or is fully drawn before departure (false). */
  trail?: boolean;
  autoRotate?: boolean;
  /** Token pops at departure and shrinks on arrival (default true). */
  popEnds?: boolean;
}

/** A dashed (amber by default) path with a token travelling along it (MotionPathPlugin). */
export function travel(d: string, o: TravelOpts): DrawnPath & { token: SVGGElement } {
  const dur = o.dur ?? 1.4;
  const path = drawPath(d, { color: "--auto", dashed: true, width: 5, ...o, at: undefined, duration: undefined });
  const holder = svgEl("g", { class: "k-token" });
  const inner = svgEl("g", { class: "k-token-body" });
  inner.append(o.token);
  holder.append(inner);
  path.el.append(holder);
  const tl = path.tl;
  const trail = o.trail ?? true;
  if (trail) path.draw(tl, o.at, dur, "power1.inOut");
  else path.draw(tl, o.at - 0.7, 0.7);
  // immediateRender: the token sits at the path start from mount (it pops there before departing)
  tl.to(holder, {
    motionPath: { path: d, autoRotate: o.autoRotate ?? false },
    duration: dur, ease: "power1.inOut", immediateRender: true,
  }, o.at);
  if (o.popEnds !== false) {
    const sc = channel(0, (v) => inner.setAttribute("transform", `scale(${n3(v)})`));
    tl.to(sc, { v: 1, duration: 0.25, ease: "back.out(2.4)" }, o.at - 0.12);
    tl.to(sc, { v: 0, duration: 0.22, ease: "power2.in" }, o.at + dur - 0.05);
  }
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return Object.assign(path, { token: holder });
}
