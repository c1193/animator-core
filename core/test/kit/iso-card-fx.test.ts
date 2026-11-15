import { test, expect, beforeEach } from "bun:test";
import {
  background, card, faces, glow, gsap, highlight, iso, isoBlock, isoBuilding, isoDesk, isoFactory, isoScene, isoServer,
  isoSmoke, isoTile, isoTree, panel, pop, stagger, svgLayer, wipe, type IsoFrame,
} from "../../src/kit/index.ts";
import { expectDeterministic, host, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });
const F: IsoFrame = { ox: 800, oy: 300, u: 60 };

// ---- iso ------------------------------------------------------------------------

test("iso: 2:1 dimetric projection and token face shading", () => {
  expect(iso(F, 0, 0, 0)).toEqual({ x: 800, y: 300 });
  expect(iso(F, 1, 0, 0)).toEqual({ x: 860, y: 330 });
  expect(iso(F, 0, 1, 0)).toEqual({ x: 740, y: 330 });
  expect(iso(F, 0, 0, 1)).toEqual({ x: 800, y: 300 - 60 * 1.15 });
  expect(faces("concrete")).toEqual({ top: "var(--concrete)", left: "var(--concrete-side)", right: "var(--concrete-deep)" });
  expect(faces("system").right).toMatch(/^color-mix\(in oklab, var\(--system\), var\(--ink\)/);
});

test("isoBlock: rises from height 0 (hidden) to full; box/top from projected corners", () => {
  const b = isoBlock(F, { x: 0, y: 0, w: 2, d: 1, h: 1, rise: { at: 0.3, dur: 0.5 } });
  expect(b.tl.duration()).toBeCloseTo(0.8, 6);
  expect(b.el.getAttribute("visibility")).toBe("hidden");
  b.tl.totalTime(0.8, true);
  expect(b.el.getAttribute("visibility")).toBe("visible");
  expect(b.el.querySelector(".k-top")!.getAttribute("points")).toBe("800,231 920,291 860,321 740,261");
  expect(b.top).toEqual(iso(F, 1, 0.5, 1));
  expect(b.box.w).toBeCloseTo(180, 6);
});

test("isoScene + prefabs: painter's order, durations, deterministic build-up", () => {
  const make = () => {
    const s = isoScene(F, {
      plate: { x: 0, y: 0, w: 8, d: 6, at: 0.1 },
      items: [
        isoServer(F, { x: 6, y: 2, at: 0.6, blink: { from: 1, to: 3 } }),
        isoFactory(F, { x: 0.5, y: 0.5, at: 0.3, smoke: { from: 1, to: 3.5 } }),
        isoBuilding(F, { x: 4, y: 0.5, at: 0.4 }),
        isoDesk(F, { x: 3, y: 4, at: 0.5 }),
        isoTree(F, { x: 0.5, y: 4.5, at: 0.7 }),
      ],
    });
    svgLayer(root, { w: 1920, h: 1080 }).append(s.el);
    return s;
  };
  const s = make();
  expect(s.tl.duration()).toBeCloseTo(3.5, 6); // smoke runs to 3.5 s
  const order = [...s.el.children].map((e) => e.getAttribute("class"));
  // painter's order by footprint centre depth (x + y): back first
  expect(order).toEqual(["k-iso-tile", "k-factory", "k-tree", "k-building", "k-desk", "k-server"]);
  expect(s.el.outerHTML).not.toMatch(/filter|blur/i);
  expectDeterministic(make, [0, 0.2, 0.45, 0.8, 1.1, 1.73, 2.5, 3.4, 3.5]);
});

test("isoSmoke / isoTile: pure functions of time", () => {
  expectDeterministic(() => {
    const sm = isoSmoke(F, { x: 1, y: 1, z: 2, from: 0.5, to: 4 });
    svgLayer(root, { w: 10, h: 10 }).append(sm.el);
    return sm;
  }, [0, 0.6, 1.9, 3.3, 4]);
  const t = isoTile(F, { x: 0, y: 0, w: 4, d: 3, at: 0.2 });
  expect(t.tl.duration()).toBeCloseTo(0.9, 6);
  expect(t.el.querySelectorAll(".k-plate-shadow polygon").length).toBe(3); // stepped flat shadow, no blur
});

// ---- card / panel ---------------------------------------------------------------

const CARD_TEXT = ["ทะเบียนใบอนุญาต", "ใบอนุญาตโรงงาน", "ปกติ", "ใกล้หมดอายุ", "ต่ออายุแล้ว"];

test("card: fixed-height layout gives world boxes; every string through ctx.text.th", () => {
  const ctx = textCtx(CARD_TEXT);
  const c = card(ctx, {
    x: 100, y: 50, w: 500, title: "ทะเบียนใบอนุญาต",
    rows: [{ text: "ใบอนุญาตโรงงาน", status: { tone: "ok", text: "ปกติ" } }, { bar: 0.5 }, { text: "ใบอนุญาตโรงงาน", status: { tone: "warn", text: "ใกล้หมดอายุ" } }],
  });
  expect(c.box).toEqual({ x: 100, y: 50, w: 500, h: 66 + 24 + 3 * 66 });
  expect(c.rowBox(2)).toEqual({ x: 100, y: 50 + 66 + 12 + 132, w: 500, h: 66 });
  expect(ctx.calls).toEqual(["ทะเบียนใบอนุญาต", "ใบอนุญาตโรงงาน", "ปกติ", "ใบอนุญาตโรงงาน", "ใกล้หมดอายุ"]);
  expect(() => card(textCtx([]), { x: 0, y: 0, w: 100, title: "ทะเบียนใบอนุญาต", rows: [] })).toThrow(/not pre-segmented/);
});

test("card: entrance + status swap + highlight durations, deterministic", () => {
  const ctx = textCtx(CARD_TEXT);
  const make = () => {
    const c = card(ctx, {
      x: 0, y: 0, w: 480, title: "ทะเบียนใบอนุญาต", enter: { at: 0.2, stagger: 0.1 },
      rows: [{ text: "ใบอนุญาตโรงงาน", status: { tone: "warn", text: "ใกล้หมดอายุ" } }, { bar: 0.4 }],
    });
    c.highlight(c.tl, 1.0, 0, 0.5);
    c.status(c.tl, 1.5, 0, "ok", "ต่ออายุแล้ว");
    root.append(c.el);
    return c;
  };
  const c = make();
  expect(c.tl.duration()).toBeCloseTo(2.35, 6); // highlight: 1.0 + 0.45 sweep + 0.5 hold + 0.4 fade
  expectDeterministic(make, [0, 0.25, 0.5, 0.9, 1.2, 1.6, 2.02]);
  const p = panel({ x: 10, y: 20, w: 600, h: 400, enter: { at: 0.5 } });
  expect(p.tl.duration()).toBeCloseTo(1.1, 6);
  expect(p.screenBox).toEqual({ x: 26, y: 36, w: 568, h: 368 });
});

// ---- fx -----------------------------------------------------------------------------

test("pop / stagger / wipe add to the given timeline at the given time", () => {
  const tl = gsap.timeline({ paused: true });
  const els = [0, 1, 2].map(() => { const d = document.createElement("div"); root.append(d); return d; });
  pop(tl, els[0]!, 1.0);
  expect(tl.duration()).toBeCloseTo(1.5, 6);
  stagger(tl, els, 2.0, { each: 0.1 });
  expect(tl.duration()).toBeCloseTo(2.0 + 0.2 + 0.45, 6);
  wipe(tl, els[1]!, 3.0, { dur: 0.6 });
  expect(tl.duration()).toBeCloseTo(3.6, 6);
  tl.totalTime(3.3, true);
  expect(els[1]!.style.clipPath).toMatch(/^inset\(0 [\d.]+% 0 0\)$/);
  tl.totalTime(0, true);
  expect(els[0]!.style.visibility).toBe("hidden");
});

test("highlight / glow are parts with their own durations; glow is a radial gradient, not a blur", () => {
  const h = highlight({ x: 0, y: 0, w: 200, h: 40 }, { at: 0.5, out: 2 });
  expect(h.tl.duration()).toBeCloseTo(2.35, 6);
  const g = glow({ x: 100, y: 100, r: 80, at: 1, dur: 0.5, hold: 1 });
  expect(g.tl.duration()).toBeCloseTo(3.0, 6);
  expect(g.el.querySelector("radialGradient")).not.toBeNull();
  expect(g.el.outerHTML).not.toMatch(/blur|filter/i);
  expectDeterministic(() => glow({ x: 0, y: 0, r: 50, at: 0.2, dur: 0.4, hold: 0.5 }), [0, 0.3, 0.7, 1.2, 1.5]);
});

// ---- ground -------------------------------------------------------------------------

test("background: static layer inserted BEHIND the camera world (in the sequence root), grain PNG, night cross-fade", () => {
  const seq = document.createElement("div");
  const world = document.createElement("div");
  seq.append(world);
  root.append(seq);
  const bg = background(world, { w: 1920, h: 1080 }, { night: [{ at: 2, amount: 1, dur: 1 }] });
  expect(seq.firstElementChild).toBe(bg.el);
  expect(world.contains(bg.el)).toBe(false);
  const grain = bg.el.querySelector(".k-grain") as HTMLElement;
  expect(grain.style.backgroundImage).toMatch(/grain-256.*\.png/);
  expect(bg.tl.duration()).toBeCloseTo(3, 6);
  bg.tl.totalTime(3, true);
  expect((bg.el.querySelector(".k-night") as HTMLElement).style.opacity).toBe("1");
  expect(bg.el.outerHTML).not.toMatch(/blur|backdrop/i);
});

test("highlight / panel / background(night): deterministic under any seek order", () => {
  expectDeterministic(() => {
    const h = highlight({ x: 10, y: 10, w: 200, h: 40 }, { at: 0.3, out: 1.4 });
    root.append(h.el);
    return h;
  }, [0, 0.4, 0.8, 1.5, 1.75]);
  expectDeterministic(() => {
    const p = panel({ x: 0, y: 0, w: 500, h: 300, kind: "phone", enter: { at: 0.2 } });
    root.append(p.el);
    return p;
  }, [0, 0.3, 0.5, 0.8]);
  expectDeterministic(() => {
    const seq = document.createElement("div");
    const world = document.createElement("div");
    seq.append(world);
    root.append(seq);
    const bg = background(world, { w: 640, h: 360 }, { night: [{ at: 0.5, amount: 1, dur: 1 }, { at: 2, amount: 0, dur: 0.5 }] });
    return bg;
  }, [0, 0.7, 1.5, 2.2, 2.5]);
});
