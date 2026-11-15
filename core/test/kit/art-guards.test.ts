import { test, expect, beforeEach, afterEach } from "bun:test";
import {
  arrow, background, card, character, colorsOf, counter, drawPath, glow, isoBuilding, isoFactory, isoScene, isoServer, label,
  morph, parseSvg, recolor, ring, shapes, svgLayer, travel, svgEl, type IsoFrame,
} from "../../src/kit/index.ts";
import { GRAD_SVG, host, PAGE_SVG, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

test("parseSvg: viewBox, refuses scripts / foreignObject / event handlers", () => {
  const p = parseSvg(PAGE_SVG);
  expect([p.vx, p.vy, p.vw, p.vh]).toEqual([0, 0, 32, 32]);
  expect(() => parseSvg('<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>')).toThrow(/refused/);
  expect(() => parseSvg('<svg viewBox="0 0 1 1"><rect onload="x()"/></svg>')).toThrow(/refused/);
  expect(() => parseSvg("<div/>")).toThrow(/not an <svg>/);
});

test("recolor: literal colours → token styles; colorsOf lists the palette to map", () => {
  expect(colorsOf(PAGE_SVG)).toEqual(["#b4acbc", "#f3eef8", "#cdc4d6"]);
  const out = recolor(PAGE_SVG, { "#F3EEF8": "--paper" });
  expect(out).toContain("fill: var(--paper)");
  expect(out).not.toContain("fill: var(--ink)");
});

test("art ids are scoped per instance (two characters with gradients never collide)", () => {
  const layer = svgLayer(root, { w: 100, h: 100 });
  const a = character(GRAD_SVG, { x: 0, y: 0 });
  const b = character(GRAD_SVG, { x: 0, y: 0 });
  layer.append(a.el, b.el);
  const ids = [...layer.querySelectorAll("[id]")].map((e) => e.id);
  expect(new Set(ids).size).toBe(ids.length);
  const fill = a.el.querySelector(".k-art rect")!.getAttribute("fill")!;
  expect(fill).toMatch(/^url\(#kx\d+-g\)$/);
  expect(a.el.querySelector(fill.slice(4, -1))).not.toBeNull();
});

test("no unseeded randomness or wall clock: building and seeking every component never calls Math.random / Date.now / performance.now", () => {
  const F: IsoFrame = { ox: 500, oy: 200, u: 50 };
  const ctx = textCtx(["ใบอนุญาต", "ปกติ", "+"]);
  const origRandom = Math.random, origNow = Date.now, origPerf = performance.now.bind(performance);
  const calls: string[] = [];
  Math.random = () => { calls.push("Math.random"); return origRandom(); };
  Date.now = () => { calls.push("Date.now"); return origNow(); };
  performance.now = () => { calls.push("performance.now"); return origPerf(); };
  try {
    const layer = svgLayer(root, { w: 1920, h: 1080 });
    const parts = [
      character(PAGE_SVG, { x: 100, y: 100, enter: { at: 0.1 }, blinks: [1], idle: { from: 0, to: 2, seed: 2 }, shakes: [{ at: 1.2 }] }),
      ring({ x: 0, y: 0, max: 10, value: 10, enter: { at: 0 }, steps: [{ at: 0.5, value: 2, dur: 1 }] }),
      drawPath("M0 0 L100 100", { at: 0, dur: 1, head: true, dashed: true }),
      arrow({ x: 0, y: 0 }, { x: 50, y: 50 }, { at: 0.2 }),
      travel("M0 0 C 50 -50 100 -50 150 0", { token: svgEl("circle", { r: 4 }), at: 0.5 }),
      morph(shapes.sheet(0, 0, 10, 10), { steps: [{ at: 0.2, d: shapes.circle(50, 50, 5) }] }),
      isoScene(F, { plate: { x: 0, y: 0, w: 4, d: 4, at: 0 }, items: [isoFactory(F, { x: 0, y: 0, at: 0.2, smoke: { from: 0.5, to: 2 } }), isoServer(F, { x: 2, y: 2, blink: { from: 0, to: 2 } }), isoBuilding(F, { x: 2, y: 0 })] }),
      glow({ x: 0, y: 0, r: 10, at: 0.3 }),
    ];
    for (const p of parts) layer.append(p.el);
    const html = [
      label(ctx, "ใบอนุญาต", { x: 0, y: 0, enter: { at: 0.2, kind: "wipe" } }),
      counter(ctx, { x: 0, y: 0, from: 0, to: 99, at: 0.2, suffix: "+" }),
      card(ctx, { x: 0, y: 0, w: 300, rows: [{ text: "ใบอนุญาต", status: { tone: "ok", text: "ปกติ" } }], enter: { at: 0.1 } }),
      background(root, { w: 100, h: 100 }),
    ];
    for (const p of html) root.append(p.el);
    for (const p of [...parts, ...html]) for (const t of [0.7, 2.5, 0.1, 1.3]) p.tl.totalTime(t, true);
  } finally {
    Math.random = origRandom;
    Date.now = origNow;
    performance.now = origPerf;
  }
  expect(calls).toEqual([]);
});
