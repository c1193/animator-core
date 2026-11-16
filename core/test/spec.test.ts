import { test, expect } from "bun:test";
import { parseNarration } from "../src/spec/cues.ts";
import { loadVideoSpec } from "../src/spec/load.ts";

const F = new URL("./fixtures/spec/", import.meta.url).pathname;

test("parseNarration strips markers, trims, skips blank and marker-only lines", () => {
  const s = parseNarration("b01", "ใบอนุญาตหมดอายุ {{cue:expire}}\n   \n{{cue:orphan}}\n  แล้วโรงงานก็หยุด{{cue:stop}}  ");
  expect(s.map((x) => x.id)).toEqual(["b01#0", "b01#1"]);
  expect(s[0]).toEqual({ id: "b01#0", display: "ใบอนุญาตหมดอายุ", cues: [{ name: "expire", charOffset: "ใบอนุญาตหมดอายุ".length }], tags: [] });
  expect(s[1].cues).toEqual([{ name: "stop", charOffset: "แล้วโรงงานก็หยุด".length }]);
});

test("cue in the middle keeps its offset", () => {
  const [s] = parseNarration("b", "ระบบ{{cue:a}}แจ้งเตือน");
  expect(s.display).toBe("ระบบแจ้งเตือน");
  expect(s.cues).toEqual([{ name: "a", charOffset: 4 }]);
});

test("internal whitespace collapses and cue offsets follow the collapsed text", () => {
  const [s] = parseNarration("b", "ต่ออายุ   30  {{cue:n}}วัน");
  expect(s.display).toBe("ต่ออายุ 30 วัน");
  expect(s.cues[0].charOffset).toBe("ต่ออายุ 30 ".length);
});

test("I4: a cue marker the parser cannot read throws (never reaches TTS or captions), naming beat and line", () => {
  for (const line of ["สวัสดี{{cue:เริ่ม}}ครับ", "เริ่ม{{ cue:start }}เลย", "ต่อ{{cue:My Cue}}ไป", "ค้าง{{cue:open"]) {
    expect(() => parseNarration("b07", `บรรทัดแรก{{cue:ok}}\n${line}`)).toThrow(/b07/);
    expect(() => parseNarration("b07", line)).toThrow(line);
    expect(() => parseNarration("b07", line)).toThrow(/cue names must be ASCII letters, digits, _ or -/);
  }
});

test("I4: valid markers still parse (case-insensitive ASCII names with digits, _ and -)", () => {
  const [s] = parseNarration("b", "เริ่ม{{cue:Start_1}}ระบบ{{CUE:a-b}}ทำงาน");
  expect(s.display).toBe("เริ่มระบบทำงาน");
  expect(s.cues.map((c) => c.name)).toEqual(["Start_1", "a-b"]);
});

test("loadVideoSpec rejects duplicate cue names within a sequence", async () => {
  await expect(loadVideoSpec(F + "dup-cue.yaml")).rejects.toThrow(/duplicate cue "x" in sequence s01/);
});

test("loadVideoSpec rejects a beat without source", async () => {
  await expect(loadVideoSpec(F + "no-source.yaml")).rejects.toThrow(/beat b01 .*source/);
});

test("loadVideoSpec loads a valid spec with lexicon and dict paths", async () => {
  const l = await loadVideoSpec(F + "ok/video.yaml");
  expect(l.sentences.length).toBe(3);
  expect(l.sentences[2]).toMatchObject({ sequenceId: "s01", beatId: "b02" });
  expect(l.lexicon).toEqual({ DocuSign: "ด็อกคิวไซน์" });
  expect(l.dictPaths[0]).toMatch(/core\/thai\/dict\.txt$/);
  expect(l.dictPaths.at(-1)).toMatch(/fixtures\/spec\/ok\/dict\.txt$/);
  expect(l.spec.sequences[0].world).toMatch(/^\/.*ok\/sequences\/s01\.ts$/);
});

test("loadVideoSpec rejects a negative per-sequence tail", async () => {
  await expect(loadVideoSpec(F + "bad-tail.yaml")).rejects.toThrow(/sequence s01 tail/);
});
