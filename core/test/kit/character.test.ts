import { test, expect, beforeEach } from "bun:test";
import { character, MOODS, svgLayer } from "../../src/kit/index.ts";
import { expectDeterministic, host, PAGE_SVG } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

const make = () => {
  const layer = svgLayer(root, { w: 1920, h: 1080 });
  const c = character(PAGE_SVG, {
    x: 400, y: 600, size: 160,
    colors: { "#f3eef8": "--paper" },
    enter: { at: 0.2, kind: "pop" },
    blinks: [1.0, 2.0],
    looks: [{ at: 1.2, dx: 1, dy: -0.5 }],
    moods: [{ at: 1.5, mood: "worried" }, { at: 2.4, mood: "happy" }],
    hops: [2.6],
    shakes: [{ at: 1.6, dur: 0.4 }],
    idle: { from: 0.8, to: 3.4, seed: 4 },
  });
  layer.append(c.el);
  return c;
};

test("character: timeline is paused and as long as its last scheduled action (idle ends at 3.4 s)", () => {
  const c = make();
  expect(c.tl.paused()).toBe(true);
  expect(c.tl.duration()).toBeCloseTo(3.4, 6);
  const short = character(PAGE_SVG, { x: 0, y: 0, enter: { at: 0.5, kind: "pop" } });
  expect(short.tl.duration()).toBeCloseTo(0.5 + 0.56, 6); // squash 0.15 + stretch 0.11 + settle 0.3
  const padded = character(PAGE_SVG, { x: 0, y: 0, duration: 5 });
  expect(padded.tl.duration()).toBeCloseTo(5, 6);
});

test("character: seeking forward then backward reproduces the same DOM (fresh vs round trip vs stepping)", () => {
  expectDeterministic(make, [0, 0.1, 0.3, 0.75, 1.03, 1.3, 1.62, 1.8, 2.06, 2.5, 2.7, 3.0, 3.4]);
});

test("character: pop starts at scale 0, blink closes the lids, moods drive brows/arcs/sweat", () => {
  const c = make();
  const body = c.el.querySelector(".k-body")!;
  expect(body.getAttribute("transform")).toBe("scale(0 0)");
  c.tl.totalTime(1.0 + 0.06, true); // blink fully closed
  const blink = c.el.querySelector(".k-blink")!.getAttribute("transform")!;
  expect(blink).toBe("scale(1 0.08)");
  c.tl.totalTime(2.3, true); // worried, settled
  expect(c.el.querySelector(".k-brow")!.getAttribute("opacity")).toBe("1");
  expect(c.el.querySelector(".k-sweat")!.getAttribute("opacity")).toBe("1");
  expect(c.el.querySelector(".k-happy")!.getAttribute("opacity")).toBe("0");
  c.tl.totalTime(3.0, true); // happy
  expect(c.el.querySelector(".k-happy")!.getAttribute("opacity")).toBe("1");
  expect(c.el.querySelector(".k-sclera")!.getAttribute("opacity")).toBe("0");
  expect(Object.keys(MOODS).sort()).toEqual(["alarmed", "happy", "neutral", "sleepy", "worried"]);
});

test("character: sticker layers are flat shapes (no filters), ids scoped per instance, raster art supported", () => {
  const c = make();
  const html = c.el.outerHTML;
  expect(html).not.toMatch(/filter|blur|drop-shadow/i);
  expect(c.el.querySelector(".k-outline")!.children.length).toBeGreaterThan(0);
  expect(c.el.querySelector(".k-shadow")).not.toBeNull();
  const png = character({ href: "./plant.png", w: 256, h: 256 }, { x: 10, y: 20, size: 80, eyes: false });
  expect(png.el.querySelector("image")!.getAttribute("href")).toBe("./plant.png");
  expect(png.el.querySelector(".k-eye")).toBeNull();
  expect(png.box).toEqual({ x: -30, y: -60, w: 80, h: 80 });
});

test("character: the idle bob is seeded (same seed = same motion, different seed = different)", () => {
  const at = (seed: number) => {
    const c = character(PAGE_SVG, { x: 0, y: 0, idle: { from: 0, to: 4, seed } });
    c.tl.totalTime(1.37, true);
    return c.el.querySelector(".k-body")!.getAttribute("transform");
  };
  expect(at(3)).toBe(at(3));
  expect(at(3)).not.toBe(at(9));
});
