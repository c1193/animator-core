// The flat diagram pieces under happy-dom: a node is read back from its inline geometry, a pad from the points of its
// top face, and reveal() by seeking the timeline it fills to either side of the moment the line arrives.
import { test, expect, beforeEach } from "bun:test";
import { RISE, diagram, elbow, elbowPath, paper, preroll, svgEl, svgLayer, tl0, type Pt } from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { expectDeterministic, host } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

test("the kit and the deck entry carry one diagram namespace: node, pad, reveal", () => {
  expect(deck.diagram).toBe(diagram);
  expect(Object.keys(diagram).sort()).toEqual(["node", "pad", "reveal"]);
});

test("a node is a paper card at its box, its content in one centred row", () => {
  const n = diagram.node({ x: 120, y: 300, w: 420, h: 104 });
  root.append(n.el);
  expect([n.w, n.h]).toEqual([420, 104]);
  expect(n.el.className).toBe("kp-card kp-node");
  expect([n.el.style.left, n.el.style.top, n.el.style.width, n.el.style.height]).toEqual(["120px", "300px", "420px", "104px"]);
  // the card's own outline, corner and shadow, untouched
  const plain = paper.card({ x: 120, y: 300, w: 420, h: 104 });
  for (const k of ["borderWidth", "borderStyle", "borderColor", "borderRadius", "boxShadow", "padding"] as const) {
    expect({ k, v: n.el.style[k] }).toEqual({ k, v: plain.el.style[k] });
  }
  expect(n.el.style.background).toBe("var(--paper)");
  expect(n.inner.parentElement).toBe(n.el);
  expect([n.inner.style.display, n.inner.style.alignItems, n.inner.style.justifyContent, n.inner.style.gap])
    .toEqual(["flex", "center", "center", "12px"]);
  expect([n.ink, n.inner.style.color]).toEqual(["var(--ink)", "var(--ink)"]);
});

test("a node's box is the bare card; its link adds the card's hard shadow, so a line's gap is measured from what is seen", () => {
  const n = diagram.node({ x: 120, y: 300, w: 420, h: 104 });
  // as every other box of the kit: no shadow in it
  expect(n.box).toEqual({ x: 120, y: 300, w: 420, h: 104 });
  // the shadow paper.card draws, read back from its style, is the one paper exports and the one link adds
  const m = /^(\d+)px (\d+)px 0/.exec(paper.card({ x: 0, y: 0, w: 10, h: 10 }).el.style.boxShadow)!;
  const [dx, dy] = [Number(m[1]), Number(m[2])];
  expect([dx, dy]).toEqual([paper.SHEET_SHADOW.x, paper.SHEET_SHADOW.y]);
  expect(n.link).toEqual({ x: 120, y: 300, w: 420 + dx, h: 104 + dy });
  // a line out of its right side starts `gap` past the shadow; one into its left side ends `gap` before the outline
  const right = diagram.node({ x: 800, y: 300, w: 420, h: 104 });
  const d = elbowPath(n.link, right.link);
  expect(d.startsWith(`M${120 + 420 + dx + 14} `)).toBe(true);
  expect(d.endsWith(` L${800 - 14} ${300 + (104 + dy) / 2}`)).toBe(true);
});

test("a system node is the system blue with paper text; a dashed node has a dashed outline", () => {
  const s = diagram.node({ x: 0, y: 0, w: 300, h: 80, tone: "system" });
  expect(s.el.style.background).toBe("var(--system)");
  expect([s.ink, s.inner.style.color]).toEqual(["var(--paper)", "var(--paper)"]);
  expect(s.el.style.borderStyle).toBe("solid");
  const d = diagram.node({ x: 0, y: 0, w: 300, h: 80, dashed: true });
  expect(d.el.style.borderStyle).toBe("dashed");
  expect(d.el.style.borderWidth).toBe("var(--line)");
});

test("a node is hidden until its entrance, then settled in place", () => {
  const n = diagram.node({ x: 0, y: 0, w: 300, h: 80 });
  root.append(n.el);
  expect([n.el.style.visibility, n.el.style.opacity]).toEqual(["hidden", "0"]);
  const tl = tl0();
  n.show(tl, 0.3);
  preroll(tl);
  tl.totalTime(0.3, true);
  expect(n.el.style.visibility).toBe("hidden");
  tl.totalTime(0.3 + RISE.dur, true);
  expect([n.el.style.visibility, n.el.style.opacity]).toEqual(["inherit", "1"]);
});

/** The middle of a polygon's points. */
const middle = (poly: Element): Pt => {
  const pts = poly.getAttribute("points")!.trim().split(/\s+/).map((p) => p.split(",").map(Number) as [number, number]);
  return { x: pts.reduce((s, p) => s + p[0], 0) / pts.length, y: pts.reduce((s, p) => s + p[1], 0) / pts.length };
};

test("a pad's top face has its middle at the point given, its box the slab's", () => {
  for (const o of [{ size: 1.5, u: 60 }, { size: 2, u: 66, h: 0.3 }]) {
    const at = { x: 700, y: 640 };
    const p = diagram.pad(at, o);
    svgLayer(root, { w: 1920, h: 1080 }).append(p.el);
    const top = middle(p.el.querySelector(".k-top")!);
    expect(top.x).toBeCloseTo(at.x, 3);
    expect(top.y).toBeCloseTo(at.y, 3);
    // a square seen from the iso angle: twice as wide as its top face is deep, plus the slab's height
    const h = o.h ?? 0.14;
    expect(p.box.w).toBeCloseTo(2 * o.size * o.u, 3);
    expect(p.box.h).toBeCloseTo(o.size * o.u + h * o.u * 1.15, 3);
    expect(p.box.x + p.box.w / 2).toBeCloseTo(at.x, 3);
  }
  // paper unless told
  const paperPad = diagram.pad({ x: 0, y: 0 }, { size: 1, u: 50 });
  expect((paperPad.el.querySelector(".k-top") as SVGElement).style.fill).toBe("var(--paper)");
  const stone = diagram.pad({ x: 0, y: 0 }, { size: 1, u: 50, material: "concrete" });
  expect((stone.el.querySelector(".k-top") as SVGElement).style.fill).toBe("var(--concrete)");
  // the stepped shadow comes with it
  expect(stone.el.querySelectorAll(".k-plate-shadow polygon").length).toBe(3);
});

test("a pad is hidden by opacity until it rises: the block inside it says visible itself", () => {
  const p = diagram.pad({ x: 400, y: 400 }, { size: 1.5, u: 60 });
  svgLayer(root, { w: 1920, h: 1080 }).append(p.el);
  // what stands on it goes into its group, after the slab
  p.el.append(svgEl("circle", { r: 20 }));
  expect(p.el.getAttribute("class")).toBe("kp-pad");
  // a hidden ancestor would not hide this block; opacity 0 on the group does
  expect(p.el.querySelector(".k-iso-block")!.getAttribute("visibility")).toBe("visible");
  expect([p.el.getAttribute("opacity"), p.el.getAttribute("visibility")]).toEqual(["0", "hidden"]);
  const tl = tl0();
  p.show(tl, 0.2);
  preroll(tl);
  tl.totalTime(0.2 + RISE.dur, true);
  expect([p.el.getAttribute("opacity"), p.el.getAttribute("visibility")]).toEqual(["1", "inherit"]);
});

test("reveal draws the link first; the node rises once the line has arrived, and reveals chain", () => {
  const a = diagram.node({ x: 0, y: 0, w: 300, h: 100 });
  const b = diagram.node({ x: 500, y: 300, w: 300, h: 100 });
  const c = diagram.node({ x: 1000, y: 0, w: 300, h: 100 });
  const ab = elbow(a.link, b.link);
  const bc = elbow(b.link, c.link, { color: "--auto", dashed: true });
  svgLayer(root, { w: 1920, h: 1080 }).append(ab.el, bc.el);
  root.append(a.el, b.el, c.el);
  const tl = tl0();
  const first = diagram.reveal(tl, ab, b, 0.1);
  const second = diagram.reveal(tl, bc, c, first, { dur: 0.4 });
  preroll(tl);
  // 0.6 s of drawing (the default), then the kit's entrance
  expect(first).toBeCloseTo(0.1 + 0.6 + RISE.dur, 6);
  expect(second).toBeCloseTo(first + 0.4 + RISE.dur, 6);
  expect(tl.duration()).toBeCloseTo(second, 6);

  tl.totalTime(0.1, true);
  expect(ab.el.getAttribute("visibility")).toBe("hidden");
  // a moment before the line arrives: it is drawn, its node is not there yet
  tl.totalTime(0.69, true);
  expect(ab.el.getAttribute("visibility")).toBe("visible");
  expect(b.el.style.visibility).toBe("hidden");
  expect(bc.el.getAttribute("visibility")).toBe("hidden");
  // the node's entrance has ended where reveal said: the next line starts there
  tl.totalTime(first, true);
  expect([b.el.style.visibility, b.el.style.opacity]).toEqual(["inherit", "1"]);
  expect(bc.el.getAttribute("visibility")).toBe("hidden");
  tl.totalTime(first + 0.39, true);
  expect(c.el.style.visibility).toBe("hidden");
  tl.totalTime(second, true);
  expect([c.el.style.visibility, c.el.style.opacity]).toEqual(["inherit", "1"]);
});

test("a revealed diagram is the same at any time whatever order it is seeked in", () => {
  const make = () => {
    const g = document.createElement("div");
    root.append(g);
    const layer = svgLayer(g, { w: 1920, h: 1080 });
    const a = diagram.node({ x: 0, y: 0, w: 300, h: 100 });
    const b = diagram.node({ x: 500, y: 300, w: 300, h: 100, tone: "system", dashed: true });
    const p = diagram.pad({ x: 1200, y: 600 }, { size: 1.5, u: 60, material: "concrete" });
    const link = elbow(a.link, b.link, { color: "--auto", dashed: true });
    layer.append(link.el, p.el);
    g.append(a.el, b.el);
    const tl = tl0();
    a.show(tl, 0);
    const end = diagram.reveal(tl, link, b, RISE.dur);
    p.show(tl, end);
    preroll(tl);
    return { el: g, tl };
  };
  expectDeterministic(make, [0, 0.2, 0.5, 0.8, 1.1, 1.5, 1.9, 2.4]);
});
