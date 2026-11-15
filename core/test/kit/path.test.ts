import { test, expect, beforeEach } from "bun:test";
import { arrow, arrowPath, connector, connectorPath, drawPath, svgEl, svgLayer, travel } from "../../src/kit/index.ts";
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
