import { test, expect, beforeEach } from "bun:test";
import {
  GLYPH_EM, RISE, SHADOW, TEXT, fader, hard, hiddenUntil, hideRows, lineBox, preroll, riser, rises, rowsIn, svgEl,
  textLine, tl0,
} from "../../src/kit/index.ts";
import { MOTION } from "../../src/deck/runtime/motion.ts";
import { expectDeterministic, host, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

// ---- type: glyph boxes and line boxes ------------------------------------------------------------------------------

test("the glyph boxes are the bundled faces' full heights", () => {
  expect(GLYPH_EM).toEqual({ kanit: 1.495, plex: 1.65, anuphan: 1.3 });
});

test("lineBox rounds the glyph box up to a whole px", () => {
  expect([28, 30, 36, 40].map((px) => lineBox(px))).toEqual([42, 45, 54, 60]);
  expect(lineBox(28, "kanit")).toBe(42);
  expect(lineBox(28, "plex")).toBe(47); // 46.2
  expect(lineBox(28, "anuphan")).toBe(37); // 36.4
  // a product that is a whole px already stays on it (40 × 1.65 = 66, 30 × 1.3 = 39)
  expect(lineBox(40, "plex")).toBe(66);
  expect(lineBox(30, "anuphan")).toBe(39);
});

test("lineBox holds the glyph box and is never a px more than it needs, for every face from 28 to 112 px", () => {
  const bad: string[] = [];
  for (const face of Object.keys(GLYPH_EM) as (keyof typeof GLYPH_EM)[]) {
    for (let px = 28; px <= 112; px++) {
      const lb = lineBox(px, face);
      const glyph = px * GLYPH_EM[face];
      if (!Number.isInteger(lb) || lb < glyph || lb >= glyph + 1) bad.push(`${face} ${px}px: ${lb} for ${glyph}`);
    }
  }
  expect(bad).toEqual([]);
});

test("every TEXT preset is a font shorthand whose line height is the lineBox of its size, in token colours", () => {
  for (const [name, css] of Object.entries(TEXT)) {
    const m = /^font:(\d00) (\d+)px\/(\d+)px var\(--font-(body|display)\);color:(.+)$/.exec(css);
    expect({ name, ok: m !== null }).toEqual({ name, ok: true });
    expect({ name, lh: Number(m![3]) }).toEqual({ name, lh: lineBox(Number(m![2])) });
    expect(m![5]).toMatch(/^var\(--/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  }
  expect(TEXT.body).toBe("font:600 28px/42px var(--font-body);color:var(--ink)");
  expect(TEXT.name).toBe("font:700 30px/45px var(--font-display);color:var(--ink)");
  expect(TEXT.big).toBe("font:700 40px/60px var(--font-display);color:var(--ink)");
  // soft is body in the soft ink: the deck's, or the kit's where no deck token is set (video)
  expect(TEXT.soft).toBe("font:600 28px/42px var(--font-body);color:var(--deck-ink-soft, var(--ink-soft))");
  expect(TEXT.strong).toBe("font:700 28px/42px var(--font-display);color:var(--ink)");
});

test("textLine sets one nowrap line through ctx.text.th, with the css given", () => {
  const ctx = textCtx(["Two pumps run hot", "ปั๊มร้อน"]);
  const l = textLine(ctx, "Two pumps run hot", TEXT.body);
  root.append(l);
  expect(l.tagName).toBe("DIV");
  expect(l.style.whiteSpace).toBe("nowrap");
  expect(l.style.lineHeight).toBe("42px");
  expect(l.textContent).toBe("Two pumps run hot");
  expect([...l.querySelectorAll("span.tw")].map((s) => s.textContent)).toEqual(["Two", "pumps", "run", "hot"]);
  expect(ctx.calls).toEqual(["Two pumps run hot"]);
  expect(() => textLine(ctx, "not listed", TEXT.body)).toThrow(/not pre-segmented/);
});

// ---- show: the one entrance ----------------------------------------------------------------------------------------

test("the entrance numbers, and the deck's MOTION read from them", () => {
  expect(RISE).toEqual({ px: 24, dur: 0.45, each: 0.08 });
  expect(MOTION).toEqual({ enter: 0.45, rise: 24, stagger: 0.08, swapOut: 0.25 });
});

test("SHADOW is ink at 15 % and hard() is a hard box-shadow in it", () => {
  expect(SHADOW).toBe("color-mix(in srgb, var(--ink) 15%, transparent)");
  expect(hard(6, 7)).toBe(`6px 7px 0 0 ${SHADOW}`);
  expect(hard(0, 6.25)).toBe(`0px 6.25px 0 0 ${SHADOW}`);
});

test("fader writes attributes on SVG and style on HTML, and hides at 0", () => {
  const g = svgEl("g");
  const f = fader(g, 0);
  expect(g.getAttribute("opacity")).toBe("0");
  expect(g.getAttribute("visibility")).toBe("hidden");
  f.v = 0.5;
  expect(g.getAttribute("opacity")).toBe("0.5");
  expect(g.getAttribute("visibility")).toBe("inherit");
  expect(g.style.opacity).toBe("");

  const div = document.createElement("div");
  const h = fader(div); // starts shown
  expect(div.style.opacity).toBe("1");
  expect(div.style.visibility).toBe("inherit");
  expect(div.getAttribute("opacity")).toBeNull();
  h.v = 0;
  expect(div.style.visibility).toBe("hidden");
  h.v = 1.4; // clamped
  expect(div.style.opacity).toBe("1");
});

test("a shown fader never overrides a hidden ancestor (inherit, not visible)", () => {
  const outer = svgEl("g");
  const inner = svgEl("g");
  outer.append(inner);
  fader(outer, 0);
  fader(inner, 1);
  expect(inner.getAttribute("visibility")).not.toBe("visible");
});

test("rises: hidden and RISE.px low at mount, settled when the entrance ends", () => {
  const el = document.createElement("div");
  root.append(el);
  const r = rises(el);
  expect(r.el).toBe(el);
  expect(el.style.visibility).toBe("hidden");
  expect(el.style.opacity).toBe("0");
  expect(el.style.transform).toContain("24px");
  const tl = tl0();
  r.show(tl, 0.2);
  preroll(tl);
  expect(tl.duration()).toBeCloseTo(0.2 + 0.45, 6);
  tl.totalTime(0.2, true);
  expect(el.style.visibility).toBe("hidden");
  tl.totalTime(0.4, true);
  expect(Number(el.style.opacity)).toBeGreaterThan(0);
  expect(Number(el.style.opacity)).toBeLessThan(1);
  tl.totalTime(0.65, true);
  expect(el.style.opacity).toBe("1");
  expect(el.style.visibility).toBe("inherit");
  expect(el.style.transform).not.toContain("24px");

  const low = document.createElement("div");
  rises(low, { px: 10 });
  expect(low.style.transform).toContain("10px");
});

test("riser: SVG parts in one group, hidden and RISE.px low at mount, settled when the entrance ends", () => {
  const a = svgEl("rect");
  const b = svgEl("circle");
  const r = riser("kp-test", a, b);
  expect(r.el.getAttribute("class")).toBe("kp-test");
  expect([...r.el.children]).toEqual([a, b]);
  expect(r.el.getAttribute("visibility")).toBe("hidden");
  expect(r.el.getAttribute("opacity")).toBe("0");
  expect(r.el.getAttribute("transform")).toBe("translate(0 24)");
  const tl = tl0();
  r.show(tl, 0.3);
  preroll(tl);
  expect(tl.duration()).toBeCloseTo(0.3 + 0.45, 6);
  tl.totalTime(0.3, true);
  expect(r.el.getAttribute("visibility")).toBe("hidden");
  tl.totalTime(0.75, true);
  expect(r.el.getAttribute("opacity")).toBe("1");
  expect(r.el.getAttribute("visibility")).toBe("inherit");
  expect(r.el.getAttribute("transform")).toBeNull();
});

test("rises is deterministic", () => {
  expectDeterministic(() => {
    const el = document.createElement("div");
    root.append(el);
    const r = rises(el);
    const tl = tl0();
    r.show(tl, 0.1);
    preroll(tl);
    return { el, tl };
  }, [0, 0.1, 0.2, 0.33, 0.55, 0.6]);
});

test("riser is deterministic", () => {
  expectDeterministic(() => {
    const r = riser("kp-test", svgEl("rect", { width: 40, height: 20 }));
    const tl = tl0();
    r.show(tl, 0.1);
    preroll(tl);
    return { el: r.el, tl };
  }, [0, 0.1, 0.2, 0.33, 0.55, 0.6]);
});

test("rowsIn starts each row `each` s after the one before and returns when the last one starts", () => {
  const rows = [0, 1, 2].map(() => document.createElement("div"));
  root.append(...rows);
  hideRows(rows);
  for (const r of rows) {
    expect(r.style.visibility).toBe("hidden");
    expect(r.style.transform).toContain("24px");
  }
  const tl = tl0();
  expect(rowsIn(tl, rows, 0.5)).toBeCloseTo(0.5 + 2 * 0.08, 9); // default each = RISE.each
  preroll(tl);
  expect(tl.duration()).toBeCloseTo(0.5 + 2 * 0.08 + 0.45, 6);
  tl.totalTime(0.58, true); // row 1 starts now, row 2 not yet
  expect(Number(rows[0]!.style.opacity)).toBeGreaterThan(0);
  expect(rows[1]!.style.visibility).toBe("hidden");
  expect(rows[2]!.style.visibility).toBe("hidden");
  tl.totalTime(0.5 + 0.45, true);
  expect(rows[0]!.style.opacity).toBe("1");
  expect(Number(rows[2]!.style.opacity)).toBeLessThan(1);

  const two = [document.createElement("div"), document.createElement("div")];
  hideRows(two, 8);
  expect(two[0]!.style.transform).toContain("8px");
  expect(rowsIn(tl0(), two, 1, 0.2)).toBeCloseTo(1.2, 9);
  expect(rowsIn(tl0(), [], 1)).toBe(1);
});

test("hiddenUntil: not drawn up to `at` itself, drawn after it", () => {
  const g = svgEl("g");
  const tl = tl0();
  tl.to({}, { duration: 1 }, 0);
  hiddenUntil(g, tl, 0.4);
  preroll(tl);
  expect(g.getAttribute("visibility")).toBe("hidden");
  tl.totalTime(0.4, true);
  expect(g.getAttribute("visibility")).toBe("hidden");
  tl.totalTime(0.43, true);
  expect(g.getAttribute("visibility")).toBe("inherit");
  tl.totalTime(1, true);
  expect(g.getAttribute("visibility")).toBe("inherit");
  tl.totalTime(0.2, true);
  expect(g.getAttribute("visibility")).toBe("hidden");

  // at = 0: still hidden at the step's start (the hold before it), drawn right after
  const h = svgEl("g");
  const t0 = tl0();
  hiddenUntil(h, t0, 0);
  preroll(t0);
  t0.totalTime(0, true);
  expect(h.getAttribute("visibility")).toBe("hidden");
  t0.totalTime(0.02, true);
  expect(h.getAttribute("visibility")).toBe("inherit");
});
