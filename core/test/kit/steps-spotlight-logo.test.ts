import { test, expect, beforeEach } from "bun:test";
import { TAIL, gsap, logo, schedule, spotlight, steps, tl0, type Box, type SpotStop, type Timeline } from "../../src/kit/index.ts";
import { expectDeterministic, host, PAGE_SVG } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

// ---- steps --------------------------------------------------------------------------

test("steps lays steps end to end and reports each end as a hold", () => {
  const s = steps();
  s.step("a", (tl) => { tl.to({}, { duration: 0.5 }); }).step("b", (tl) => { tl.to({}, { duration: 1.25 }); });
  const r = s.done();
  expect(r.holds).toEqual([0.5, 1.75]);
  expect(r.ids).toEqual(["a", "b"]);
  expect(r.tl.duration()).toBeCloseTo(1.75);
  expect(r.tl.paused()).toBe(true);
});

test("a step without tweens throws with its id", () => {
  expect(() => steps().step("empty", () => {})).toThrow(/step "empty" has no duration/);
});

test("a duplicate step id throws", () => {
  const f = (tl: gsap.core.Timeline) => { tl.to({}, { duration: 0.2 }); };
  expect(() => steps().step("a", f).step("a", f)).toThrow(/duplicate step id "a"/);
});

test("a tween in step b does not move before step a ends", () => {
  const el = document.createElement("div");
  root.append(el);
  gsap.set(el, { opacity: 0 });
  const r = steps()
    .step("a", (tl) => { tl.to({}, { duration: 0.5 }); })
    .step("b", (tl) => { tl.to(el, { opacity: 1, duration: 1.25 }); })
    .done();
  r.tl.totalTime(0.5, true);
  expect(el.style.opacity).toBe("0");
  r.tl.totalTime(1.75, true);
  expect(el.style.opacity).toBe("1");
  r.tl.totalTime(0.25, true);
  expect(el.style.opacity).toBe("0");
});

test("done() prerolls: a step's start values are the mount-time state", () => {
  const el = document.createElement("div");
  root.append(el);
  gsap.set(el, { opacity: 0 });
  const r = steps().step("a", (tl) => { tl.to(el, { opacity: 1, duration: 0.5, ease: "none" }); }).done();
  gsap.set(el, { opacity: 0.3 }); // a change after mount must not become the tween's start
  r.tl.totalTime(0.25, true);
  expect(el.style.opacity).toBe("0.5"); // halfway from 0 (mount), not from 0.3
});

// ---- schedule -----------------------------------------------------------------------

test("schedule: the holds of steps() with the same builds, each step longer by TAIL", () => {
  expect(TAIL).toBe(0.06);
  const builds: [string, number][] = [["a", 0.5], ["b", 1.25], ["c", 0.3]];
  const plain = steps();
  for (const [id, d] of builds) plain.step(id, (tl) => { tl.to({}, { duration: d }); });
  const p = plain.done();
  const s = schedule(["a", "b", "c"]);
  // filled out of order, as a scene does while it lays itself out
  for (const [id, d] of [...builds].reverse()) s.on(id as "a" | "b" | "c", (tl) => { tl.to({}, { duration: d }); });
  const r = s.done();
  expect(r.ids).toEqual(p.ids);
  expect(r.holds).toHaveLength(3);
  r.holds.forEach((h, i) => expect(h).toBeCloseTo(p.holds[i]! + (i + 1) * TAIL, 9));
  expect(r.tl.duration()).toBeCloseTo(r.holds.at(-1)!, 9);
  expect(r.tl.paused()).toBe(true);
});

test("schedule: the builds of a step run in the order they were added, on the step's own timeline", () => {
  const seen: string[] = [];
  const s = schedule(["one", "two"]);
  s.on("two", (tl) => { seen.push("two:first"); tl.to({}, { duration: 0.2 }); });
  s.on("one", (tl) => { seen.push("one"); tl.to({}, { duration: 0.4 }); });
  // a second build of the same step starts at the step's time 0 too: the step is as long as the longer one
  s.on("two", (tl) => { seen.push("two:second"); tl.to({}, { duration: 0.7 }, 0); });
  const r = s.done();
  expect(seen).toEqual(["one", "two:first", "two:second"]);
  expect(r.holds[0]).toBeCloseTo(0.4 + TAIL, 9);
  expect(r.holds[1]).toBeCloseTo(0.4 + TAIL + 0.7 + TAIL, 9);
});

test("schedule: put appends the part and starts its timeline with its step", () => {
  const layer = document.createElement("div");
  root.append(layer);
  const el = document.createElement("div");
  gsap.set(el, { opacity: 0 });
  const tl = tl0();
  tl.to(el, { opacity: 1, duration: 0.5, ease: "none" }, 0);
  const s = schedule(["first", "second"]);
  s.on("first", (t) => { t.to({}, { duration: 1 }); });
  // a build already on the step: the part still starts at the step's time 0, not after that build
  s.on("second", (t) => { t.to({}, { duration: 1 }); });
  const part = s.put("second", layer, { el, tl });
  expect(part.el).toBe(el);
  expect(el.parentElement).toBe(layer);
  const r = s.done();
  const start = r.holds[0]!; // 1 + TAIL
  expect(tl.startTime()).toBe(0); // the part's own timeline, inside its step
  r.tl.totalTime(start, true);
  expect(el.style.opacity).toBe("0");
  r.tl.totalTime(start + 0.25, true);
  expect(el.style.opacity).toBe("0.5");
  r.tl.totalTime(start + 0.5, true);
  expect(el.style.opacity).toBe("1");
  expect(r.holds[1]).toBeCloseTo(start + 1 + TAIL, 9); // the longer build sets the step's length
});

test("schedule throws on an unknown step id, in on and in put (and put appends nothing)", () => {
  const s = schedule(["a", "b"]);
  const f = (tl: Timeline) => { tl.to({}, { duration: 0.2 }); };
  expect(() => s.on("c" as "a", f)).toThrow(/unknown step id "c"/);
  const layer = document.createElement("div");
  expect(() => s.put("nope" as "a", layer, { el: document.createElement("div"), tl: tl0() })).toThrow(/unknown step id "nope"/);
  expect(layer.children).toHaveLength(0);
});

test("schedule throws on duplicate or missing ids, on a step with nothing on it, and on use after done()", () => {
  const f = (tl: Timeline) => { tl.to({}, { duration: 0.2 }); };
  expect(() => schedule(["a", "a"])).toThrow(/duplicate step id "a"/);
  expect(() => schedule([])).toThrow(/no step ids/);
  // TAIL alone does not make a step: an empty one is a press that shows nothing
  const empty = schedule(["a", "b"]);
  empty.on("a", f);
  expect(() => empty.done()).toThrow(/step "b" has no duration/);
  const s = schedule(["a"]);
  s.on("a", f);
  s.done();
  expect(() => s.on("a", f)).toThrow(/after done\(\)/);
  expect(() => s.done()).toThrow(/already called/);
});

// ---- spotlight ----------------------------------------------------------------------

const SIZE = { w: 1920, h: 1080 };
const A: Box = { x: 100, y: 200, w: 300, h: 100 };
const B: Box = { x: 800, y: 500, w: 200, h: 80 };
const C: Box = { x: 1200, y: 100, w: 400, h: 300 };
// on at A, move to B, off, back on at C (a jump while invisible)
const STOPS: SpotStop[] = [{ at: 0.2, box: A }, { at: 1.0, box: B }, { at: 1.8, box: null }, { at: 2.4, box: C }];
// Padded (pad 8) boxes as the hole's first edge (radius 12): "M<x+12> <y>H<x+w-12>".
const A_EDGE = "M104 192H396A12 12 0 0 1 408 204V296A12 12 0 0 1 396 308H104A12 12 0 0 1 92 296V204A12 12 0 0 1 104 192Z";
const B_EDGE = "M804 492H996";
const C_EDGE = "M1204 92H1596";

const holeD = (p: { el: SVGSVGElement }) => p.el.querySelector(".k-spot-dim")!.getAttribute("d")!;
const ring = (p: { el: SVGSVGElement }) => {
  const r = p.el.querySelector(".k-spot-ring")!;
  return ["x", "y", "width", "height", "rx"].map((k) => r.getAttribute(k));
};

test("spotlight is off before the first stop and follows the stops", () => {
  const p = spotlight(SIZE, STOPS);
  root.append(p.el);
  expect(p.tl.duration()).toBeCloseTo(2.4 + 0.45, 6);
  const dim = p.el.querySelector(".k-spot-dim")!;
  expect(dim.getAttribute("fill-rule")).toBe("evenodd");
  expect((dim as SVGElement).style.fill).toBe("var(--ink)");
  expect((p.el.querySelector(".k-spot-ring") as SVGElement).style.strokeWidth).toBe("3");

  p.tl.totalTime(0, true);
  expect(p.el.style.opacity).toBe("0");
  // the first stop fades in already at its box: no travel from anywhere
  p.tl.totalTime(0.3, true);
  expect(holeD(p)).toContain(A_EDGE);
  expect(Number(p.el.style.opacity)).toBeGreaterThan(0);
  expect(Number(p.el.style.opacity)).toBeLessThan(1);

  p.tl.totalTime(0.2 + 0.45, true);
  expect(p.el.style.opacity).toBe("1");
  expect(holeD(p).startsWith("M0 0H1920V1080H0Z")).toBe(true); // the full layer, then the hole
  expect(holeD(p)).toContain(A_EDGE);
  expect(ring(p)).toEqual(["92", "192", "316", "116", "12"]);

  p.tl.totalTime(1.2, true); // mid-move: neither box
  expect(holeD(p)).not.toContain("M104 192H396");
  expect(holeD(p)).not.toContain(B_EDGE);

  p.tl.totalTime(1.0 + 0.45, true);
  expect(holeD(p)).toContain(B_EDGE);
  expect(ring(p)).toEqual(["792", "492", "216", "96", "12"]);
});

test("spotlight null stop turns it off", () => {
  const p = spotlight(SIZE, STOPS);
  p.tl.totalTime(1.7, true);
  expect(p.el.style.opacity).toBe("1");
  p.tl.totalTime(1.8 + 0.45, true);
  expect(p.el.style.opacity).toBe("0");
  p.tl.totalTime(2.39, true); // still off: the hole waits where it was
  expect(p.el.style.opacity).toBe("0");
  expect(holeD(p)).toContain(B_EDGE);
  p.tl.totalTime(2.41, true); // back on: it jumped to C while invisible and fades in there
  expect(holeD(p)).toContain(C_EDGE);
  expect(Number(p.el.style.opacity)).toBeLessThan(0.1);
  p.tl.totalTime(2.85, true);
  expect(p.el.style.opacity).toBe("1");
  expect(holeD(p)).toContain(C_EDGE);
});

test("spotlight options: dim, pad, radius, colour, move, duration", () => {
  const p = spotlight(SIZE, [{ at: 0, box: A }], { dim: 0.7, pad: 0, radius: 0, color: "--system", move: 0.2, duration: 3 });
  expect(p.tl.duration()).toBeCloseTo(3, 6);
  expect((p.el.querySelector(".k-spot-dim") as SVGElement).style.fillOpacity).toBe("0.7");
  expect((p.el.querySelector(".k-spot-ring") as SVGElement).style.stroke).toBe("var(--system)");
  p.tl.totalTime(0.2, true);
  expect(holeD(p)).toBe("M0 0H1920V1080H0ZM100 200H400V300H100V200Z");
  // the corner radius never exceeds half the box
  const q = spotlight(SIZE, [{ at: 0, box: { x: 0, y: 0, w: 40, h: 10 } }], { pad: 0, radius: 12 });
  q.tl.totalTime(q.tl.duration(), true);
  expect(holeD(q)).toContain("M5 0H35A5 5 0 0 1 40 5");
});

test("spotlight refuses stops out of time order", () => {
  expect(() => spotlight(SIZE, [{ at: 1, box: A }, { at: 1, box: B }])).toThrow(/stop times must increase/);
  expect(() => spotlight(SIZE, [{ at: 1, box: A }, { at: 0.5, box: null }])).toThrow(/stop times must increase/);
});

test("spotlight is deterministic", () => expectDeterministic(() => spotlight(SIZE, STOPS), [0, 0.2, 0.6, 1.4, 2.5]));

test("spotlight stays deterministic when stops come faster than a move", () => {
  const close: SpotStop[] = [{ at: 0, box: A }, { at: 0.2, box: B }, { at: 0.3, box: C }, { at: 0.5, box: null }, { at: 0.6, box: A }];
  expectDeterministic(() => spotlight(SIZE, close), [0, 0.1, 0.25, 0.35, 0.55, 0.65, 1.2]);
});

// ---- logo ---------------------------------------------------------------------------

const RED_MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="#ff0000"/><circle cx="10" cy="10" r="6" fill="#00ff00"/></svg>`;

test("logo box has the requested height and keeps the art's aspect", () => {
  const r = logo({ href: "./mark.png", w: 200, h: 100 }, { x: 10, y: 20, h: 60 });
  expect(r.box).toEqual({ x: 10, y: 20, w: 120, h: 60 });
  expect(r.el.style.left).toBe("10px");
  expect(r.el.style.top).toBe("20px");
  expect(r.el.style.width).toBe("120px");
  expect(r.el.style.height).toBe("60px");
  expect(r.el.querySelector("image")!.getAttribute("href")).toBe("./mark.png");
  const s = logo(PAGE_SVG, { x: 0, y: 0, h: 48 }); // viewBox 32×32
  expect(s.box).toEqual({ x: 0, y: 0, w: 48, h: 48 });
});

test("logo plate sits pad outside the mark box, in paper or ink", () => {
  const light = logo(RED_MARK, { x: 100, y: 50, h: 60, plate: "light", pad: 10 });
  expect(light.box).toEqual({ x: 100, y: 50, w: 120, h: 60 });
  expect(light.el.style.left).toBe("90px");
  expect(light.el.style.top).toBe("40px");
  expect(light.el.style.width).toBe("140px");
  expect(light.el.style.height).toBe("80px");
  expect(light.el.style.background).toContain("var(--paper)");
  expect(light.el.style.borderRadius).toBe("12px");
  const dark = logo(RED_MARK, { x: 100, y: 50, h: 60, plate: "dark" });
  expect(dark.el.style.background).toContain("var(--ink)");
  expect(dark.el.style.left).toBe("88px"); // default pad 12
  const none = logo(RED_MARK, { x: 100, y: 50, h: 60, pad: 30 });
  expect(none.el.style.left).toBe("100px"); // no plate: pad is ignored
  expect(none.el.style.background).toBe("");
});

test("logo does not recolour SVG fills", () => {
  const r = logo(RED_MARK, { x: 0, y: 0, h: 60, plate: "dark" });
  expect(r.el.innerHTML).toContain('fill="#ff0000"');
  expect(r.el.innerHTML).toContain('fill="#00ff00"');
  expect(r.el.innerHTML).not.toMatch(/fill:|var\(--/);
});

test("logo fades and rises in at `at`", () => {
  const r = logo(RED_MARK, { x: 0, y: 0, h: 60, at: 0.5 });
  expect(r.tl.duration()).toBeCloseTo(0.95, 6);
  r.tl.totalTime(0.5, true);
  expect(r.el.style.visibility).toBe("hidden");
  expect(r.el.style.transform).toContain("24px");
  r.tl.totalTime(0.95, true);
  expect(r.el.style.visibility).toBe("inherit");
  expect(r.el.style.opacity).toBe("1");
});

test("logo is deterministic", () => {
  expectDeterministic(() => {
    const r = logo(RED_MARK, { x: 40, y: 30, h: 60, at: 0.3, plate: "light" });
    root.append(r.el);
    return r;
  }, [0, 0.3, 0.45, 0.6, 0.75]);
});
