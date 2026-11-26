import { test, expect, beforeEach } from "bun:test";
import {
  arrow, arrowPath, connector, connectorPath, drawPath, elbow, elbowPath, svgEl, svgLayer, travel,
  type Box, type Pt,
} from "../../src/kit/index.ts";
import { expectDeterministic, host } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });
const layer = () => svgLayer(root, { w: 1920, h: 1080 });

test("drawPath: timeline = draw (+ erase); pathLength=1 dash maths, hidden before the draw", () => {
  const p = drawPath("M0 0 L100 0 L100 100", { at: 0.2, dur: 0.8 });
  layer().append(p.el);
  expect(p.tl.duration()).toBeCloseTo(1.0, 6);
  expect(p.el.getAttribute("visibility")).toBe("hidden");
  const line = p.el.querySelector(".k-stroke")!;
  expect(line.getAttribute("pathLength")).toBe("1");
  p.tl.totalTime(1.0, true);
  expect((line as SVGElement).style.strokeDasharray).toBe("1 2");
  expect(p.el.getAttribute("visibility")).toBe("visible");
  const out = drawPath("M0 0 L10 0", { at: 0, dur: 0.5, out: { at: 2, dur: 0.5 } });
  expect(out.tl.duration()).toBeCloseTo(2.5, 6);
  out.tl.totalTime(2.5, true);
  expect(out.el.getAttribute("visibility")).toBe("hidden");
});

test("drawPath: dashed paths draw through a mask (visible dashes keep their px pattern)", () => {
  const p = drawPath("M0 0 L300 0", { dashed: true, at: 0, dur: 1 });
  layer().append(p.el);
  const mask = p.el.querySelector("mask")!;
  expect(mask).not.toBeNull();
  const line = p.el.querySelector(".k-stroke") as SVGElement;
  expect(line.getAttribute("mask")).toBe(`url(#${mask.id})`);
  expect(line.style.strokeDasharray).toBe("14 12");
  expect(Number(mask.getAttribute("width"))).toBeGreaterThan(3000); // never clips off-frame paths
});

test("arrow: the head rides the drawing tip and points along the path", () => {
  const a = arrow({ x: 0, y: 0 }, { x: 200, y: 0 }, { bend: 0, at: 0, dur: 1, ease: "none" });
  layer().append(a.el);
  a.tl.totalTime(0.5, true);
  const head = a.el.querySelector(".k-head")!.getAttribute("transform")!;
  expect(head).toMatch(/^translate\(100 0\) rotate\(0\)/);
  a.tl.totalTime(1, true);
  expect(a.el.querySelector(".k-head")!.getAttribute("transform")).toBe("translate(200 0) rotate(0) scale(1)");
  const end = a.pointAt(1);
  expect(end.x).toBeCloseTo(200, 3);
  expect(arrowPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.2)).toBe("M0 0 Q50 20 100 0");
});

test("connector: leaves and enters the facing sides of two world boxes", () => {
  const a = { x: 0, y: 0, w: 100, h: 50 }, b = { x: 400, y: 20, w: 100, h: 50 };
  const d = connectorPath(a, b, { gap: 10 });
  expect(d.startsWith("M110 25 C")).toBe(true);
  expect(d.endsWith("386 45")).toBe(true); // b.left - gap - 4, b centre y
  const c = connector(a, b, { at: 0.5, dur: 0.6 });
  expect(c.tl.duration()).toBeCloseTo(1.1, 6);
  const v = connectorPath({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 400, w: 100, h: 100 }, { gap: 0 });
  expect(v.startsWith("M50 100 C")).toBe(true);
});

test("travel: token rides the dashed path (MotionPathPlugin); deterministic both ways", () => {
  const make = () => {
    const token = svgEl("circle", { r: 10 });
    const t = travel("M0 0 C 100 -100, 200 -100, 300 0", { token, at: 1, dur: 1.4 });
    layer().append(t.el);
    return t;
  };
  const t = make();
  // pop-in starts 0.12 s before departure; shrink ends 0.17 s after arrival
  expect(t.tl.duration()).toBeCloseTo(1 + 1.4 - 0.05 + 0.22, 6);
  expectDeterministic(make, [0, 0.9, 1.0, 1.5, 2.0, 2.4, 2.57]);
  const fresh = make();
  fresh.tl.totalTime(2.4, true);
  // GSAP writes an attribute matrix (attached SVG) or a CSS translate (created detached): either way, at the end point
  const tf = `${fresh.token.getAttribute("transform") ?? ""} ${(fresh.token as SVGElement).style.transform}`;
  expect(tf).toMatch(/300(px)?,\s*0/);
});

test("drawPath: deterministic (solid, dashed, with heads)", () => {
  expectDeterministic(() => {
    const p = drawPath("M10 10 Q 200 300 400 10", { at: 0.3, dur: 0.9, head: true, tail: true, out: { at: 2, dur: 0.4 } });
    layer().append(p.el);
    return p;
  }, [0, 0.31, 0.7, 1.2, 2.1, 2.4]);
  expectDeterministic(() => {
    const p = drawPath("M10 10 L 400 10", { at: 0.3, dur: 0.9, dashed: [8, 6] });
    layer().append(p.el);
    return p;
  }, [0, 0.5, 1.2]);
});

// ---- elbows: square legs between two boxes -------------------------------------------------------------------------

/** A straight leg or a bend of elbow path data, with the points it runs between. */
type Leg = { kind: "L"; from: Pt; to: Pt } | { kind: "A"; from: Pt; to: Pt; r: number };

/** Reads elbow path data (M, then L and A commands only) back into its legs and bends. */
function legs(d: string): { start: Pt; end: Pt; parts: Leg[] } {
  const tok = d.trim().split(/\s+|(?=[MLA])|(?<=[MLA])/).filter((t) => t !== "");
  let i = 0;
  const num = () => {
    const v = Number(tok[i++]);
    if (!Number.isFinite(v)) throw new Error(`not a number at ${i - 1} in "${d}"`);
    return v;
  };
  if (tok[i++] !== "M") throw new Error(`no M at the start of "${d}"`);
  const start = { x: num(), y: num() };
  let at = start;
  const parts: Leg[] = [];
  while (i < tok.length) {
    const c = tok[i++];
    if (c === "L") {
      const to = { x: num(), y: num() };
      parts.push({ kind: "L", from: at, to });
      at = to;
    } else if (c === "A") {
      const rx = num(), ry = num();
      num(); num(); num(); // rotation, large-arc and sweep flags
      const to = { x: num(), y: num() };
      expect(rx).toBe(ry);
      parts.push({ kind: "A", from: at, to, r: rx });
      at = to;
    } else {
      throw new Error(`unexpected "${c}" in "${d}"`);
    }
  }
  return { start, end: at, parts };
}

const A: Box = { x: 0, y: 0, w: 200, h: 100 };
const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;

test("elbowPath: two boxes apart on both axes get out, across and in, the bends rounded at 18 px", () => {
  const b = { x: 500, y: 300, w: 200, h: 100 };
  // more room on x (300 px) than on y (200 px): a's right side to b's left side, the middle leg halfway between
  expect(elbowPath(A, b)).toBe("M214 50 L332 50 A18 18 0 0 1 350 68 L350 332 A18 18 0 0 0 368 350 L486 350");
  // the same boxes the other way round: b's left side to a's right side, turning the other way
  expect(elbowPath(b, A)).toBe("M486 350 L368 350 A18 18 0 0 1 350 332 L350 68 A18 18 0 0 0 332 50 L214 50");
  // each end is `gap` off the middle of its side
  const g = legs(elbowPath(A, b, { gap: 20 }));
  expect([g.start, g.end]).toEqual([{ x: right(A) + 20, y: 50 }, { x: b.x - 20, y: 350 }]);
});

test("elbowPath: the sides follow the room between the boxes, not their centres", () => {
  // the centres are 500 px apart across and 200 down, but the boxes overlap on x: the line goes down, not across
  const a = { x: 0, y: 0, w: 600, h: 100 }, b = { x: 500, y: 200, w: 600, h: 100 };
  expect(elbowPath(a, b)).toBe("M300 114 L300 132 A18 18 0 0 0 318 150 L782 150 A18 18 0 0 1 800 168 L800 186");
  // the cubic connector compares centres and leaves by the right side
  expect(connectorPath(a, b).startsWith("M614 50 ")).toBe(true);
  // explicit sides win over the room
  expect(legs(elbowPath(a, b, { from: "bottom", to: "left" })).start).toEqual({ x: 300, y: 114 });
});

test("elbowPath: every leg is horizontal or vertical, ends `gap` off a side, no point outside the ends' span", () => {
  const gap = 14;
  let routes = 0;
  for (let dx = -800; dx <= 800; dx += 100) {
    for (let dy = -600; dy <= 600; dy += 75) {
      const b = { x: dx, y: dy, w: 160, h: 80 };
      const room = Math.max(Math.max(b.x - right(A), A.x - right(b)), Math.max(b.y - bottom(A), A.y - bottom(b)));
      if (room <= 2 * gap) continue; // too close for a bend: the straight fallback, tested apart
      routes++;
      const d = elbowPath(A, b, { gap });
      const g = legs(d);
      const where = { dx, dy, d };
      for (const p of g.parts) {
        if (p.kind === "L") {
          expect({ ...where, square: Math.abs(p.to.x - p.from.x) < 1e-9 || Math.abs(p.to.y - p.from.y) < 1e-9 }).toEqual({ ...where, square: true });
        } else {
          // a quarter turn: as far across as down, at most the radius
          expect({ ...where, r: p.r <= 18, w: Math.abs(p.to.x - p.from.x), h: Math.abs(p.to.y - p.from.y) }).toEqual({ ...where, r: true, w: p.r, h: p.r });
        }
      }
      expect({ ...where, bends: g.parts.filter((p) => p.kind === "A").length <= 2 }).toEqual({ ...where, bends: true });
      const onSide = (q: Pt, box: Box) =>
        ((Math.abs(q.x - (box.x - gap)) < 1e-9 || Math.abs(q.x - (right(box) + gap)) < 1e-9) && q.y >= box.y && q.y <= bottom(box))
        || ((Math.abs(q.y - (box.y - gap)) < 1e-9 || Math.abs(q.y - (bottom(box) + gap)) < 1e-9) && q.x >= box.x && q.x <= right(box));
      expect({ ...where, from: onSide(g.start, A), to: onSide(g.end, b) }).toEqual({ ...where, from: true, to: true });
      const lo = { x: Math.min(g.start.x, g.end.x), y: Math.min(g.start.y, g.end.y) };
      const hi = { x: Math.max(g.start.x, g.end.x), y: Math.max(g.start.y, g.end.y) };
      const out = g.parts.flatMap((p) => [p.from, p.to]).filter((q) => q.x < lo.x - 1e-9 || q.x > hi.x + 1e-9 || q.y < lo.y - 1e-9 || q.y > hi.y + 1e-9);
      expect({ ...where, out }).toEqual({ ...where, out: [] });
    }
  }
  expect(routes).toBeGreaterThan(150);
});

test("elbowPath: a bend beside a leg shorter than two radii shrinks to half that leg", () => {
  // 32 px between the ends across: end legs of 16, bends of 8
  const a = { x: 0, y: 0, w: 100, h: 100 }, b = { x: 160, y: 150, w: 100, h: 100 };
  expect(elbowPath(a, b)).toBe("M114 50 L122 50 A8 8 0 0 1 130 58 L130 192 A8 8 0 0 0 138 200 L146 200");
  // a middle leg of 30 px (the boxes share no span down): two bends of 15 that meet
  const c = { x: 0, y: 0, w: 100, h: 20 }, e = { x: 300, y: 30, w: 100, h: 20 };
  const g = legs(elbowPath(c, e));
  expect(g.parts.filter((p) => p.kind === "A").map((p) => (p as { r: number }).r)).toEqual([15, 15]);
  expect(g.parts.flatMap((p) => [p.from.y, p.to.y]).every((y) => y >= 10 && y <= 40)).toBe(true);
  // radius 0: square corners
  expect(elbowPath(A, { x: 500, y: 300, w: 200, h: 100 }, { radius: 0 })).toBe("M214 50 L350 50 L350 350 L486 350");
});

test("elbowPath: ends in line, or a jog of less than two bends across a shared span, give one straight line", () => {
  // centres level: straight between the ends
  expect(elbowPath(A, { x: 400, y: 25, w: 200, h: 50 })).toBe("M214 50 L386 50");
  // 20 px apart down, sharing y 20..100: straight through its middle
  expect(elbowPath(A, { x: 400, y: 20, w: 200, h: 100 })).toBe("M214 60 L386 60");
  // the same along y
  expect(elbowPath(A, { x: 30, y: 300, w: 200, h: 100 })).toBe("M115 114 L115 286");
});

test("elbowPath: one side on each axis gives one bend where the legs meet", () => {
  const b = { x: 400, y: 300, w: 200, h: 100 };
  expect(elbowPath(A, b, { from: "right", to: "top" })).toBe("M214 50 L482 50 A18 18 0 0 1 500 68 L500 286");
  expect(elbowPath(A, b, { from: "bottom", to: "left" })).toBe("M100 114 L100 332 A18 18 0 0 0 118 350 L386 350");
  // via has no middle leg to move here
  expect(elbowPath(A, b, { from: "right", to: "top", via: 300 })).toBe(elbowPath(A, b, { from: "right", to: "top" }));
});

test("elbowPath: via moves the middle leg, kept two radii from either end", () => {
  const b = { x: 500, y: 300, w: 200, h: 100 };
  expect(elbowPath(A, b, { via: 260 })).toBe("M214 50 L242 50 A18 18 0 0 1 260 68 L260 332 A18 18 0 0 0 278 350 L486 350");
  // past the end: 36 px before it, so the last leg keeps a straight stretch for the head
  expect(elbowPath(A, b, { via: 9999 })).toBe("M214 50 L432 50 A18 18 0 0 1 450 68 L450 332 A18 18 0 0 0 468 350 L486 350");
  expect(elbowPath(A, b, { via: -9999 })).toBe(elbowPath(A, b, { via: 250 }));
  // along y it is a y
  const under = { x: 300, y: 400, w: 200, h: 100 };
  expect(legs(elbowPath(A, under, { via: 200 })).parts[1]).toEqual({ kind: "A", from: { x: 100, y: 182 }, to: { x: 118, y: 200 }, r: 18 });
  // ends closer than four radii: halfway, whatever via says
  const near = { x: 260, y: 190, w: 100, h: 100 };
  expect(elbowPath(A, near, { via: 130 })).toBe(elbowPath(A, near));
  expect(legs(elbowPath(A, near)).parts[1]!.to.y).toBe(145);
});

test("elbowPath: when no line of two bends fits, one straight line between the sides", () => {
  // 20 px apart side by side: the ends a quarter of that room off each side, through the shared span, pointing a → b
  expect(elbowPath({ x: 0, y: 0, w: 100, h: 100 }, { x: 120, y: 10, w: 100, h: 100 })).toBe("M105 55 L115 55");
  // as close, but sharing no span: from side middle to side middle, slanted
  expect(elbowPath({ x: 0, y: 0, w: 100, h: 100 }, { x: 120, y: 110, w: 100, h: 100 })).toBe("M105 50 L115 160");
  // on top of each other: compared by centres (b is to the right), a line from a's right side to b's left side
  expect(elbowPath(A, { x: 150, y: 40, w: 200, h: 100 })).toBe("M200 70 L150 70");
  // a pair of sides no line of two bends joins: straight between them
  expect(elbowPath(A, { x: 400, y: 0, w: 200, h: 100 }, { from: "right", to: "right" })).toBe("M214 50 L614 50");
  expect(elbowPath({ x: 0, y: 300, w: 200, h: 100 }, { x: 400, y: 0, w: 200, h: 100 }, { from: "right", to: "top" })).toBe("M214 350 L500 -14");
  // the same box twice: still finite numbers
  expect(elbowPath(A, A)).not.toMatch(/NaN|Infinity/);
});

/** The angle of an arrowhead's transform, in degrees from 0 to 360. */
const headAngle = (el: Element) => {
  const m = /rotate\((-?[\d.]+)\)/.exec(el.querySelector(".k-head")!.getAttribute("transform")!)!;
  return ((Number(m[1]) % 360) + 360) % 360;
};
const headAt = (el: Element) => {
  const m = /^translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(el.querySelector(".k-head")!.getAttribute("transform")!)!;
  return { x: Number(m[1]), y: Number(m[2]) };
};

test("elbow: the arrowhead sits on the end of the line and points along its last leg", () => {
  const b = { x: 500, y: 300, w: 200, h: 100 };
  const cases: [string, ReturnType<typeof elbow>, Pt, number][] = [
    ["into a left side", elbow(A, b, { at: 0, dur: 1 }), { x: 486, y: 350 }, 0],
    ["into a right side", elbow(b, A, { at: 0, dur: 1 }), { x: 214, y: 50 }, 180],
    ["into a top side", elbow(A, b, { from: "right", to: "top", at: 0, dur: 1 }), { x: 600, y: 286 }, 90],
    ["into a bottom side", elbow(b, A, { from: "left", to: "bottom", at: 0, dur: 1 }), { x: 100, y: 114 }, 270],
  ];
  for (const [name, e, tip, angle] of cases) {
    layer().append(e.el);
    e.tl.totalTime(1, true);
    const at = headAt(e.el);
    expect({ name, x: at.x, y: at.y }).toEqual({ name, x: tip.x, y: tip.y });
    expect({ name, angle: Math.abs(headAngle(e.el) - angle) < 0.5 }).toEqual({ name, angle: true });
  }
  // while drawing, the head is at the tip of the drawn part, turned with the line there (half way: on the middle leg)
  const e = elbow(A, b, { at: 0, dur: 1, ease: "none" });
  layer().append(e.el);
  e.tl.totalTime(0.5, true);
  const q = e.pointAt(0.5);
  expect(headAt(e.el).x).toBeCloseTo(q.x, 2);
  expect(headAt(e.el).y).toBeCloseTo(q.y, 2);
  expect(headAngle(e.el)).toBeCloseTo(90, 1);
});

test("elbow: drawPath's options pass through; the head can be left off", () => {
  const b = { x: 500, y: 300, w: 200, h: 100 };
  const auto = elbow(A, b, { color: "--auto", dashed: true });
  layer().append(auto.el);
  expect(auto.d).toBe(elbowPath(A, b));
  expect(auto.el.querySelector("mask")).not.toBeNull();
  expect((auto.el.querySelector(".k-stroke") as SVGElement).style.stroke).toBe("var(--auto)");
  expect(auto.el.querySelectorAll(".k-head").length).toBe(1);
  expect(elbow(A, b, { head: false }).el.querySelector(".k-head")).toBeNull();
  // the route options shape the line, not the stroke
  expect(elbow(A, b, { from: "right", to: "top", gap: 20 }).d).toBe(elbowPath(A, b, { from: "right", to: "top", gap: 20 }));
});

test("elbowPath: via keeps each end leg at least two default radii long, whatever the radius", () => {
  const b = { x: 500, y: 300, w: 200, h: 100 };
  // square corners: the middle leg stops 36 px short of either end, so the line still enters b's side head on
  expect(elbowPath(A, b, { radius: 0, via: 9999 })).toBe("M214 50 L450 50 L450 350 L486 350");
  expect(elbowPath(A, b, { radius: 0, via: -9999 })).toBe("M214 50 L250 50 L250 350 L486 350");
  expect(elbowPath(A, b, { radius: 2, via: 9999 })).toBe("M214 50 L448 50 A2 2 0 0 1 450 52 L450 348 A2 2 0 0 0 452 350 L486 350");
  // a larger radius keeps two of its own radii
  expect(legs(elbowPath(A, b, { radius: 30, via: 9999 })).parts[1]).toEqual({ kind: "A", from: { x: 396, y: 50 }, to: { x: 426, y: 80 }, r: 30 });
});

test("elbowPath: a corner in line with its neighbours, or on top of one, is dropped", () => {
  // b is a flat box level with a's middle but sharing no span with it: the middle leg has no length
  expect(elbowPath(A, { x: 500, y: 50, w: 200, h: 0 })).toBe("M214 50 L486 50");
  // square corners and level ends: one leg, not three
  expect(elbowPath(A, { x: 400, y: 0, w: 200, h: 100 }, { radius: 0 })).toBe("M214 50 L386 50");
});

test("elbow: boxes that touch give a line of no length, and no arrowhead stands on its own", () => {
  const touching = { x: 200, y: 0, w: 200, h: 100 };
  expect(elbowPath(A, touching)).toBe("M200 50 L200 50");
  const e = elbow(A, touching, { head: true, tail: true, at: 0, dur: 1 });
  layer().append(e.el);
  e.tl.totalTime(1, true);
  expect(e.el.querySelectorAll(".k-head").length).toBe(0);
  // boxes apart keep both
  expect(elbow(A, { x: 500, y: 0, w: 200, h: 100 }, { tail: true }).el.querySelectorAll(".k-head").length).toBe(2);
});
