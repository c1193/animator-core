// Screenshot prints under happy-dom, which lays nothing out: fit() is pure arithmetic, so its boxes are compared with
// numbers worked out by hand and with the rules they must keep (inside the box, apart, never above natural size); lay()
// is read back from the inline geometry it writes, and its entrance by seeking the timeline it fills.
import { test, expect, beforeEach } from "bun:test";
import { BROWSER_FRAME, RISE, gsap, paper, preroll, prints, tl0, type Box } from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { expectDeterministic, host } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

type Shot = Parameters<typeof prints.fit>[0][number];
const desk = (w = 1600, h = 900): Shot => ({ src: `desk-${w}x${h}.png`, w, h, kind: "desktop" });
const phone = (w = 390, h = 844): Shot => ({ src: `phone-${w}x${h}.png`, w, h, kind: "phone" });
const SX = paper.SHEET_SHADOW.x, SY = paper.SHEET_SHADOW.y;
const EPS = 1e-6;

/** `a` lies inside `b` (edges may meet). */
const inside = (a: Box, b: Box) =>
  a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.h <= b.y + b.h + EPS;
/** `a` and `b` share no area (edges may meet). */
const apart = (a: Box, b: Box) =>
  a.x + a.w <= b.x + EPS || b.x + b.w <= a.x + EPS || a.y + a.h <= b.y + EPS || b.y + b.h <= a.y + EPS;
/** The box a print's element is placed at, read back from its inline style. */
const placedAt = (el: HTMLElement): Box => {
  const n = (v: string) => Number.parseFloat(v);
  return { x: n(el.style.left), y: n(el.style.top), w: n(el.style.width), h: n(el.style.height) };
};
const closeBox = (a: Box, b: Box) => {
  for (const k of ["x", "y", "w", "h"] as const) expect({ k, v: a[k] }).toEqual({ k, v: expect.closeTo(b[k], 2) });
};

test("the kit and the deck entry carry one prints namespace", () => {
  expect(deck.prints).toBe(prints);
  expect(Object.keys(prints).sort()).toEqual(["GAP", "PHONE", "PHONE_SHARE", "fit", "lay"]);
});

test("a small shot stays at its own size: the scale is never above 1", () => {
  // a box 800 × 600 once the shadow is taken off: far more room than either picture needs
  const box = { x: 100, y: 50, w: 800 + SX, h: 600 + SY };
  const [d] = prints.fit([desk(300, 200)], box).prints;
  expect(d!.scale).toBe(1);
  expect([d!.screen.w, d!.screen.h]).toEqual([300, 200]);
  // the browser frame adds its outline round the picture and its bar above it; the print is centred in the area
  const fw = 300 + 2 * BROWSER_FRAME.outline, fh = 200 + 2 * BROWSER_FRAME.outline + BROWSER_FRAME.bar;
  expect(d!.box).toEqual({ x: 100 + (800 - fw) / 2, y: 50 + (600 - fh) / 2, w: fw, h: fh });
  expect(d!.screen).toEqual({ x: d!.box.x + BROWSER_FRAME.outline, y: d!.box.y + BROWSER_FRAME.outline + BROWSER_FRAME.bar, w: 300, h: 200 });
  // beside a large shot that has to shrink, a small one still keeps its own pixels
  const pair = prints.fit([desk(4000, 2250), phone(200, 400)], { x: 0, y: 0, w: 1400, h: 700 }).prints;
  expect(pair[0]!.scale).toBeLessThan(1);
  expect(pair[1]!.scale).toBe(1);
  expect([pair[1]!.screen.w, pair[1]!.screen.h]).toEqual([200, 400]);
});

test("a large shot is fitted inside its cell by one factor, its shape kept, touching the cell on one side", () => {
  const box = { x: 100, y: 50, w: 800 + SX, h: 600 + SY };
  const ch = 2 * BROWSER_FRAME.outline + BROWSER_FRAME.bar;
  // 4:3 in a 4:3 area: the bar makes the height the limit, so the frame is as tall as the area
  const tall = prints.fit([desk(4000, 3000)], box).prints[0]!;
  expect(tall.scale).toBeCloseTo((600 - ch) / 3000, 12);
  expect(tall.box.h).toBeCloseTo(600, 9);
  expect(tall.box.y).toBeCloseTo(50, 9);
  expect(tall.screen.w / tall.screen.h).toBeCloseTo(4000 / 3000, 12);
  // 4:1: the width is the limit, so the frame is as wide as the area and centred down it
  const wide = prints.fit([desk(4000, 1000)], box).prints[0]!;
  expect(wide.scale).toBeCloseTo((800 - 2 * BROWSER_FRAME.outline) / 4000, 12);
  expect(wide.box.w).toBeCloseTo(800, 9);
  expect(wide.box.y).toBeCloseTo(50 + (600 - wide.box.h) / 2, 9);
  expect(wide.screen.w / wide.screen.h).toBeCloseTo(4, 12);
  // a phone: its frame takes its own band of paper round the picture
  const P = prints.PHONE;
  const p = prints.fit([phone()], box).prints[0]!;
  expect(p.scale).toBeCloseTo((600 - 2 * (P.outline + P.end)) / 844, 12);
  expect(p.screen.x - p.box.x).toBe(P.outline + P.side);
  expect(p.screen.y - p.box.y).toBe(P.outline + P.end);
  expect(p.box.w - p.screen.w).toBeCloseTo(2 * (P.outline + P.side), 9);
});

test("in a row a phone's cell gets PHONE_SHARE times the width a desktop's gets, and the row is packed GAP apart", () => {
  // both pictures are wider than their cells allow, so each frame is exactly as wide as its cell
  const area = { w: 1100, h: 600 };
  const [d, p] = prints.fit([desk(), phone()], { x: 0, y: 0, w: area.w + SX, h: area.h + SY }).prints;
  const unit = (area.w - prints.GAP) / (1 + prints.PHONE_SHARE);
  expect(d!.box.w).toBeCloseTo(unit, 9);
  expect(p!.box.w).toBeCloseTo(unit * prints.PHONE_SHARE, 9);
  expect(p!.box.x - (d!.box.x + d!.box.w)).toBeCloseTo(prints.GAP, 9);
  // one row, its prints centred on its middle line
  expect(d!.box.y + d!.box.h / 2).toBeCloseTo(p!.box.y + p!.box.h / 2, 9);
});

test("the prints lie in two rows only where two rows show more of the pictures", () => {
  const fit = (shots: Shot[], w: number, h: number) => prints.fit(shots, { x: 0, y: 0, w: w + SX, h: h + SY });
  // four desktops in a box about as tall as it is wide: 2 × 2
  expect(fit([desk(), desk(), desk(), desk()], 1000, 672).rows).toBe(2);
  // four phones across a wide box: one row
  expect(fit([phone(), phone(), phone(), phone()], 1600, 672).rows).toBe(1);
  // a desktop and a phone side by side, as on the fixture slide
  expect(fit([desk(), phone()], 1090, 579).rows).toBe(1);
  // two desktops in a tall narrow box: one above the other
  const stacked = fit([desk(), desk()], 700, 900);
  expect(stacked.rows).toBe(2);
  expect(stacked.prints[1]!.box.y).toBeGreaterThan(stacked.prints[0]!.box.y + stacked.prints[0]!.box.h);
  // three in two rows: the first two on top, left to right, the third under them
  const three = fit([desk(), desk(), desk()], 1000, 672);
  expect(three.rows).toBe(2);
  const [a, b, c] = three.prints;
  expect(a!.box.y).toBeCloseTo(b!.box.y, 9);
  expect(b!.box.x).toBeGreaterThan(a!.box.x + a!.box.w);
  expect(c!.box.y).toBeGreaterThanOrEqual(a!.box.y + a!.box.h + prints.GAP - EPS);
  // shots that fit at their own size in either arrangement: one row
  expect(fit([desk(300, 200), desk(300, 200)], 1000, 672).rows).toBe(1);
});

const SETS: Record<string, Shot[]> = {
  "1 desktop": [desk(1920, 1080)],
  "1 phone": [phone(1170, 2532)],
  "2 desktops": [desk(1280, 800), desk(1920, 1080)],
  "desktop, phone": [desk(), phone()],
  "phone, desktop": [phone(), desk(1280, 800)],
  "3 desktops": [desk(), desk(1280, 800), desk(1440, 900)],
  "phone, desktop, phone": [phone(), desk(), phone(1170, 2532)],
  "4 desktops": [desk(), desk(), desk(1280, 800), desk(800, 500)],
  "4 phones": [phone(), phone(1170, 2532), phone(), phone(300, 600)],
  "2 and 2": [desk(), phone(), desk(1280, 800), phone()],
};
const BOXES: Record<string, Box> = {
  content: { x: 96, y: 288, w: 1728, h: 672 },
  right: { x: 728, y: 288, w: 1096, h: 586 },
  tall: { x: 100, y: 90, w: 620, h: 900 },
  small: { x: 40, y: 40, w: 760, h: 420 },
};

test("every print and its shadow lie inside the box, apart from each other, for 1 to 4 shots of either kind", () => {
  let n = 0;
  for (const [name, shots] of Object.entries(SETS)) {
    for (const [where, box] of Object.entries(BOXES)) {
      const f = prints.fit(shots, box);
      expect({ name, where, count: f.prints.length }).toEqual({ name, where, count: shots.length });
      const links = f.prints.map((p) => ({ ...p.box, w: p.box.w + SX, h: p.box.h + SY }));
      for (const [i, p] of f.prints.entries()) {
        const s = shots[i]!;
        expect({ name, where, i, inBox: inside(links[i]!, box), screenInFrame: inside(p.screen, p.box) })
          .toEqual({ name, where, i, inBox: true, screenInFrame: true });
        expect(p.scale).toBeLessThanOrEqual(1);
        expect(p.kind).toBe(s.kind!);
        expect(p.screen.w).toBeCloseTo(s.w * p.scale, 9);
        expect(p.screen.h).toBeCloseTo(s.h * p.scale, 9);
        for (let j = i + 1; j < links.length; j++) expect({ name, where, i, j, apart: apart(links[i]!, links[j]!) }).toEqual({ name, where, i, j, apart: true });
      }
      // the same, read back from the elements lay() places
      const laid = prints.lay(shots, box);
      const els = laid.prints.map((p) => p.el);
      expect(laid.el.children.length).toBe(shots.length);
      for (const [i, el] of els.entries()) {
        const at = placedAt(el);
        closeBox(at, f.prints[i]!.box);
        expect(inside({ ...at, w: at.w + SX, h: at.h + SY }, box)).toBe(true);
        for (let j = i + 1; j < els.length; j++) {
          const other = placedAt(els[j]!);
          expect(apart({ ...at, w: at.w + SX, h: at.h + SY }, { ...other, w: other.w + SX, h: other.h + SY })).toBe(true);
        }
      }
      n++;
    }
  }
  expect(n).toBe(Object.keys(SETS).length * Object.keys(BOXES).length);
});

test("fewer than 1 or more than 4 shots, no picture, a size that is not above 0, an unknown kind and a box too small all throw", () => {
  const box = BOXES.content!;
  expect(() => prints.fit([], box)).toThrow(/1 to 4 shots, got 0/);
  expect(() => prints.fit([desk(), desk(), desk(), desk(), desk()], box)).toThrow(/1 to 4 shots, got 5/);
  expect(() => prints.lay([], box)).toThrow(/1 to 4 shots/);
  // no stand-in frame for a picture that is not there
  expect(() => prints.lay([desk(), { ...phone(), src: "" }], box)).toThrow(/shot 2 has no src/);
  expect(() => prints.fit([{ w: 800, h: 600 } as Shot], box)).toThrow(/shot 1 has no src/);
  expect(() => prints.fit([desk(0, 900)], box)).toThrow(/shot 1 needs its own size/);
  expect(() => prints.fit([desk(), phone(390, Number.NaN)], box)).toThrow(/shot 2 needs its own size/);
  expect(() => prints.fit([{ src: "a.png", w: 800, h: 600, kind: "tablet" as "phone" }], box)).toThrow(/shot 1 has kind "tablet"/);
  expect(() => prints.fit([desk()], { x: 0, y: 0, w: 60, h: 60 })).toThrow(/too small for 1 framed shots/);
  // with no kind a shot is a desktop
  expect(prints.fit([{ src: "a.png", w: 800, h: 600 }], box).prints[0]!.kind).toBe("desktop");
});

test("a desktop print is the kit's browser frame, sized so its screen is the picture", () => {
  const p = prints.lay([desk()], BOXES.right!).prints[0]!;
  expect([...p.el.classList]).toEqual(["k-browser", "kp-print", "kp-print-desktop"]);
  expect(p.el.querySelectorAll(".k-browser-dot").length).toBe(3);
  expect(p.el.querySelector<HTMLElement>(".k-browser-bar")!.style.height).toBe(`${BROWSER_FRAME.bar}px`);
  const screen = p.el.querySelector<HTMLElement>(".k-browser-screen")!;
  expect(Number.parseFloat(screen.style.width)).toBeCloseTo(p.screen.w, 2);
  expect(Number.parseFloat(screen.style.height)).toBeCloseTo(p.screen.h, 2);
  const img = screen.querySelector("img")!;
  expect([img.className, img.getAttribute("src"), img.alt]).toEqual(["kp-print-shot", "desk-1600x900.png", ""]);
  expect(Number.parseFloat(img.style.width)).toBeCloseTo(p.screen.w, 2);
  expect(Number.parseFloat(img.style.height)).toBeCloseTo(p.screen.h, 2);
});

test("a phone print: the picture behind an ink edge inside a band of paper, a slot in the top band", () => {
  const P = prints.PHONE;
  const p = prints.lay([phone()], BOXES.right!).prints[0]!;
  expect(p.el.className).toBe("kp-print kp-print-phone");
  expect([p.el.style.borderWidth, p.el.style.borderStyle, p.el.style.borderColor]).toEqual([`${P.outline}px`, "solid", "var(--ink)"]);
  expect([p.el.style.borderRadius, p.el.style.background]).toEqual([`${P.radius}px`, "var(--paper-shade)"]);
  const glass = p.el.querySelector<HTMLElement>(".kp-print-glass")!;
  expect([glass.style.left, glass.style.top, glass.style.borderWidth]).toEqual([`${P.side - P.edge}px`, `${P.end - P.edge}px`, `${P.edge}px`]);
  expect(glass.style.borderRadius).toBe(`${P.glass + P.edge}px`);
  // the picture starts just inside the ink edge, which is placed from the inside of the outline: on the stage that is
  // where fit() says the screen is
  const frame = placedAt(p.el);
  expect(frame.x + P.outline + Number.parseFloat(glass.style.left) + P.edge).toBeCloseTo(p.screen.x, 2);
  expect(frame.y + P.outline + Number.parseFloat(glass.style.top) + P.edge).toBeCloseTo(p.screen.y, 2);
  const img = glass.querySelector("img")!;
  expect(Number.parseFloat(img.style.width)).toBeCloseTo(p.screen.w, 2);
  expect(Number.parseFloat(img.style.height)).toBeCloseTo(p.screen.h, 2);
  // the slot is centred across, inside the top band
  const slot = p.el.querySelector<HTMLElement>(".kp-print-slot")!;
  const sw = Number.parseFloat(slot.style.width);
  expect(Number.parseFloat(slot.style.left) + sw / 2).toBeCloseTo((frame.w - 2 * P.outline) / 2, 2);
  expect(Number.parseFloat(slot.style.top) + Number.parseFloat(slot.style.height)).toBeLessThan(P.end);
});

test("both kinds cast the paper sheet's hard shadow, and link adds it to the box", () => {
  const sheet = paper.card({ x: 0, y: 0, w: 10, h: 10 }).el.style.boxShadow;
  const laid = prints.lay([desk(), phone()], BOXES.right!);
  for (const p of laid.prints) {
    expect(p.el.style.boxShadow).toBe(sheet);
    expect(p.link).toEqual({ x: p.box.x, y: p.box.y, w: p.box.w + SX, h: p.box.h + SY });
  }
});

test("every class a print writes is kp-, beside the browser frame's own k-browser classes", () => {
  const laid = prints.lay([desk(), phone(), desk(1280, 800)], BOXES.content!);
  const classes = new Set([laid.el, ...laid.el.querySelectorAll("*")].flatMap((e) => [...e.classList]));
  expect([...classes].filter((k) => !k.startsWith("kp-") && !k.startsWith("k-browser"))).toEqual([]);
  expect([...classes].filter((k) => k.startsWith("kp-")).sort())
    .toEqual(["kp-print", "kp-print-desktop", "kp-print-glass", "kp-print-phone", "kp-print-shot", "kp-print-slot", "kp-prints"]);
});

test("the prints are hidden at mount, rise in one after another, and are settled at the timeline's end", () => {
  const laid = prints.lay([desk(), phone()], BOXES.right!);
  root.append(laid.el);
  const els = laid.prints.map((p) => p.el);
  for (const el of els) {
    expect([el.style.visibility, el.style.opacity]).toEqual(["hidden", "0"]);
    expect(gsap.getProperty(el, "y")).toBe(RISE.px);
  }
  const at = 0.2;
  const tl = tl0();
  laid.show(tl, at);
  preroll(tl);
  tl.totalTime(at, true);
  expect(els.map((e) => e.style.visibility)).toEqual(["hidden", "hidden"]);
  // the second starts the kit's row stagger after the first
  tl.totalTime(at + RISE.each / 2, true);
  expect(els.map((e) => e.style.visibility)).toEqual(["inherit", "hidden"]);
  tl.totalTime(tl.duration(), true);
  expect(tl.duration()).toBeCloseTo(at + RISE.each + RISE.dur, 9);
  for (const el of els) {
    expect([el.style.visibility, el.style.opacity]).toEqual(["inherit", "1"]);
    expect(gsap.getProperty(el, "y")).toBe(0);
  }
});

test("one print's own show brings in that print alone", () => {
  const laid = prints.lay([desk(), phone()], BOXES.right!);
  root.append(laid.el);
  const tl = tl0();
  laid.prints[1]!.show(tl, 0);
  preroll(tl);
  tl.totalTime(tl.duration(), true);
  expect(laid.prints.map((p) => p.el.style.visibility)).toEqual(["hidden", "inherit"]);
});

test("the prints' entrance is deterministic under seeking", () => {
  expectDeterministic(() => {
    const laid = prints.lay([desk(), phone(), desk(1280, 800)], BOXES.content!);
    root.append(laid.el);
    const tl = tl0();
    laid.show(tl, 0.1);
    preroll(tl);
    return { el: laid.el, tl };
  }, [0, 0.1, 0.15, 0.2, 0.3, 0.45, 0.6, 0.8]);
});
