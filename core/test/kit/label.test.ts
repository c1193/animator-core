import { test, expect, beforeEach } from "bun:test";
import { label, type LabelVariant } from "../../src/kit/index.ts";
import { expectDeterministic, host, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

const TH = ["ใบอนุญาต", "ต่ออายุ 30 วัน", "หนึ่งแถว = หนึ่งใบ", "1", "ข้อมูลตัวอย่าง"];

test("label: Thai text goes through ctx.text.th (nowrap word spans), every variant", () => {
  const ctx = textCtx(TH);
  const variants: LabelVariant[] = ["pill", "banner", "sticky", "badge", "chip", "stamp"];
  for (const v of variants) {
    const l = label(ctx, "ต่ออายุ 30 วัน", { x: 100, y: 100, variant: v });
    root.append(l.el);
    expect(l.text.textContent).toBe("ต่ออายุ 30 วัน");
    expect([...l.text.querySelectorAll("span.tw")].map((s) => s.textContent)).toEqual(["ต่ออายุ", "30", "วัน"]);
  }
  expect(ctx.calls.length).toBe(variants.length);
});

test("label: a string missing from the segment map throws (never renders unsegmented Thai)", () => {
  const ctx = textCtx(TH);
  expect(() => label(ctx, "ไม่มีในแผนที่", { x: 0, y: 0 })).toThrow(/not pre-segmented/);
  expect(() => label(ctx, "ใบอนุญาต ", { x: 0, y: 0, variant: "badge" })).toThrow(/not pre-segmented/);
});

test("label: timeline length = entrance (+ exit), padded on request", () => {
  const ctx = textCtx(TH);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0, enter: { at: 0.5 } }).tl.duration()).toBeCloseTo(1.02, 6);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0, enter: { at: 0.5, kind: "slide" } }).tl.duration()).toBeCloseTo(0.95, 6);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0, enter: { at: 1, kind: "wipe" } }).tl.duration()).toBeCloseTo(1.55, 6);
  expect(label(ctx, "1", { x: 0, y: 0, variant: "stamp", enter: { at: 1 } }).tl.duration()).toBeCloseTo(1.42, 6);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0, enter: { at: 0.5 }, exit: { at: 2 } }).tl.duration()).toBeCloseTo(2.3, 6);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0, duration: 4 }).tl.duration()).toBeCloseTo(4, 6);
  expect(label(ctx, "ใบอนุญาต", { x: 0, y: 0 }).tl.paused()).toBe(true);
});

test("label: deterministic under any seek order (pop, wipe, thunk, exit)", () => {
  const ctx = textCtx(TH);
  const make = (kind: "pop" | "wipe" | "thunk") => () => {
    const l = label(ctx, "หนึ่งแถว = หนึ่งใบ", { x: 300, y: 200, variant: kind === "thunk" ? "stamp" : "pill", tail: "down", enter: { at: 0.3, kind }, exit: { at: 1.6 } });
    root.append(l.el);
    return l;
  };
  for (const k of ["pop", "wipe", "thunk"] as const) expectDeterministic(make(k), [0, 0.35, 0.5, 0.7, 1.0, 1.7, 1.9]);
});

test("label: no blur, no backdrop-filter, shadows are zero-blur offsets", () => {
  const ctx = textCtx(TH);
  for (const v of ["pill", "sticky", "badge"] as const) {
    const css = label(ctx, "ใบอนุญาต", { x: 0, y: 0, variant: v }).el.outerHTML;
    expect(css).not.toMatch(/blur|backdrop-filter|filter:/i);
    const shadow = css.match(/box-shadow:\s*([^;"]+)/)?.[1] ?? "";
    // "x y blur spread colour": blur must be 0
    expect(Number.parseFloat(shadow.split(/\s+/)[2]!)).toBe(0);
  }
});
