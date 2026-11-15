import { test, expect, spyOn } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { segmentTexts } from "../src/thai/segment.ts";

const CORE_DICT = resolve(import.meta.dir, "../thai/dict.txt");
const SLOW = 120_000;

test("segments Thai with the core dict", async () => {
  expect(await segmentTexts(["ดูแดชบอร์ด"], [CORE_DICT])).toEqual([["ดู", "แดชบอร์ด"]]);
}, SLOW);

test("empty input resolves to [] without spawning; non-empty input does spawn", async () => {
  const spy = spyOn(Bun, "spawn");
  try {
    expect(await segmentTexts([], [CORE_DICT])).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(0);
    await segmentTexts(["ดู"], [CORE_DICT]);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
}, SLOW);

test("mixed Thai/digits/English/punctuation rejoin exactly, from any cwd", async () => {
  const mixed = ["ระบบนำเสนอข้อมูลแบบเรียลไทม์ที่น่าเชื่อถือและติดตั้งง่าย", "ต่ออายุ 30 วันก่อน (DocuSign)"];
  const cwd = process.cwd();
  process.chdir(mkdtempSync(join(tmpdir(), "thai-seg-")));
  try {
    const out = await segmentTexts(mixed, [CORE_DICT]);
    expect(out.map((s) => s.join(""))).toEqual(mixed);
    expect(out[0]).toContain("เรียลไทม์");
    expect(out[1]).toContain("30");
    expect(out[1].some((s) => s.includes("DocuSign"))).toBe(true);
  } finally {
    process.chdir(cwd);
  }
}, SLOW);

test("non-zero exit throws with the CLI's stderr", async () => {
  await expect(segmentTexts(["ดู"], ["/nonexistent/animtool-dict.txt"])).rejects.toThrow(/animtool-dict\.txt/);
}, SLOW);
