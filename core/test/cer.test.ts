import { test, expect } from "bun:test";
import { cer } from "../src/eval/cer.ts";

const graphemes = (s: string): number => [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(s)].length;

test("identical strings → 0", () => {
  expect(cer("ระบบแจ้งเตือน", "ระบบแจ้งเตือน")).toBe(0);
});

test("one missing grapheme → 1 / ref grapheme count", () => {
  const n = graphemes("ระบบแจ้งเตือน");
  expect(cer("ระบบแจ้งเตือน", "ระบบแจ้งเตือ")).toBeCloseTo(1 / n, 10);
});

test("whitespace and punctuation are ignored on both sides", () => {
  expect(cer("ต่ออายุ 30 วันก่อน (DocuSign).", "ต่ออายุ30วันก่อน DocuSign")).toBe(0);
  expect(cer("ใบอนุญาต, หมดอายุ!", "ใบอนุญาต หมดอายุ")).toBe(0);
});

test("a Thai cluster counts as one grapheme (substituting a tone mark costs 1, not 2)", () => {
  // จ้ → จ่ is one grapheme substitution
  const n = graphemes("แจ้ง");
  expect(cer("แจ้ง", "แจ่ง")).toBeCloseTo(1 / n, 10);
});

test("insertions count and CER can exceed 1", () => {
  expect(cer("ก", "กขค")).toBe(2);
});

test("empty ref: 0 if hyp empty too, else throws", () => {
  expect(cer(" ", "")).toBe(0);
  expect(() => cer("", "ก")).toThrow();
});
