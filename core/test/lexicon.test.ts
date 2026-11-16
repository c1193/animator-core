import { test, expect } from "bun:test";
import { applyLexicon, applyLexiconSpans } from "../src/tts/lexicon.ts";

test("applyLexicon replaces longest keys first", () => {
  expect(applyLexicon("ใช้ DocuSign กับ Docu", { Docu: "ด็อก", DocuSign: "ด็อกคิวไซน์" })).toBe("ใช้ ด็อกคิวไซน์ กับ ด็อก");
});

test("applyLexicon is single-pass (replacements are not re-replaced) and treats keys literally", () => {
  expect(applyLexicon("C++ และ AI", { "C++": "ซีพลัสพลัส", AI: "เอไอ", "เอไอ": "X" })).toBe("ซีพลัสพลัส และ เอไอ");
});

test("applyLexicon with an empty lexicon returns the text unchanged", () => {
  expect(applyLexicon("ต่ออายุ 30 วันก่อน (DocuSign)", {})).toBe("ต่ออายุ 30 วันก่อน (DocuSign)");
});

// ---- replacement spans (char times survive a lexicon hit) ----------------------------------------

test("applyLexiconSpans gives byte-identical text to applyLexicon (TTS cache keys depend on it)", () => {
  const cases: [string, Record<string, string>][] = [
    ["ใช้ DocuSign กับ Docu", { Docu: "ด็อก", DocuSign: "ด็อกคิวไซน์" }],
    ["C++ และ AI", { "C++": "ซีพลัสพลัส", AI: "เอไอ", "เอไอ": "X" }],
    ["ต่ออายุ 30 วันก่อน (DocuSign)", {}],
    ["AcmeAcme Acme", { Acme: "แอคมี" }],
    ["v2 และ Acme", { v2: 2 as unknown as string, Acme: "" }], // YAML can give a number; an empty value deletes
    ["ไม่มีคำไหนตรง", { Acme: "แอคมี" }],
  ];
  for (const [text, lex] of cases) expect({ text, got: applyLexiconSpans(text, lex).text }).toEqual({ text, got: applyLexicon(text, lex) });
});

test("applyLexiconSpans reports each replacement: display [ds, de) -> text [ts, te), in order, longest key first", () => {
  const text = "ใช้ DocuSign กับ Docu";
  const r = applyLexiconSpans(text, { Docu: "ด็อก", DocuSign: "ด็อกคิวไซน์" });
  expect(r.text).toBe("ใช้ ด็อกคิวไซน์ กับ ด็อก");
  // "ใช้ " is 4 units; DocuSign 8 -> ด็อกคิวไซน์ 11 (+3); " กับ " 5; Docu 4 -> ด็อก 4
  expect(r.spans).toEqual([
    { ds: 4, de: 12, ts: 4, te: 15 },
    { ds: 17, de: 21, ts: 20, te: 24 },
  ]);
  for (const sp of r.spans) expect(r.text.slice(sp.ts, sp.te)).toBe(sp.ts === 4 ? "ด็อกคิวไซน์" : "ด็อก");
});

test("applyLexiconSpans: no hit, no spans; adjacent hits are separate spans; an empty value is a zero-length text span", () => {
  expect(applyLexiconSpans("ไม่มีคำไหนตรง", { Acme: "แอคมี" })).toEqual({ text: "ไม่มีคำไหนตรง", spans: [] });
  expect(applyLexiconSpans("AcmeAcme", { Acme: "แอคมี" }).spans).toEqual([{ ds: 0, de: 4, ts: 0, te: 5 }, { ds: 4, de: 8, ts: 5, te: 10 }]);
  expect(applyLexiconSpans("ก Acme ข", { Acme: "" })).toEqual({ text: "ก  ข", spans: [{ ds: 2, de: 6, ts: 2, te: 2 }] });
});
