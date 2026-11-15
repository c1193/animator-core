import { test, expect } from "bun:test";
import { applyLexicon } from "../src/tts/lexicon.ts";

test("applyLexicon replaces longest keys first", () => {
  expect(applyLexicon("ใช้ DocuSign กับ Docu", { Docu: "ด็อก", DocuSign: "ด็อกคิวไซน์" })).toBe("ใช้ ด็อกคิวไซน์ กับ ด็อก");
});

test("applyLexicon is single-pass (replacements are not re-replaced) and treats keys literally", () => {
  expect(applyLexicon("C++ และ AI", { "C++": "ซีพลัสพลัส", AI: "เอไอ", "เอไอ": "X" })).toBe("ซีพลัสพลัส และ เอไอ");
});

test("applyLexicon with an empty lexicon returns the text unchanged", () => {
  expect(applyLexicon("ต่ออายุ 30 วันก่อน (DocuSign)", {})).toBe("ต่ออายุ 30 วันก่อน (DocuSign)");
});
