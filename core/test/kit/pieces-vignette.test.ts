// The vignette helpers under happy-dom. fit() is checked as arithmetic over a grid of boxes and extents; stage, group
// and wrap from the markup they write; riseIn from the opacity of each group either side of its start; finished() by
// comparing a finished part with the same part seeked to its end, then seeking timelines the scene adds afterwards.
// The pieces deck's own art scene is mounted in art boxes of the smallest, default and largest size, on both sides,
// with and without the page frame, and in a short, wide box whose height sets its size; every point it draws is read
// back against the box.
import { test, expect, beforeEach } from "bun:test";
import {
  EASE, RISE, TAIL, cast, character, gsap, isoBlock, label, paper, place, preroll, props, svgEl, tl0, vignette,
  type Box, type IsoFrame, type Timeline,
} from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { artSplit } from "../../src/deck/runtime/art.ts";
import { FRAME } from "../../src/deck/runtime/motion.ts";
import type { SlideCtx } from "../../src/deck/runtime/types.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { FIGURE_ART } from "../../src/kit/pieces/figures.ts";
import * as scene from "../fixtures/deck/pieces/scenes/vignette.ts";
import { PAGE_SVG, expectDeterministic, host, norm, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });
const F: IsoFrame = { ox: 700, oy: 260, u: 60 };
const SIZE = { w: 1920, h: 1080 };
const EPS = 1e-9;

test("the kit and the deck entry carry one vignette namespace", () => {
  expect(deck.vignette).toBe(vignette);
  expect(Object.keys(vignette).sort()).toEqual(["EACH", "finished", "fit", "group", "riseIn", "stage", "wrap"]);
});

// ---- fit -------------------------------------------------------------------------------------------------------------

/** Where the picture of `span` falls on the screen at frame `f`. */
const extent = (f: IsoFrame, s: vignette.Span): Box => ({ x: f.ox - s.left * f.u, y: f.oy - s.up * f.u, w: s.w * f.u, h: s.h * f.u });

/** Art boxes as the deck cuts them: every art size from the smallest to the largest, either side, with and without the page frame. */
const NO_CHROME: Box = { x: SAFE_AREA["16:9"].left, y: SAFE_AREA["16:9"].top, w: 1920 - 2 * SAFE_AREA["16:9"].left, h: 1080 - 2 * SAFE_AREA["16:9"].top };
const ART_BOXES = [FRAME.content, NO_CHROME].flatMap((content) =>
  [0.25, 0.36, 0.5].flatMap((size) => (["right", "left"] as const).map((side) => artSplit(content, { side, size }).art)));

test("fit: the picture lies inside the box, centred, and fills it across or down unless max sets the unit", () => {
  const boxes: Box[] = [...ART_BOXES, { x: 0, y: 0, w: 300, h: 900 }, { x: -40, y: 12.5, w: 1000, h: 120 }, { x: 1.5, y: 3.25, w: 77, h: 77 }];
  const spans: vignette.Span[] = [
    { w: 8.363, h: 5.1, left: 3, up: 0.49 },
    { w: 11.2, h: 10.4, left: 5, up: 2.3 },
    { w: 1, h: 4, left: 0.5, up: 0 },
    { w: 6, h: 0.5, left: -2, up: 7 },
    { w: 3, h: 3, left: 4.5, up: -1 },
  ];
  let capped = 0, free = 0;
  for (const box of boxes) {
    for (const span of spans) {
      for (const max of [undefined, 1, 40, 76, 1e6]) {
        const f = vignette.fit(box, span, max);
        const e = extent(f, span);
        const at = { box, span, max };
        expect({ ...at, inside: e.x >= box.x - EPS && e.y >= box.y - EPS && e.x + e.w <= box.x + box.w + EPS && e.y + e.h <= box.y + box.h + EPS }).toEqual({ ...at, inside: true });
        // equal room either side, across and down
        expect(e.x - box.x).toBeCloseTo(box.x + box.w - (e.x + e.w), 9);
        expect(e.y - box.y).toBeCloseTo(box.y + box.h - (e.y + e.h), 9);
        expect(f.u).toBeLessThanOrEqual(max ?? Infinity);
        const fills = Math.abs(e.w - box.w) < 1e-9 || Math.abs(e.h - box.h) < 1e-9;
        if (f.u === max) capped++;
        else {
          free++;
          expect({ ...at, fills }).toEqual({ ...at, fills: true });
        }
      }
    }
  }
  // the grid holds pictures the cap stops and pictures the box stops
  expect(capped).toBeGreaterThan(20);
  expect(free).toBeGreaterThan(20);
});

test("fit: one case worked by hand, and the frame keeps iso's own z scale", () => {
  // across 400 / 8 = 50, down 300 / 5 = 60: across sets u = 50, and 50 px is left over down, 25 above and 25 below
  const f = vignette.fit({ x: 100, y: 50, w: 400, h: 300 }, { w: 8, h: 5, left: 3, up: 1 });
  expect(f).toEqual({ ox: 100 + 3 * 50, oy: 50 + 25 + 1 * 50, u: 50 });
  expect(vignette.fit({ x: 100, y: 50, w: 400, h: 300 }, { w: 8, h: 5, left: 3, up: 1 }, 20)).toEqual({ ox: 100 + 120 + 60, oy: 50 + 100 + 20, u: 20 });
  expect("zs" in f).toBe(false);
});

test("fit: a degenerate box, span or max throws, saying which", () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const span = { w: 2, h: 2, left: 1, up: 1 };
  for (const b of [{ ...box, w: 0 }, { ...box, h: -5 }, { ...box, x: NaN }, { ...box, y: Infinity }, { ...box, w: Infinity }, null]) {
    expect(() => vignette.fit(b as Box, span)).toThrow(/vignette\.fit: box needs/);
  }
  for (const s of [{ ...span, w: 0 }, { ...span, h: -1 }, { ...span, left: NaN }, { ...span, up: Infinity }, { w: 2, h: 2 }]) {
    expect(() => vignette.fit(box, s as vignette.Span)).toThrow(/vignette\.fit: span needs/);
  }
  for (const m of [0, -3, NaN, "3"]) expect(() => vignette.fit(box, span, m as number)).toThrow(/vignette\.fit: max must be a number above 0/);
  // sizes so far apart that the unit overflows to Infinity or rounds to 0
  expect(() => vignette.fit(box, { ...span, w: 1e-320, h: 1e-320 })).toThrow(/vignette\.fit: box and span are too far apart in size .*u comes out Infinity/);
  expect(() => vignette.fit({ x: 0, y: 0, w: 1e-300, h: 1e-300 }, { w: 1e300, h: 1e300, left: 0, up: 0 })).toThrow(/u comes out 0\b/);
});

// ---- stage, group, wrap ----------------------------------------------------------------------------------------------

test("stage: four full-size layers on the root, in paint order world, faces, actors, ui", () => {
  const s = vignette.stage(root, SIZE, "yard");
  expect([...root.children]).toEqual([s.world, s.faces, s.actors, s.ui]);
  expect([s.world, s.faces, s.actors, s.ui].map((l) => l.getAttribute("class"))).toEqual([
    "k-layer kp-world yard-world", "kp-faces yard-faces", "k-layer kp-actors yard-actors", "kp-ui yard-ui",
  ]);
  for (const l of [s.world, s.actors]) {
    expect(l.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect([l.getAttribute("width"), l.getAttribute("height"), l.getAttribute("viewBox")]).toEqual(["1920", "1080", "0 0 1920 1080"]);
  }
  for (const l of [s.faces, s.ui]) expect([l.style.position, l.style.left, l.style.top]).toEqual(["absolute", "0px", "0px"]);
  expect(() => vignette.stage(root, { w: 0, h: 1080 }, "yard")).toThrow(/vignette\.stage: size/);
  for (const bad of ["", "2nd", "a b", "x.y"]) expect(() => vignette.stage(root, SIZE, bad)).toThrow(/vignette\.stage: cls must be a class name/);
});

test("group and wrap: a new container on the layer, holding the elements in order, hidden and lowered until shown", () => {
  const s = vignette.stage(root, SIZE, "yard");
  const a = svgEl("rect"), b = svgEl("circle");
  const g = vignette.group(s.world, "yard-shed", a, b);
  expect(g.el.parentNode).toBe(s.world);
  expect(g.el.getAttribute("class")).toBe("kp-group yard-shed");
  expect([...g.el.children]).toEqual([a, b]);
  expect([g.el.getAttribute("opacity"), g.el.getAttribute("visibility"), g.el.getAttribute("transform")]).toEqual(["0", "hidden", `translate(0 ${RISE.px})`]);
  const page = document.createElement("div");
  const pic = svgEl("svg");
  const w = vignette.wrap(s.ui, "yard-note", page, pic);
  expect(w.el.parentNode).toBe(s.ui);
  expect(w.el.className).toBe("kp-wrap yard-note");
  expect([...w.el.children]).toEqual([page, pic]);
  // no size and at the layer's origin: what is inside keeps its stage px
  expect([w.el.style.position, w.el.style.left, w.el.style.top, w.el.style.width]).toEqual(["absolute", "0px", "0px", ""]);
  expect([w.el.style.opacity, w.el.style.visibility, gsap.getProperty(w.el, "y")]).toEqual(["0", "hidden", RISE.px]);
  const tl = tl0();
  g.show(tl, 0);
  w.show(tl, 0);
  preroll(tl);
  tl.totalTime(tl.duration(), true);
  expect([g.el.getAttribute("opacity"), g.el.getAttribute("visibility"), g.el.hasAttribute("transform")]).toEqual(["1", "inherit", false]);
  expect([w.el.style.opacity, w.el.style.visibility, gsap.getProperty(w.el, "y")]).toEqual(["1", "inherit", 0]);
});

test("group and wrap refuse the wrong layer, the wrong kind of element, nothing at all and a bad class name", () => {
  const s = vignette.stage(root, SIZE, "yard");
  const div = document.createElement("div");
  expect(() => vignette.group(s.ui, "x", svgEl("rect"))).toThrow(/vignette\.group: layer must be an SVG element/);
  expect(() => vignette.wrap(s.world, "x", div)).toThrow(/vignette\.wrap: layer must be an HTML element/);
  expect(() => vignette.group(s.world, "x", div)).toThrow(/vignette\.group: element 1 is <div>/);
  expect(() => vignette.wrap(s.ui, "x", div, svgEl("rect"))).toThrow(/vignette\.wrap: element 2 is <rect>/);
  // a part rather than its el: the bundled scene has no type check to catch it
  const part = props.island(F, { x: 0, y: 0, w: 2, d: 2, h: 0.3, at: 0 });
  expect(() => vignette.group(s.world, "x", part as unknown as Element)).toThrow(/element 1 is not an element \(a part\? pass its el\)/);
  expect(() => vignette.group(s.world, "x")).toThrow(/vignette\.group: nothing to put in it/);
  expect(() => vignette.wrap(s.ui, "x")).toThrow(/vignette\.wrap: nothing to put in it/);
  expect(() => vignette.group(s.world, "a b", svgEl("rect"))).toThrow(/vignette\.group: cls must be a class name/);
  expect(() => vignette.wrap(s.ui, "", div)).toThrow(/vignette\.wrap: cls must be a class name/);
});

// ---- riseIn ----------------------------------------------------------------------------------------------------------

/** An element's opacity, as an SVG attribute or an HTML style. */
const alpha = (el: Element) => Number(el instanceof HTMLElement ? el.style.opacity : el.getAttribute("opacity"));

test("riseIn: one hold, group i starting at 0.05 + i * EACH, the last one's rise and the tail after it", () => {
  expect(vignette.EACH).toBe(0.14);
  // wider apart than the rows of a list, on purpose (its comment says why)
  expect(vignette.EACH).toBeGreaterThan(RISE.each);
  const s = vignette.stage(root, SIZE, "yard");
  const groups = [
    vignette.group(s.world, "g0", svgEl("rect")),
    vignette.wrap(s.faces, "g1", document.createElement("div")),
    vignette.group(s.actors, "g2", svgEl("rect")),
    vignette.wrap(s.ui, "g3", document.createElement("div")),
  ];
  const r = vignette.riseIn(groups);
  expect(r.tl.paused()).toBe(true);
  expect(r.ids).toHaveLength(1);
  expect(r.holds).toHaveLength(1);
  expect(r.holds[0]!).toBeCloseTo(0.05 + 3 * vignette.EACH + RISE.dur + TAIL, 9);
  expect(r.tl.duration()).toBeCloseTo(r.holds[0]!, 9);
  groups.forEach((g, i) => {
    const start = 0.05 + i * vignette.EACH;
    r.tl.totalTime(start, true);
    expect({ i, at: alpha(g.el) }).toEqual({ i, at: 0 });
    r.tl.totalTime(start + 0.02, true);
    expect(alpha(g.el)).toBeGreaterThan(0);
    // the next group has not started yet
    if (i + 1 < groups.length) expect(alpha(groups[i + 1]!.el)).toBe(0);
  });
  r.tl.totalTime(r.holds[0]!, true);
  expect(groups.map((g) => alpha(g.el))).toEqual([1, 1, 1, 1]);
});

test("riseIn: a list starts together; a paper piece goes in as it is and enters by its own show", () => {
  const s = vignette.stage(root, SIZE, "yard");
  const ctx = textCtx(["Brimble"]);
  const a = vignette.group(s.world, "a", svgEl("rect"));
  const b = vignette.wrap(s.faces, "b", document.createElement("div"));
  const pill = paper.pill(ctx, "Brimble", { x: 100, y: 100 });
  s.ui.append(pill.el);
  const r = vignette.riseIn([vignette.group(s.world, "first", svgEl("rect")), [a, b], pill]);
  const second = 0.05 + vignette.EACH, third = 0.05 + 2 * vignette.EACH;
  r.tl.totalTime(second, true);
  expect([alpha(a.el), alpha(b.el)]).toEqual([0, 0]);
  r.tl.totalTime(second + 0.1, true);
  const [ka, kb] = [alpha(a.el), alpha(b.el)];
  expect(ka).toBeGreaterThan(0);
  // one entrance, one ease, the same start: the same opacity on either layer
  expect(ka).toBeCloseTo(kb, 2);
  expect(alpha(pill.el)).toBe(0);
  r.tl.totalTime(third + 0.1, true);
  expect(alpha(pill.el)).toBeGreaterThan(0);
  r.tl.totalTime(r.tl.duration(), true);
  expect([alpha(a.el), alpha(b.el), alpha(pill.el)]).toEqual([1, 1, 1]);
});

test("riseIn moves only its groups: a part inside keeps its own transform at every moment", () => {
  const s = vignette.stage(root, SIZE, "yard");
  const slab = vignette.finished(props.island(F, { x: 0, y: 0, w: 3, d: 2, h: 0.3, at: 0.4 }));
  const own = slab.el.getAttribute("transform");
  expect(own).toBe("translate(0 0)");
  const g = vignette.group(s.world, "slab", slab.el);
  const r = vignette.riseIn([g]);
  for (const t of [0, 0.05, 0.2, 0.4, r.tl.duration()]) {
    r.tl.totalTime(t, true);
    expect({ t, own: slab.el.getAttribute("transform") }).toEqual({ t, own });
  }
  r.tl.totalTime(0.2, true);
  expect(g.el.getAttribute("transform")).toMatch(/^translate\(0 [\d.]+\)$/);
});

test("riseIn refuses no groups, an empty list, something with no show() and an entry given twice", () => {
  const s = vignette.stage(root, SIZE, "yard");
  const g = vignette.group(s.world, "a", svgEl("rect"));
  expect(() => vignette.riseIn([])).toThrow(/vignette\.riseIn: no groups/);
  expect(() => vignette.riseIn([g, []])).toThrow(/vignette\.riseIn: group 2 is an empty list/);
  // a bare element, or a part with no show: a raw element would have its own transform overwritten
  expect(() => vignette.riseIn([svgEl("rect") as never])).toThrow(/group 1 holds something with no show\(tl, at\)/);
  expect(() => vignette.riseIn([g, [vignette.group(s.world, "b", svgEl("rect")), g]])).toThrow(/group 2 brings in an entry that is already in an earlier group/);
});

// ---- finished ----------------------------------------------------------------------------------------------------------

const ROWS = ["--ok", "--warn", "--ok"];
const boardOf = (at: number) => props.board(textCtx(["Pumps"]), F, { x: 0.2, y: 0.2, w: 3, leg: 0.4, rows: ROWS, title: "Pumps", at });
const personOf = (at: number) => cast.person({ x: 640, y: 700, size: 110, side: cast.SIDE.ours, fig: "man", hair: "black", mate: { fig: "woman" }, prop: { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="20" height="20" fill="#e9bc3f"/></svg>' }, at });
const boardHtml = (b: props.Board) => norm(b.body.outerHTML + b.face.outerHTML);

test("finished: island, board, person, label, character and a rising block look as the same part played to its end, and stay so", () => {
  const own = (p: { el: Element }) => norm(p.el.outerHTML);
  const cases: [string, () => { tl: Timeline }, (p: never) => string][] = [
    ["island", () => props.island(F, { x: 0, y: 0, w: 4, d: 3, h: 0.3, at: 0.6 }), own],
    ["board", () => boardOf(0.5), boardHtml],
    ["person", () => personOf(0.3), own],
    ["label", () => label(textCtx(["Pumps"]), "Pumps", { x: 400, y: 300, variant: "pill", tone: "system", enter: { at: 0.2 } }), own],
    ["character", () => character(PAGE_SVG, { x: 300, y: 600, size: 120, enter: { at: 0.4, kind: "pop" }, blinks: [1.2] }), own],
    ["block", () => isoBlock(F, { x: 1, y: 1, w: 1, d: 1, h: 1.5, material: "paper", rise: { at: 0.3 } }), own],
  ];
  for (const [name, make, html] of cases) {
    const played = make();
    played.tl.totalTime(played.tl.duration(), true);
    const part = make();
    const old = part.tl;
    expect(vignette.finished(part) === part).toBe(true);
    expect({ name, html: html(part as never) }).toEqual({ name, html: html(played as never) });
    // the part's timeline is a new, empty one; the old one keeps no tween at any depth; neither stays on GSAP's root
    expect(part.tl !== old).toBe(true);
    expect([part.tl.duration(), part.tl.paused(), old.getChildren(true, true, false).length]).toEqual([0, true, 0]);
    // compared as booleans and a count: a timeline in a failed expectation makes the runner print GSAP's whole graph
    expect({ name, offRoot: [part.tl.parent === null, old.parent === null] }).toEqual({ name, offRoot: [true, true] });
    expect(gsap.globalTimeline.getChildren(false, false, true).filter((c) => c === old || c === part.tl).length).toBe(0);
    // placed after all, as a scene might do with put(): nothing in it moves the part
    const onto = tl0();
    place(onto, part, 0.3);
    onto.to({}, { duration: 3 }, 0);
    preroll(onto);
    for (const t of [0, 0.3, 1, 3, 0.5, 0]) {
      onto.totalTime(t, true);
      expect({ name, t, html: html(part as never) }).toEqual({ name, t, html: html(played as never) });
    }
  }
});

test("finished: what was put on a part's own timeline before is settled too (a hop at rest, a notice showing)", () => {
  const p = personOf(0);
  p.hop(p.tl, 0.9);
  vignette.finished(p);
  expect(p.el.querySelector(".kp-hop")!.hasAttribute("transform")).toBe(false);
  const b = boardOf(0);
  b.notice(b.tl, 1, 2);
  vignette.finished(b);
  expect(rowState(b, 1)).toEqual({ mark: MARKED, dot: "var(--warn)" });
});

/** Row i's mark (extent, opacity, visibility) and dot colour, now. */
const rowState = (b: props.Board, i: number) => {
  const mark = b.face.querySelectorAll<HTMLElement>(".kp-board-mark")[i]!;
  const dot = b.face.querySelectorAll<HTMLElement>(".kp-board-dot")[i]!;
  return { mark: `${mark.style.transform} ${mark.style.opacity} ${mark.style.visibility}`, dot: dot.style.getPropertyValue("--kp-dot") };
};
const MARKED = "scaleX(1) 1 inherit";
const UNMARKED = "scaleX(0) 0 hidden";

test("finished board: a settle on the slide fades a mark noticed before finishing, even one noticed late in the build", () => {
  // the notice is 2.5 s into the board's own timeline, the settle 0.1 s into the slide's: the settle still comes after
  const b = boardOf(0);
  b.notice(b.tl, 1, 2.5);
  vignette.finished(b);
  const slide = tl0();
  const step = tl0();
  b.settle(step, 1, 0.1, "--ok");
  place(slide, step, 0);
  preroll(slide);
  slide.totalTime(slide.duration(), true);
  expect(rowState(b, 1)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
  slide.totalTime(0, true);
  expect(rowState(b, 1)).toEqual({ mark: MARKED, dot: "var(--warn)" });
  // and a fresh notice on another row of the slide grows as on any board
  b.notice(step, 2, 0.2);
  preroll(slide);
  slide.totalTime(slide.duration(), true);
  expect(rowState(b, 2)).toEqual({ mark: MARKED, dot: "var(--ok)" });
});

test("finished board placed on the slide all the same: the order of its row calls does not change", () => {
  const b = boardOf(0);
  b.notice(b.tl, 1, 2.5);
  vignette.finished(b);
  const slide = tl0();
  const step = tl0();
  // what a scene that mounts every part through schedule() would do
  place(step, b, 0);
  b.settle(step, 1, 0.1, "--ok");
  place(slide, step, 0);
  preroll(slide);
  for (const t of [slide.duration(), 0, 0.3, slide.duration()]) slide.totalTime(t, true);
  expect(rowState(b, 1)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
});

/**
 * Row 1 of `b` settled to ok 0.1 s into a slide whose root timeline starts `rootAt` s into GSAP's root (the deck makes
 * its roots whenever it mounts a slide); the row at the slide's end and back at its start.
 */
function settleOnSlide(b: props.Board, rootAt: number) {
  const slide = tl0();
  slide.startTime(rootAt);
  const step = tl0();
  b.settle(step, 1, 0.1, "--ok");
  place(slide, step, 0);
  preroll(slide);
  slide.totalTime(slide.duration(), true);
  const after = rowState(b, 1);
  slide.totalTime(0, true);
  return { after, before: rowState(b, 1) };
}
const SETTLED = { after: { mark: UNMARKED, dot: "var(--ok)" }, before: { mark: MARKED, dot: "var(--warn)" } };

test("finished board: a notice on a timeline nested in the board's own comes before the slide's calls, wherever the slide's root starts", () => {
  for (const rootAt of [0, 5]) {
    const b = boardOf(0);
    const sub = tl0();
    b.notice(sub, 1, 0.5);
    place(b.tl, sub, 2);
    vignette.finished(b);
    expect({ rootAt, row: settleOnSlide(b, rootAt) }).toEqual({ rootAt, row: SETTLED });
  }
});

/** A part made of several: a board noticed on its own timeline and a person, both on one timeline. */
function unitOf() {
  const b = boardOf(0);
  b.notice(b.tl, 1, 2.5);
  const p = personOf(0.4);
  const unit = { el: b.body, tl: tl0() };
  place(unit.tl, b, 0);
  place(unit.tl, p, 0.6);
  return { b, p, unit };
}

test("finished part made of several: the board inside keeps its notice before the slide's calls, wherever the slide's root starts", () => {
  for (const rootAt of [0, 5]) {
    const { b, unit } = unitOf();
    vignette.finished(unit);
    expect({ rootAt, row: settleOnSlide(b, rootAt) }).toEqual({ rootAt, row: SETTLED });
  }
});

test("finished part made of several: a part inside it placed afterwards stays as finished, its build not replayed", () => {
  const { b, p, unit } = unitOf();
  vignette.finished(unit);
  const done = { board: boardHtml(b), person: norm(p.el.outerHTML) };
  expect(rowState(b, 1)).toEqual({ mark: MARKED, dot: "var(--warn)" });
  const later = tl0();
  place(later, b, 0);
  place(later, p, 1);
  later.to({}, { duration: 4 }, 0);
  preroll(later);
  for (const t of [0, 0.5, 1.2, 4, 0.2, 0]) {
    later.totalTime(t, true);
    expect({ t, now: { board: boardHtml(b), person: norm(p.el.outerHTML) } }).toEqual({ t, now: done });
  }
});

test("finished part made of several: a call made afterwards on a timeline left inside it draws nothing, at once or later", () => {
  const { b, unit } = unitOf();
  const old = unit.tl;
  vignette.finished(unit);
  // the board's own timeline is still inside the emptied one, which no slide plays; row 0 has no mark
  b.notice(b.tl, 0, 0.5);
  const kept = { v: 0 };
  old.to(kept, { v: 1, duration: 0.2 }, 0.1);
  expect({ row: rowState(b, 0), v: kept.v }).toEqual({ row: { mark: UNMARKED, dot: "var(--ok)" }, v: 0 });
  const slide = tl0();
  slide.to({}, { duration: 3 }, 0);
  preroll(slide);
  for (const t of [0, 1, 3, 0]) {
    slide.totalTime(t, true);
    expect({ t, row: rowState(b, 0), v: kept.v }).toEqual({ t, row: { mark: UNMARKED, dot: "var(--ok)" }, v: 0 });
  }
});

test("finished person: a hop on the slide's timeline lifts it and lands it back where it was finished", () => {
  const p = vignette.finished(personOf(0.3));
  const done = norm(p.el.outerHTML);
  const slide = tl0();
  p.hop(slide, 0.2);
  preroll(slide);
  slide.totalTime(0.2 + 0.17, true);
  expect(p.el.querySelector(".kp-hop")!.getAttribute("transform")).toMatch(/^translate\(640 [\d.]+\) scale/);
  for (const t of [slide.duration(), 0, 0.1]) {
    slide.totalTime(t, true);
    expect({ t, html: norm(p.el.outerHTML) }).toEqual({ t, html: done });
  }
});

test("finished refuses a part with no timeline, one already placed, and one that never ends", () => {
  const pill = paper.pill(textCtx(["Brimble"]), "Brimble", { x: 0, y: 0 });
  expect(() => vignette.finished(pill as never)).toThrow(/vignette\.finished: give it a part with its own timeline/);
  expect(() => vignette.finished(null as never)).toThrow(/vignette\.finished: give it a part/);
  const placed = props.island(F, { x: 0, y: 0, w: 2, d: 2, h: 0.3, at: 0 });
  place(tl0(), placed, 0);
  expect(() => vignette.finished(placed)).toThrow(/already on another timeline/);
  const loop = { tl: gsap.timeline({ paused: true, repeat: -1 }) };
  loop.tl.to({ v: 0 }, { v: 1, duration: 1, ease: EASE.linear }, 0);
  expect(() => vignette.finished(loop)).toThrow(/repeats without end/);
  // or holds a tween that does
  const inner = { tl: tl0() };
  inner.tl.to({ v: 0 }, { v: 1, duration: 1, repeat: -1, ease: EASE.linear }, 0.2);
  expect(() => vignette.finished(inner)).toThrow(/repeats without end/);
});

// ---- the pieces deck's art scene ----------------------------------------------------------------------------------------

/** Mounts the fixture's art scene in `content` (an art box), as the deck's art column mounts it. */
function mountArt(el: HTMLElement, content: Box) {
  const ctx: SlideCtx = {
    size: SIZE, aspect: "16:9", safe: { ...SAFE_AREA["16:9"] }, content: { ...content },
    text: textCtx(scene.texts).text, camera: createCamera(el, SIZE), gsap, params: {}, slide: { id: "vignette" },
  };
  return scene.mount(el, ctx);
}

/** Every point the scene draws, read back from what it wrote: polygons, the board's page, each person's figure and contact shadow. */
function drawn(el: HTMLElement): { points: { x: number; y: number; what: string }[]; figures: number[] } {
  const points: { x: number; y: number; what: string }[] = [];
  for (const p of el.querySelectorAll("polygon, polyline")) {
    for (const xy of p.getAttribute("points")!.trim().split(/\s+/)) {
      const [x, y] = xy.split(",").map(Number);
      points.push({ x: x!, y: y!, what: p.getAttribute("class") ?? "polygon" });
    }
  }
  for (const face of el.querySelectorAll<HTMLElement>(".kp-board-face")) {
    const page = face.querySelector<HTMLElement>(".kp-board-page")!;
    const [x, y, w, h] = [face.style.left, face.style.top, page.style.width, page.style.height].map(parseFloat) as [number, number, number, number];
    // matrix(1, 0.5, 0, 1, 0, 0): x stays, y gains half of x
    for (const [u, v] of [[0, 0], [w, 0], [0, h], [w, h]] as const) points.push({ x: x + u, y: y + u / 2 + v, what: "board page" });
  }
  const figures: number[] = [];
  for (const c of el.querySelectorAll(".kp-contact")) {
    const [fx, fy] = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(c.getAttribute("transform")!)!.slice(1).map(Number) as [number, number];
    const e = c.querySelector("ellipse")!;
    const [rx, ry] = [Number(e.getAttribute("rx")), Number(e.getAttribute("ry"))];
    // the person's size from the contact shadow's width (0.42 of it), then its painted figure and its 3 px outline
    const k = rx / 0.42 / 32;
    const fig = { x: fx + (FIGURE_ART.x - 16) * k - 3, y: fy + (FIGURE_ART.y - 32) * k - 3, w: FIGURE_ART.w * k + 6, h: FIGURE_ART.h * k + 6 };
    figures.push(FIGURE_ART.h * k);
    points.push({ x: fig.x, y: fig.y, what: "figure" }, { x: fig.x + fig.w, y: fig.y + fig.h, what: "figure" });
    points.push({ x: fx - rx, y: fy - ry, what: "contact" }, { x: fx + rx, y: fy + ry, what: "contact" });
  }
  return { points, figures };
}

test("the pieces deck's art scene stays inside its art box at every art size, side and frame, with faces large enough to read", () => {
  expect(ART_BOXES).toHaveLength(12);
  for (const box of ART_BOXES) {
    const el = host();
    const r = mountArt(el, box);
    expect(r.holds).toHaveLength(1);
    r.tl.totalTime(r.tl.duration(), true);
    const { points, figures } = drawn(el);
    expect(points.filter((p) => p.what === "board page")).toHaveLength(4);
    expect(figures).toHaveLength(2);
    const out = points.filter((p) => p.x < box.x - 1e-6 || p.y < box.y - 1e-6 || p.x > box.x + box.w + 1e-6 || p.y > box.y + box.h + 1e-6);
    expect({ box, out }).toEqual({ box, out: [] });
    // STYLE.md §5.1: under about 50 px a figure's face stops reading
    for (const h of figures) expect(h).toBeGreaterThan(60);
    // the picture reaches the box across, or is stopped by the scene's largest unit, and never runs off it
    const xs = points.map((p) => p.x);
    const across = Math.max(...xs) - Math.min(...xs);
    expect(across).toBeGreaterThan(Math.min(box.w, 500) - 2);
  }
});

test("the pieces deck's art scene reaches the box exactly on the side that sets its size, page and shadows included", () => {
  // the art boxes of the deck are all limited across (or by the scene's largest unit): a short, wide box is limited
  // down, so the page's fixed px above the panel and the slab's shadow below are what meet its edges
  const cases: [Box, "across" | "down"][] = [[artSplit(FRAME.content, { side: "right", size: 0.25 }).art, "across"], [{ x: 300, y: 200, w: 700, h: 420 }, "down"]];
  for (const [box, along] of cases) {
    const el = host();
    const r = mountArt(el, box);
    r.tl.totalTime(r.tl.duration(), true);
    const { points } = drawn(el);
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const edges = along === "across" ? [Math.min(...xs), Math.max(...xs)] : [Math.min(...ys), Math.max(...ys)];
    const want = along === "across" ? [box.x, box.x + box.w] : [box.y, box.y + box.h];
    // drawn points are written to three decimals
    expect(Math.abs(edges[0]! - want[0]!)).toBeLessThan(1e-3);
    expect(Math.abs(edges[1]! - want[1]!)).toBeLessThan(1e-3);
    // and the top is the board's panel, the bottom the slab's shadow
    if (along === "down") {
      expect(points.find((p) => Math.abs(p.y - box.y) < 1e-3)!.what).toBe("k-top");
      expect(points.find((p) => Math.abs(p.y - box.y - box.h) < 1e-3)!.what).toBe("polygon");
    }
  }
});

test("the pieces deck's art scene: one hold, its four groups at their starts, the same DOM whatever the seek", () => {
  const box = artSplit(FRAME.content, { side: "right", size: 0.36 }).art;
  const r = mountArt(root, box);
  const groups = [...root.querySelectorAll(".kp-group, .kp-wrap")];
  expect(groups.map((g) => g.getAttribute("class"))).toEqual(["kp-group court-slab", "kp-group court-board", "kp-wrap court-page", "kp-group court-caretaker", "kp-group court-engineer"]);
  r.tl.totalTime(0, true);
  expect(groups.map(alpha)).toEqual([0, 0, 0, 0, 0]);
  r.tl.totalTime(r.holds![0]!, true);
  expect(groups.map(alpha)).toEqual([1, 1, 1, 1, 1]);
  expectDeterministic(() => {
    const el = document.createElement("div");
    const out = mountArt(el, box);
    return { el, tl: out.tl };
  }, [0, 0.05, 0.12, 0.2, 0.33, 0.5, 0.61, 0.8, r.holds![0]!]);
});
