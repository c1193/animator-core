// Screenshot prints under happy-dom, which lays nothing out: fit() is pure arithmetic, so its boxes are compared with
// numbers worked out by hand and with the rules they must keep (inside the box, apart, never above natural size); lay()
// is read back from the inline geometry it writes, and its entrance by seeking the timeline it fills. A turned print is
// checked by its four corners, and its shadow's, turned here by the test itself about the middle of its box.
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
/** Laid straight: the numbers worked out by hand below are those of unturned prints. */
const FLAT = { turn: false } as const;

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
/**
 * What a print covers on the stage: its frame `box` turned by `deg` (clockwise, as CSS rotate) about the box's middle,
 * and its shadow, the same rectangle moved by the sheet shadow in the frame's own axes; given as the box round all
 * eight corners.
 */
const covers = (box: Box, deg: number): Box => {
  const a = (deg * Math.PI) / 180;
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([sx, sy]) => [0, 1].map((s) => {
    const dx = (sx! * box.w) / 2 + s * SX, dy = (sy! * box.h) / 2 + s * SY;
    return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
  }));
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
/** px between two boxes that share no area (0 when they meet or overlap). */
const space = (a: Box, b: Box) => Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
/** The degrees in a `rotate(<n>deg)` transform, 0 for none. */
const turnOf = (el: HTMLElement) => {
  const m = /^rotate\((-?[\d.]+)deg\)$/.exec(el.style.transform);
  expect(el.style.transform === "" || m !== null).toBe(true);
  return m ? Number(m[1]) : 0;
};

test("the kit and the deck entry carry one prints namespace", () => {
  expect(deck.prints).toBe(prints);
  expect(Object.keys(prints).sort()).toEqual(["GAP", "MIN_SHOWN", "PHONE", "PHONE_SHARE", "TURN", "fit", "lay"]);
});

test("a small shot stays at its own size: the scale is never above 1", () => {
  // a box 800 × 600 once the shadow is taken off: far more room than either picture needs
  const box = { x: 100, y: 50, w: 800 + SX, h: 600 + SY };
  const [d] = prints.fit([desk(300, 200)], box, FLAT).prints;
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

test("laid straight, a large shot is fitted inside its cell by one factor, its shape kept, touching the cell on one side", () => {
  const box = { x: 100, y: 50, w: 800 + SX, h: 600 + SY };
  const ch = 2 * BROWSER_FRAME.outline + BROWSER_FRAME.bar;
  // 4:3 in a 4:3 area: the bar makes the height the limit, so the frame is as tall as the area
  const tall = prints.fit([desk(4000, 3000)], box, FLAT).prints[0]!;
  expect(tall.scale).toBeCloseTo((600 - ch) / 3000, 12);
  expect(tall.box.h).toBeCloseTo(600, 9);
  expect(tall.box.y).toBeCloseTo(50, 9);
  expect(tall.screen.w / tall.screen.h).toBeCloseTo(4000 / 3000, 12);
  // 4:1: the width is the limit, so the frame is as wide as the area and centred down it
  const wide = prints.fit([desk(4000, 1000)], box, FLAT).prints[0]!;
  expect(wide.scale).toBeCloseTo((800 - 2 * BROWSER_FRAME.outline) / 4000, 12);
  expect(wide.box.w).toBeCloseTo(800, 9);
  expect(wide.box.y).toBeCloseTo(50 + (600 - wide.box.h) / 2, 9);
  expect(wide.screen.w / wide.screen.h).toBeCloseTo(4, 12);
  // a phone: its frame takes its own band of paper round the picture
  const P = prints.PHONE;
  const p = prints.fit([phone()], box, FLAT).prints[0]!;
  expect(p.scale).toBeCloseTo((600 - 2 * (P.outline + P.end)) / 844, 12);
  expect(p.screen.x - p.box.x).toBe(P.outline + P.side);
  expect(p.screen.y - p.box.y).toBe(P.outline + P.end);
  expect(p.box.w - p.screen.w).toBeCloseTo(2 * (P.outline + P.side), 9);
});

test("laid straight, in a row a phone's cell gets PHONE_SHARE times the width a desktop's gets, and the row is packed GAP apart", () => {
  // both pictures are wider than their cells allow, so each frame is exactly as wide as its cell
  const area = { w: 1100, h: 600 };
  const [d, p] = prints.fit([desk(), phone()], { x: 0, y: 0, w: area.w + SX, h: area.h + SY }, FLAT).prints;
  const unit = (area.w - prints.GAP) / (1 + prints.PHONE_SHARE);
  expect(d!.box.w).toBeCloseTo(unit, 9);
  expect(p!.box.w).toBeCloseTo(unit * prints.PHONE_SHARE, 9);
  expect(p!.box.x - (d!.box.x + d!.box.w)).toBeCloseTo(prints.GAP, 9);
  // one row, its prints centred on its middle line
  expect(d!.box.y + d!.box.h / 2).toBeCloseTo(p!.box.y + p!.box.h / 2, 9);
});

test("the prints lie in two rows only where two rows show the smallest print larger, the total breaking a tie", () => {
  const fit = (shots: Shot[], w: number, h: number) => {
    const box = { x: 0, y: 0, w: w + SX, h: h + SY };
    const flat = prints.fit(shots, box, FLAT);
    // turned prints make the same choice here
    expect(prints.fit(shots, box).rows).toBe(flat.rows);
    return flat;
  };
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
  // shots that fit at their own size in either arrangement: a full tie, so one row
  expect(fit([desk(300, 200), desk(300, 200)], 1000, 672).rows).toBe(1);
  // a small shot shown at its own size either way ties the smallest print; two rows show the other three larger
  const tie = fit([desk(120, 80), desk(), desk(), desk()], 1000, 672);
  expect(tie.prints[0]!.scale).toBe(1);
  expect(tie.rows).toBe(2);
  // three desktops and a phone: one row would show more picture in all, but shrinks the phone to 67 px across; two
  // rows keep it near 98 px and the desktops about as large
  const mixed = fit([desk(1024, 768), desk(1024, 768), desk(1024, 768), phone()], 1096 - SX, 586 - SY);
  expect(mixed.rows).toBe(2);
  expect(mixed.prints[3]!.screen.w).toBeGreaterThan(95);
  for (const d of mixed.prints.slice(0, 3)) expect(d.screen.w).toBeGreaterThan(270);
});

test("by default each print is turned by its TURN angle in reading order, under 2 degrees, neighbours leaning apart", () => {
  expect(prints.TURN.every((a: number) => a !== 0 && Math.abs(a) < 2)).toBe(true);
  for (let i = 1; i < prints.TURN.length; i++) expect(Math.sign(prints.TURN[i]!)).toBe(-Math.sign(prints.TURN[i - 1]!));
  const shots = [desk(), phone(), desk(1280, 800), phone()];
  const box = { x: 96, y: 288, w: 1728, h: 672 };
  expect(prints.fit(shots, box).prints.map((p) => p.angle)).toEqual([...prints.TURN]);
  expect(prints.fit(shots, box, { turn: true })).toEqual(prints.fit(shots, box));
  // straight: no angle, whether asked with false or with a 0 from a scene that is not type-checked
  expect(prints.fit(shots, box, FLAT).prints.map((p) => p.angle)).toEqual([0, 0, 0, 0]);
  expect(prints.fit(shots, box, { turn: 0 as unknown as boolean })).toEqual(prints.fit(shots, box, FLAT));
});

test("the room kept for a turned print is exact: a height-bound shot's turned frame and shadow reach the box's foot", () => {
  const box = { x: 100, y: 50, w: 800 + SX, h: 600 + SY };
  const p = prints.fit([desk(4000, 3000)], box).prints[0]!;
  expect(p.angle).toBe(prints.TURN[0]);
  const c = covers(p.box, p.angle);
  // inside, touching the top and the foot, so nothing was kept that is not needed
  expect(inside(c, box)).toBe(true);
  expect(c.y).toBeCloseTo(box.y, 9);
  expect(c.y + c.h).toBeCloseTo(box.y + box.h, 9);
  // and smaller than the same shot laid straight, which fills the height with its unturned frame
  expect(p.scale).toBeLessThan(prints.fit([desk(4000, 3000)], box, FLAT).prints[0]!.scale);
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

test("every print and its shadow, turned or straight, lie inside the box and apart, for 1 to 4 shots of either kind", () => {
  let n = 0;
  for (const turn of [true, false]) {
    for (const [name, shots] of Object.entries(SETS)) {
      for (const [where, box] of Object.entries(BOXES)) {
        const f = prints.fit(shots, box, { turn });
        expect({ name, where, count: f.prints.length }).toEqual({ name, where, count: shots.length });
        const seen = f.prints.map((p) => covers(p.box, p.angle));
        for (const [i, p] of f.prints.entries()) {
          const s = shots[i]!;
          expect({ turn, name, where, i, inBox: inside(seen[i]!, box), screenInFrame: inside(p.screen, p.box) })
            .toEqual({ turn, name, where, i, inBox: true, screenInFrame: true });
          expect(p.angle).toBe(turn ? prints.TURN[i]! : 0);
          expect(p.scale).toBeLessThanOrEqual(1);
          expect(p.kind).toBe(s.kind!);
          expect(p.screen.w).toBeCloseTo(s.w * p.scale, 9);
          expect(p.screen.h).toBeCloseTo(s.h * p.scale, 9);
          // apart, with clear air between them: they do not touch
          for (let j = i + 1; j < seen.length; j++) {
            expect({ turn, name, where, i, j, clear: space(seen[i]!, seen[j]!) > 1 }).toEqual({ turn, name, where, i, j, clear: true });
          }
        }
        // the same, read back from the elements lay() places: each print's element at its box, its frame turned
        const laid = prints.lay(shots, box, { turn });
        expect(laid.el.children.length).toBe(shots.length);
        const read = laid.prints.map((p, i) => {
          const at = placedAt(p.el);
          closeBox(at, f.prints[i]!.box);
          const deg = turnOf(p.el.querySelector<HTMLElement>(".kp-print-body")!);
          expect(deg).toBe(f.prints[i]!.angle);
          // the element that rises carries no turn of its own
          expect(p.el.style.transform).not.toContain("rotate");
          return covers(at, deg);
        });
        for (const [i, c] of read.entries()) {
          expect(inside(c, { x: box.x - 0.01, y: box.y - 0.01, w: box.w + 0.02, h: box.h + 0.02 })).toBe(true);
          for (let j = i + 1; j < read.length; j++) expect(space(c, read[j]!)).toBeGreaterThan(1);
        }
        n++;
      }
    }
  }
  expect(n).toBe(2 * Object.keys(SETS).length * Object.keys(BOXES).length);
});

test("fewer than 1 or more than 4 shots, no picture, a bad size or box, an unknown kind and a box too small all throw", () => {
  const box = BOXES.content!;
  expect(() => prints.fit([], box)).toThrow(/1 to 4 shots, got 0/);
  expect(() => prints.fit([desk(), desk(), desk(), desk(), desk()], box)).toThrow(/1 to 4 shots, got 5/);
  expect(() => prints.lay([], box)).toThrow(/1 to 4 shots/);
  // no stand-in frame for a picture that is not there
  expect(() => prints.lay([desk(), { ...phone(), src: "" }], box)).toThrow(/shot 2 has no src/);
  expect(() => prints.fit([{ w: 800, h: 600 } as Shot], box)).toThrow(/shot 1 has no src/);
  expect(() => prints.fit([desk(0, 900)], box)).toThrow(/shot 1 needs its own size in px as numbers above 0/);
  expect(() => prints.fit([desk(), phone(390, Number.NaN)], box)).toThrow(/shot 2 needs its own size/);
  // a size given as text is named as text, not as the number it looks like
  expect(() => prints.fit([{ ...desk(), w: "800" as unknown as number }], box)).toThrow(/got "800" × 900$/);
  // the box: every value a finite number, with a message of its own
  for (const bad of [{ x: Number.NaN }, { y: Number.POSITIVE_INFINITY }, { w: Number.POSITIVE_INFINITY }, { h: Number.NaN }, { w: "900" as unknown as number }]) {
    expect(() => prints.fit([desk()], { ...box, ...bad })).toThrow(/the box needs finite numbers for x, y, w and h/);
  }
  expect(() => prints.fit([desk()], { ...box, w: "900" as unknown as number })).toThrow(/got 96, 288, "900", 672$/);
  expect(() => prints.fit([{ src: "a.png", w: 800, h: 600, kind: "tablet" as "phone" }], box)).toThrow(/shot 1 has kind "tablet"/);
  expect(() => prints.fit([desk()], { x: 0, y: 0, w: 60, h: 60 })).toThrow(/too small to show shot 1 legibly/);
  // with no kind a shot is a desktop
  expect(prints.fit([{ src: "a.png", w: 800, h: 600 }], box).prints[0]!.kind).toBe("desktop");
});

test("a picture shrunk below MIN_SHOWN px on its short side throws; one shown at its own size never does", () => {
  const M = prints.MIN_SHOWN;
  const ch = 2 * BROWSER_FRAME.outline + BROWSER_FRAME.bar;
  // a 16:9 desktop in a wide, low box is bound by the height: its picture keeps (box.h - shadow - frame) px down
  const exact = prints.fit([desk()], { x: 0, y: 0, w: 2000, h: M + ch + SY }, FLAT).prints[0]!;
  expect(exact.screen.h).toBeCloseTo(M, 9);
  expect(() => prints.fit([desk()], { x: 0, y: 0, w: 2000, h: M + ch + SY - 0.5 }, FLAT)).toThrow(/too small to show shot 1 legibly \(at least 48 px/);
  // turned, the same box is too small as well (the turn takes a little of the height)
  expect(() => prints.fit([desk()], { x: 0, y: 0, w: 2000, h: M + ch + SY })).toThrow(/too small to show shot 1 legibly/);
  // the shot named is the one a single row would shrink too far (here the phone, in a narrow cell)
  expect(() => prints.fit([desk(), phone()], { x: 0, y: 0, w: 300, h: 200 }, FLAT)).toThrow(/show shot 2 legibly/);
  // a picture smaller than the floor, at its own size in a large box, is shown as it is
  const tiny = prints.fit([desk(40, 30)], BOXES.content!).prints[0]!;
  expect([tiny.scale, tiny.screen.w, tiny.screen.h]).toEqual([1, 40, 30]);
});

test("a phone at the floor: its slot stays within its body, the glass corner shrinks with a narrow picture", () => {
  const P = prints.PHONE;
  const M = prints.MIN_SHOWN;
  // a phone bound by its width, its picture MIN_SHOWN px across
  const small = prints.lay([phone()], { x: 0, y: 0, w: M + 2 * (P.outline + P.side) + SX, h: 2000 }, FLAT).prints[0]!;
  expect(small.screen.w).toBeCloseTo(M, 9);
  const body = small.el.firstElementChild as HTMLElement;
  const inside = small.box.w - 2 * P.outline;
  const slot = body.querySelector<HTMLElement>(".kp-print-slot")!;
  const sw = Number.parseFloat(slot.style.width);
  expect(sw).toBeLessThanOrEqual(inside / 2 + 0.001);
  expect(Number.parseFloat(slot.style.left)).toBeGreaterThan(0);
  expect(Number.parseFloat(slot.style.left) + sw).toBeLessThan(inside);
  // 8 % of the picture's width, under PHONE.glass, plus the ink edge round it
  const glass = body.querySelector<HTMLElement>(".kp-print-glass")!;
  expect(Number.parseFloat(glass.style.borderRadius)).toBeCloseTo(0.08 * M + P.edge, 2);
  // on a phone print of ordinary size the corner is PHONE.glass, and the slot its full 44 px
  const large = prints.lay([phone()], BOXES.right!).prints[0]!;
  expect(large.screen.w * 0.08).toBeGreaterThan(P.glass);
  expect(large.el.querySelector<HTMLElement>(".kp-print-glass")!.style.borderRadius).toBe(`${P.glass + P.edge}px`);
  expect(large.el.querySelector<HTMLElement>(".kp-print-slot")!.style.width).toBe("44px");
});

test("a desktop print is the kit's browser frame, sized so its screen is the picture", () => {
  const p = prints.lay([desk()], BOXES.right!).prints[0]!;
  expect([...p.el.classList]).toEqual(["kp-print", "kp-print-desktop"]);
  const body = p.el.firstElementChild as HTMLElement;
  expect([...body.classList]).toEqual(["k-browser", "kp-print-body"]);
  // the frame fills the print's element, from its corner
  expect([body.style.left, body.style.top]).toEqual(["0px", "0px"]);
  closeBox(placedAt(body), { x: 0, y: 0, w: p.box.w, h: p.box.h });
  expect(body.style.transform).toBe(`rotate(${prints.TURN[0]}deg)`);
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
  const p = prints.lay([phone()], BOXES.right!, FLAT).prints[0]!;
  expect(p.el.className).toBe("kp-print kp-print-phone");
  const body = p.el.firstElementChild as HTMLElement;
  expect(body.className).toBe("kp-print-phone kp-print-body");
  closeBox(placedAt(body), { x: 0, y: 0, w: p.box.w, h: p.box.h });
  // straight: no transform at all
  expect(body.style.transform).toBe("");
  expect([body.style.borderWidth, body.style.borderStyle, body.style.borderColor]).toEqual([`${P.outline}px`, "solid", "var(--ink)"]);
  expect([body.style.borderRadius, body.style.background]).toEqual([`${P.radius}px`, "var(--paper-shade)"]);
  const glass = body.querySelector<HTMLElement>(".kp-print-glass")!;
  expect([glass.style.left, glass.style.top, glass.style.borderWidth]).toEqual([`${P.side - P.edge}px`, `${P.end - P.edge}px`, `${P.edge}px`]);
  expect(glass.style.borderRadius).toBe(`${P.glass + P.edge}px`);
  // the picture starts just inside the ink edge, which is placed from the inside of the outline: on the stage (the
  // frame unturned) that is where fit() says the screen is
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

test("both kinds cast the paper sheet's hard shadow from the turned frame, and link adds it to the unturned box", () => {
  const sheet = paper.card({ x: 0, y: 0, w: 10, h: 10 }).el.style.boxShadow;
  const laid = prints.lay([desk(), phone()], BOXES.right!);
  for (const p of laid.prints) {
    const body = p.el.querySelector<HTMLElement>(".kp-print-body")!;
    expect(body.style.boxShadow).toBe(sheet);
    expect(body.style.transform).toBe(`rotate(${p.angle}deg)`);
    expect(p.link).toEqual({ x: p.box.x, y: p.box.y, w: p.box.w + SX, h: p.box.h + SY });
  }
});

test("every class a print writes is kp-, beside the browser frame's own k-browser classes", () => {
  const laid = prints.lay([desk(), phone(), desk(1280, 800)], BOXES.content!);
  const classes = new Set([laid.el, ...laid.el.querySelectorAll("*")].flatMap((e) => [...e.classList]));
  expect([...classes].filter((k) => !k.startsWith("kp-") && !k.startsWith("k-browser"))).toEqual([]);
  expect([...classes].filter((k) => k.startsWith("kp-")).sort())
    .toEqual(["kp-print", "kp-print-body", "kp-print-desktop", "kp-print-glass", "kp-print-phone", "kp-print-shot", "kp-print-slot", "kp-prints"]);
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
  // the turn is the frames' resting pose: the same before, during and after the entrance
  const turns = () => laid.prints.map((p) => p.el.querySelector<HTMLElement>(".kp-print-body")!.style.transform);
  const settled = turns();
  expect(settled).toEqual(laid.prints.map((p) => `rotate(${p.angle}deg)`));
  for (const t of [0, at + 0.1, at + RISE.each + 0.2]) {
    tl.totalTime(t, true);
    expect(turns()).toEqual(settled);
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
