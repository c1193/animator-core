import { test, expect, beforeEach } from "bun:test";
import { counter, morph, odometerDigit, ring, shapes, svgLayer } from "../../src/kit/index.ts";
import { expectDeterministic, host, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });
const layer = () => svgLayer(root, { w: 1920, h: 1080 });

// ---- ring ---------------------------------------------------------------------

const makeRing = () => {
  const r = ring({
    x: 200, y: 200, r: 50, max: 30, value: 30,
    enter: { at: 0.2 },
    steps: [{ at: 1.3, value: 12, dur: 1.7 }, { at: 3.2, value: 3, dur: 0.6, ease: "power2.out" }],
  });
  layer().append(r.el);
  return r;
};

test("ring: duration = last value change; number ticks and colour shifts ok → warn → bad", () => {
  const r = makeRing();
  expect(r.tl.duration()).toBeCloseTo(3.8, 6);
  const num = () => r.el.querySelector("text")!.textContent;
  const arc = () => r.el.querySelector("circle[pathLength]") as SVGElement;
  r.tl.totalTime(0.1, true);
  expect(arc().style.opacity).toBe("0"); // sweep-in has not started
  r.tl.totalTime(1.2, true); // sweep-in done (0.2 + 0.15 + 0.8), countdown not started
  expect(num()).toBe("30");
  expect(arc().style.stroke).toBe("var(--ok)");
  expect(arc().style.strokeDasharray).toBe("1 1");
  r.tl.totalTime(3.0, true);
  expect(num()).toBe("12");
  expect(arc().style.stroke).toBe("var(--warn)");
  r.tl.totalTime(3.8, true);
  expect(num()).toBe("3");
  expect(arc().style.stroke).toBe("var(--bad)");
  expect(arc().style.strokeDasharray).toBe("0.1 1");
  // between bands the colour is a token mix, never a literal
  expect(r.colorAt(16.5)).toMatch(/^color-mix\(in oklab, var\(--ok\), var\(--warn\) [\d.]+%\)$/);
});

test("ring: ticks hold each integer then snap (clock-like), with a number bump", () => {
  const r = ring({ x: 0, y: 0, max: 10, value: 10, steps: [{ at: 0, value: 0, dur: 10 }] });
  // value 7.9 (fraction .9 past 7) is mid-snap from 8 to 7: shown between, number bumped
  r.tl.totalTime(2.1, true);
  const g = r.el.querySelector(".k-ring-num")!;
  expect(g.getAttribute("transform")).toMatch(/^scale\(1\.\d+ 1\.\d+\)$/);
  r.tl.totalTime(2.5, true); // 7.5: holding at 7
  expect(r.el.querySelector("text")!.textContent).toBe("7");
  expect(g.getAttribute("transform")).toBeNull();
});

test("ring: deterministic", () => {
  expectDeterministic(makeRing, [0, 0.3, 0.9, 1.5, 2.33, 3.0, 3.4, 3.8]);
});

// ---- counter ------------------------------------------------------------------

test("odometerDigit: lower digits spin, higher digits roll over exactly at the carry", () => {
  expect(odometerDigit(1199.5, 0)).toBeCloseTo(9.5);
  expect(odometerDigit(1199.5, 1)).toBeCloseTo(9.5);
  expect(odometerDigit(1199.5, 2)).toBeCloseTo(1.5);
  expect(odometerDigit(1199.5, 3)).toBeCloseTo(1);
  expect(odometerDigit(1200, 2)).toBe(2);
  expect(odometerDigit(1150, 2)).toBe(1);
});

test("counter: rolls to the exact value, suffix/caption through ctx.text.th, duration = roll + suffix pop", () => {
  const ctx = textCtx(["+", "ใบอนุญาตทั้งหมด"]);
  const make = () => {
    const c = counter(ctx, { x: 500, y: 300, from: 0, to: 1200, at: 0.5, dur: 1.5, suffix: "+", caption: "ใบอนุญาตทั้งหมด" });
    root.append(c.el);
    return c;
  };
  const c = make();
  expect(c.tl.duration()).toBeCloseTo(0.5 + 1.5 - 0.05 + 0.35, 6);
  expect(ctx.calls).toEqual(["+", "ใบอนุญาตทั้งหมด"]);
  c.tl.totalTime(c.tl.duration(), true);
  const strips = [...c.el.querySelectorAll<HTMLElement>(".k-strip")].map((s) => s.style.transform);
  const cell = 96 * 1.2;
  const px = (v: number) => String(Math.round(v * 1000) / 1000);
  expect(strips).toEqual([1, 2, 0, 0].map((d) => (d === 0 ? "translateY(0px)" : `translateY(${px(-d * cell)}px)`)));
  c.tl.totalTime(0.5, true);
  // value 0: only the units column shows, and no stray separator
  const ops = [...c.el.querySelectorAll<HTMLElement>(".k-digit")].map((d) => d.style.opacity);
  expect(ops).toEqual(["0", "0", "0", "1"]);
  expect((c.el.querySelector(".k-sep") as HTMLElement).style.opacity).toBe("0");
  expectDeterministic(make, [0, 0.4, 0.8, 1.21, 1.9, 2.3]);
  expect(() => counter(textCtx([]), { x: 0, y: 0, from: 0, to: 5, at: 0, suffix: "ใบ" })).toThrow(/not pre-segmented/);
});

// ---- morph ----------------------------------------------------------------------

const makeMorph = () => {
  const m = morph(shapes.sheet(0, 0, 80, 100), {
    enter: { at: 0.1 },
    steps: [
      { at: 0.5, d: shapes.rect(-40, 40, 160, 24, 12), dur: 0.5 },
      { at: 1.2, d: shapes.circle(200, 50, 30), dur: 0.6, fill: "--auto" },
    ],
    exit: { at: 2 },
  });
  layer().append(m.el);
  return m;
};

test("morph: duration = last step/exit; the path really changes shape; fill cross-fades through token mixes", () => {
  const m = makeMorph();
  expect(m.tl.duration()).toBeCloseTo(2.3, 6);
  m.tl.totalTime(0.4, true);
  const d0 = m.path.getAttribute("d");
  m.tl.totalTime(1.0, true);
  const d1 = m.path.getAttribute("d");
  m.tl.totalTime(1.8, true);
  const d2 = m.path.getAttribute("d");
  expect(new Set([d0, d1, d2]).size).toBe(3);
  expect(m.path.style.fill).toBe("var(--auto)");
  m.tl.totalTime(1.5, true);
  expect(m.path.style.fill).toMatch(/^color-mix\(in oklab, var\(--paper\), var\(--auto\)/);
  // between steps the shape rests in the END form of the previous step (no re-serialisation)
  m.tl.totalTime(1.1, true);
  const rest = m.path.getAttribute("d");
  m.tl.totalTime(2.3, true);
  m.tl.totalTime(1.1, true);
  expect(m.path.getAttribute("d")).toBe(rest);
});

test("morph: deterministic (pre-rolled, so a first seek anywhere matches a played-through state)", () => {
  expectDeterministic(makeMorph, [0, 0.2, 0.5, 0.75, 1.0, 1.4, 1.8, 2.1, 2.3]);
});
