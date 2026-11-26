// drawPath / arrow / connector / elbow / travel: self-drawing strokes. The dasharray technique with
// pathLength="1" (fractions, so Chrome and happy-dom agree and nothing calls getTotalLength); dashed
// paths are revealed through a mask stroke; arrowheads are their own element riding the drawing tip
// (positions from MotionPathPlugin's path maths); tokens travel with MotionPathPlugin.
// elbowPath is plain arithmetic on two boxes: square legs with round bends, for flat diagrams.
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

/** A side of a box, named by the way it faces on screen. */
export type BoxSide = "left" | "right" | "top" | "bottom";
const sidePoint = (b: Box, s: BoxSide, gap: number): Pt & { nx: number; ny: number } => ({
  left: { x: b.x - gap, y: b.y + b.h / 2, nx: -1, ny: 0 },
  right: { x: b.x + b.w + gap, y: b.y + b.h / 2, nx: 1, ny: 0 },
  top: { x: b.x + b.w / 2, y: b.y - gap, nx: 0, ny: -1 },
  bottom: { x: b.x + b.w / 2, y: b.y + b.h + gap, nx: 0, ny: 1 },
}[s]);

function facing(a: Box, b: Box): [BoxSide, BoxSide] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dx) * 0.75 >= Math.abs(dy)) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

/** Cubic connector between two world boxes: leaves and enters along the facing sides' normals. */
export function connectorPath(a: Box, b: Box, o: { from?: BoxSide; to?: BoxSide; gap?: number; pull?: number } = {}): string {
  const [fa, fb] = facing(a, b);
  const gap = o.gap ?? 14;
  const p = sidePoint(a, o.from ?? fa, gap);
  const q = sidePoint(b, o.to ?? fb, gap + 4);
  const dist = Math.hypot(q.x - p.x, q.y - p.y);
  const k = (o.pull ?? 0.42) * dist;
  return `M${n3(p.x)} ${n3(p.y)} C${n3(p.x + p.nx * k)} ${n3(p.y + p.ny * k)} ${n3(q.x + q.nx * k)} ${n3(q.y + q.ny * k)} ${n3(q.x)} ${n3(q.y)}`;
}

export function connector(a: Box, b: Box, o: StrokeOpts & { from?: BoxSide; to?: BoxSide; gap?: number; pull?: number } = {}): DrawnPath {
  return drawPath(connectorPath(a, b, o), { head: true, ...o });
}

export interface ElbowOpts {
  /** The side of `a` the line leaves by and the side of `b` it enters by. Left out: see elbowPath. */
  from?: BoxSide;
  to?: BoxSide;
  /** px of air between each end and its side (default 14). */
  gap?: number;
  /** Radius of a bend in px (default 18, a paper card's corner). A bend beside a leg shorter than two radii is smaller. */
  radius?: number;
  /**
   * Where the middle leg of a two-bend line runs, in stage px: its x when the line leaves and enters by left or right
   * sides, its y by top or bottom ones. Default: halfway between the ends. It is kept two radii from each end, and at
   * least 36 px (two default radii) whatever `radius` is, or halfway when the ends are closer than twice that: each
   * end leg keeps its own direction and a straight stretch for the arrowhead.
   */
  via?: number;
}

/** The defaults of ElbowOpts. */
const ELBOW = { gap: 14, radius: 18 } as const;
const OPPOSITE: Record<BoxSide, BoxSide> = { left: "right", right: "left", top: "bottom", bottom: "top" };
/** The side faces along x (left, right) rather than along y. */
const alongX = (s: BoxSide) => s === "left" || s === "right";

/** The room between two boxes on each axis: from the edge of one to the nearest edge of the other, below 0 where they overlap. */
function apart(a: Box, b: Box): Pt {
  return {
    x: Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)),
    y: Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h)),
  };
}

/**
 * The sides an elbow joins when it is not told: the facing pair on the axis with more room between the boxes (an
 * elbow's legs run in that room). Room 0 (edges touching) holds no leg, as an overlap holds none, so boxes with no
 * room on either axis are compared by their centres instead, as connector() does.
 */
function elbowSides(a: Box, b: Box): [BoxSide, BoxSide] {
  const room = apart(a, b);
  if (room.x <= 0 && room.y <= 0) return facing(a, b);
  if (room.x >= room.y) return b.x > a.x ? ["right", "left"] : ["left", "right"];
  return b.y > a.y ? ["bottom", "top"] : ["top", "bottom"];
}

/** The middle of the span two boxes share across a line that runs along x (`x` true) or along y; none when they share none. */
function shared(a: Box, b: Box, x: boolean): number | undefined {
  const lo = x ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  const hi = x ? Math.min(a.y + a.h, b.y + b.h) : Math.min(a.x + a.w, b.x + b.w);
  return hi > lo ? (lo + hi) / 2 : undefined;
}

/** The corners of an elbow from `a` to `b`, ends included, before the bends are rounded. */
function elbowPoints(a: Box, b: Box, o: ElbowOpts): Pt[] {
  const gap = o.gap ?? ELBOW.gap;
  const r = o.radius ?? ELBOW.radius;
  const [fa, fb] = elbowSides(a, b);
  const sa = o.from ?? fa;
  const sb = o.to ?? fb;
  const p = sidePoint(a, sa, gap);
  const q = sidePoint(b, sb, gap);
  const pt = (x: number, y: number): Pt => ({ x, y });
  const x = alongX(sa);
  if (sb === OPPOSITE[sa]) {
    // a pair of sides that face each other: room ahead of p means the line can go out, across and in
    const ahead = x ? (q.x - p.x) * p.nx : (q.y - p.y) * p.ny;
    if (ahead > 0) {
      const off = x ? q.y - p.y : q.x - p.x;
      const mid = shared(a, b, x);
      // a jog shorter than two bends: one straight line through the span the boxes share
      if (Math.abs(off) < 2 * r && mid !== undefined) return x ? [pt(p.x, mid), pt(q.x, mid)] : [pt(mid, p.y), pt(mid, q.y)];
      const s0 = x ? p.x : p.y;
      const s1 = x ? q.x : q.y;
      const lo = Math.min(s0, s1);
      const hi = Math.max(s0, s1);
      // the shortest end leg `via` may leave, not below two default radii: with radius 0 a via at an end would
      // otherwise drop that leg and the line would meet its side square on
      const keep = 2 * Math.max(r, ELBOW.radius);
      const m = hi - lo >= 2 * keep ? clamp(o.via ?? (s0 + s1) / 2, lo + keep, hi - keep) : (s0 + s1) / 2;
      return x ? [p, pt(m, p.y), pt(m, q.y), q] : [p, pt(p.x, m), pt(q.x, m), q];
    }
  } else if (x !== alongX(sb)) {
    // one side along each axis: a single bend where the two legs meet, if it lies ahead of both ends
    const c = x ? pt(q.x, p.y) : pt(p.x, q.y);
    const out = (c.x - p.x) * p.nx + (c.y - p.y) * p.ny;
    const into = (c.x - q.x) * q.nx + (c.y - q.y) * q.ny;
    if (out > 0 && into > 0) return [p, c, q];
  }
  // nothing of at most two bends fits: a straight line between the two sides
  if (sb === OPPOSITE[sa]) {
    // opposite sides: each gap is at most a quarter of the room between them (none without room), so a short line
    // still points from a to b
    const room = x ? (sa === "right" ? b.x - (a.x + a.w) : a.x - (b.x + b.w)) : (sa === "bottom" ? b.y - (a.y + a.h) : a.y - (b.y + b.h));
    const g = Math.min(gap, Math.max(0, room) / 4);
    const p2 = sidePoint(a, sa, g);
    const q2 = sidePoint(b, sb, g);
    const mid = shared(a, b, x);
    if (mid !== undefined) return x ? [pt(p2.x, mid), pt(q2.x, mid)] : [pt(mid, p2.y), pt(mid, q2.y)];
    return [p2, q2];
  }
  return [p, q];
}

/**
 * `pts` as path data: straight legs, each corner turned on an arc whose radius is `r`, or half the shorter leg beside
 * it when that is less. A point in line with the points before and after it is dropped first; a repeated point is in
 * line with anything, so it goes too.
 */
function roundedPath(pts: Pt[], r: number): string {
  const q: Pt[] = [];
  for (const p of pts) {
    const last = q[q.length - 1];
    const prev = q[q.length - 2];
    if (prev && last && Math.abs((last.x - prev.x) * (p.y - last.y) - (last.y - prev.y) * (p.x - last.x)) < 0.01) q.pop();
    q.push(p);
  }
  const at = (p: Pt) => `${n3(p.x)} ${n3(p.y)}`;
  let d = `M${at(q[0]!)}`;
  for (let i = 1; i < q.length - 1; i++) {
    const a = q[i - 1]!, c = q[i]!, b = q[i + 1]!;
    const l1 = Math.hypot(c.x - a.x, c.y - a.y);
    const l2 = Math.hypot(b.x - c.x, b.y - c.y);
    const k = Math.min(r, l1 / 2, l2 / 2);
    if (!(k > 0.01)) {
      d += ` L${at(c)}`;
      continue;
    }
    const u = { x: (c.x - a.x) / l1, y: (c.y - a.y) / l1 };
    const v = { x: (b.x - c.x) / l2, y: (b.y - c.y) / l2 };
    // sweep 1 turns clockwise on screen (y runs down)
    const sweep = u.x * v.y - u.y * v.x > 0 ? 1 : 0;
    d += ` L${at({ x: c.x - u.x * k, y: c.y - u.y * k })} A${n3(k)} ${n3(k)} 0 0 ${sweep} ${at({ x: c.x + v.x * k, y: c.y + v.y * k })}`;
  }
  return `${d} L${at(q[q.length - 1]!)}`;
}

/**
 * An orthogonal line from box `a` to box `b`: every leg horizontal or vertical, at most two bends, each bend rounded.
 * Each end lies `gap` px off a side of its box, at the middle of that side unless a case below says otherwise.
 * - Sides left out: the boxes are compared by the room between their edges on x and on y, and the line runs along
 *   the axis with more room, from the side of `a` that faces `b` to the side of `b` that faces `a`. Boxes with no room
 *   on either axis (overlapping or touching) are compared by their centres.
 * - Facing sides (a's right and b's left, and so on): straight when the ends line up; otherwise out, across on a
 *   middle leg (`via`) and in, two bends. When the ends are less than two radii apart across the line and the boxes
 *   share a span there, the line is straight instead, through the middle of that span.
 * - One side on each axis (right and top, …): one bend, where the two legs meet, if that point lies ahead of both ends.
 * - Anything else is one straight line between the two sides: facing sides closer than two gaps, boxes on top of each
 *   other, a pair of sides that no such line joins. Between opposite sides it runs through the middle of the span the
 *   boxes share, when they share one, and when the room between the sides is under four gaps each end sits a quarter
 *   of that room off its side (on the side itself when there is no room), so a short line still points from a to b.
 * Pick sides that face each other and keep the boxes apart: otherwise the result is a plain straight line that may
 * slant, cross a box or point away from b. Boxes must not touch: touching boxes give a line of no length.
 */
export function elbowPath(a: Box, b: Box, o: ElbowOpts = {}): string {
  return roundedPath(elbowPoints(a, b, o), o.radius ?? ELBOW.radius);
}

/**
 * elbowPath() drawn with drawPath(): an arrowhead on its end unless `head: false`. A line of no length (touching boxes)
 * gets no head and no tail, so no arrowhead stands on its own.
 */
export function elbow(a: Box, b: Box, o: StrokeOpts & ElbowOpts = {}): DrawnPath {
  const pts = elbowPoints(a, b, o);
  const none = pts.every((p) => Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y) < 0.01);
  return drawPath(roundedPath(pts, o.radius ?? ELBOW.radius), { head: true, ...o, ...(none ? { head: false, tail: false } : {}) });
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
