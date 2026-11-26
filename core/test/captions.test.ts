import { test, expect } from "bun:test";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES, type CaptionCue } from "../src/captions/chunk.ts";
import { toSrt } from "../src/captions/srt.ts";

const seg = new Intl.Segmenter("th", { granularity: "grapheme" });
const graphemes = (s: string) => [...seg.segment(s)].length;

function item(segments: string[], start = 0, end = 3) {
  return { start, end, display: segments.join(""), segments };
}

// Walk `display` with a cursor: each cue text must appear at the cursor once
// whitespace is skipped, and everything skipped (including the tail) is whitespace.
function expectRecovers(display: string, cues: CaptionCue[]) {
  let i = 0;
  for (const c of cues) {
    const at = display.indexOf(c.text, i);
    expect(at).toBeGreaterThanOrEqual(i);
    expect(display.slice(i, at).trim()).toBe("");
    i = at + c.text.length;
  }
  expect(display.slice(i).trim()).toBe("");
}

test("three 10-grapheme segments with max 25 → 2 cues split 2/3 and 1/3 by graphemes", () => {
  const segs = ["พนักงานบริษัท", "เจ้าหน้าที่ดูแล", "ผู้ใช้งานทุกคน"];
  // Precondition: grapheme count differs from .length, so a code-unit counter cannot pass.
  for (const s of segs) {
    expect(graphemes(s)).toBe(10);
    expect(s.length).toBeGreaterThan(12);
  }
  const cues = chunkCaptions([item(segs, 0, 3)], { maxGraphemes: 25 });
  expect(cues.map((c) => c.text)).toEqual([segs[0] + segs[1], segs[2]]);
  expect(cues.map((c) => c.segments)).toEqual([[segs[0], segs[1]], [segs[2]]]);
  expect(cues[0].start).toBe(0);
  expect(cues[0].end).toBeCloseTo(2);
  expect(cues[1].start).toBe(cues[0].end);
  expect(cues[1].end).toBe(3);
});

test("a 13-grapheme segment with max 8 becomes its own cue, text intact", () => {
  const long = "ใบอนุญาตหมดอายุ";
  expect(graphemes(long)).toBe(13);
  const cues = chunkCaptions([item([long], 1, 2.5)], { maxGraphemes: 8 });
  expect(cues).toEqual([{ start: 1, end: 2.5, text: long, segments: [long] }]);

  const mixed = chunkCaptions([item(["ต่อ", long, "วัน"], 0, 3)], { maxGraphemes: 8 });
  expect(mixed.map((c) => c.text)).toEqual(["ต่อ", long, "วัน"]);
});

test("Review Focus: ต่ออายุ 30 วัน never gives a cue with edge whitespace and never splits 30", () => {
  const segs = ["ต่ออายุ", " ", "30", " ", "วัน"];
  for (let max = 1; max <= 12; max++) {
    const cues = chunkCaptions([item(segs)], { maxGraphemes: max });
    expect(cues.length).toBeGreaterThan(0);
    for (const c of cues) {
      expect(c.text.length).toBeGreaterThan(0);
      expect(c.text).toBe(c.text.trim());
      expect(c.text).toBe(c.segments.join(""));
      for (const s of c.segments) expect(segs).toContain(s);
    }
    expect(cues.filter((c) => c.segments.includes("30")).length).toBe(1);
    expectRecovers(segs.join(""), cues);
  }
});

test("pinned break positions for ต่ออายุ 30 วัน", () => {
  const segs = ["ต่ออายุ", " ", "30", " ", "วัน"];
  const at8 = chunkCaptions([item(segs, 0, 3)], { maxGraphemes: 8 });
  expect(at8.map((c) => c.text)).toEqual(["ต่ออายุ 30", "วัน"]);
  // Internal whitespace carries time, dropped edge whitespace does not: 8:2 graphemes over 3 s.
  expect(at8[0].end).toBeCloseTo(2.4);
  expect(at8[1].start).toBe(at8[0].end);
  expect(chunkCaptions([item(segs)], { maxGraphemes: 5 }).map((c) => c.text)).toEqual(["ต่ออายุ", "30 วัน"]);
});

test("mixed Thai, digits, English and punctuation: cue texts plus dropped edge spaces recover the display", () => {
  const segs = [" ", "ต่ออายุ", " ", "30", " ", "วัน", "ก่อน", " ", "(", "DocuSign", ")", " "];
  for (let max = 1; max <= 30; max++) {
    const cues = chunkCaptions([item(segs)], { maxGraphemes: max });
    for (const c of cues) {
      expect(c.text).toBe(c.text.trim());
      for (const s of c.segments) expect(segs).toContain(s);
    }
    expect(cues.filter((c) => c.segments.includes("DocuSign")).length).toBe(1);
    expectRecovers(segs.join(""), cues);
  }
});

test("cues are contiguous within a sentence and never span two sentences", () => {
  const a = item(["ก", " ", "ข", " ", "ค"], 0.5, 2.0);
  const b = item(["ง", "จ", "ฉ"], 2.25, 4.0);
  const cues = chunkCaptions([a, b], { maxGraphemes: 1 });
  expect(cues.map((c) => c.text)).toEqual(["ก", "ข", "ค", "ง", "จ", "ฉ"]);
  const first = cues.slice(0, 3);
  const second = cues.slice(3);
  expect(first[0].start).toBe(0.5);
  expect(first[2].end).toBe(2.0);
  expect(second[0].start).toBe(2.25);
  expect(second[2].end).toBe(4.0);
  for (const group of [first, second]) {
    for (let i = 0; i + 1 < group.length; i++) expect(group[i].end).toBe(group[i + 1].start);
  }
  for (const c of first) expect(c.end).toBeLessThanOrEqual(2.0);
  for (const c of second) expect(c.start).toBeGreaterThanOrEqual(2.25);
});

test("a whitespace-only sentence yields no cues", () => {
  expect(chunkCaptions([item([" ", " "])], { maxGraphemes: 10 })).toEqual([]);
  expect(chunkCaptions([item([])], { maxGraphemes: 10 })).toEqual([]);
});

test("segments that do not rejoin to display are rejected", () => {
  expect(() =>
    chunkCaptions([{ start: 0, end: 1, display: "ต่ออายุ 30 วัน", segments: ["ต่ออายุ", "30", "วัน"] }], { maxGraphemes: 10 }),
  ).toThrow();
});

test("toSrt of 2 cues matches exactly", () => {
  const cues: CaptionCue[] = [
    { start: 0.5, end: 2, text: "ก", segments: ["ก"] },
    { start: 2, end: 61.25, text: "ข", segments: ["ข"] },
  ];
  expect(toSrt(cues)).toBe("1\n00:00:00,500 --> 00:00:02,000\nก\n\n2\n00:00:02,000 --> 00:01:01,250\nข\n");
});

// ---- charTimes-driven chunk boundaries (G1 finding 1) ----

/** One CharTime per UTF-16 unit of `display`, starts given (seconds, relative to the clip start). */
function charTimesOf(display: string, starts: number[]) {
  expect(starts.length).toBe(display.length);
  return starts.map((start, i) => ({ char: display[i]!, start, end: starts[i + 1] ?? start + 0.1 }));
}

test("charTimes: a split after a dropped space starts at the charTime of the next chunk's first char", () => {
  const segs = ["ต่ออายุ", " ", "30", " ", "วัน"];
  const display = segs.join("");
  expect(display.length).toBe(14); // "วัน" starts at UTF-16 offset 11, after the dropped space at 10
  // Non-linear: the speaker rushes "ต่ออายุ" and lingers on "30".
  const starts = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.9, 1.2, 1.5, 1.9, 2.1, 2.3, 2.6];
  const cues = chunkCaptions([{ ...item(segs, 2, 5), charTimes: charTimesOf(display, starts) }], { maxGraphemes: 8 });
  expect(cues.map((c) => c.text)).toEqual(["ต่ออายุ 30", "วัน"]);
  expect(cues[0]!.start).toBe(2);
  expect(cues[0]!.end).toBeCloseTo(2 + 2.1, 9); // proportional (8:2 graphemes) would give 4.4
  expect(cues[1]!.start).toBe(cues[0]!.end);
  expect(cues[1]!.end).toBe(5);
});

test("charTimes: three chunks, every inner boundary at its first char's charTime, sentence edges kept", () => {
  const segs = ["พนักงานบริษัท", "เจ้าหน้าที่ดูแล", "ผู้ใช้งานทุกคน"];
  const display = segs.join("");
  const dur = 3;
  const starts = [...display].map((_, i) => dur * (i / display.length) ** 2); // quadratic: far from linear
  const cues = chunkCaptions([{ ...item(segs, 1, 1 + dur), charTimes: charTimesOf(display, starts) }], { maxGraphemes: 10 });
  expect(cues.map((c) => c.text)).toEqual(segs);
  const off1 = segs[0]!.length, off2 = off1 + segs[1]!.length;
  expect(cues[0]!.start).toBe(1);
  expect(cues[0]!.end).toBeCloseTo(1 + starts[off1]!, 9); // proportional would be 2.0
  expect(cues[1]!.start).toBe(cues[0]!.end);
  expect(cues[1]!.end).toBeCloseTo(1 + starts[off2]!, 9); // proportional would be 3.0
  expect(cues[2]!.start).toBe(cues[1]!.end);
  expect(cues[2]!.end).toBe(1 + dur);
});

test("charTimes: boundaries stay ordered and inside the sentence even if vendor times are not monotonic", () => {
  const segs = ["ก", "ข", "ค"];
  const display = segs.join("");
  const cues = chunkCaptions([{ ...item(segs, 0, 1), charTimes: charTimesOf(display, [0, 0.8, 0.5]) }], { maxGraphemes: 1 });
  expect(cues.map((c) => [c.start, c.end])).toEqual([[0, 0.8], [0.8, 0.8], [0.8, 1]]);
  const late = chunkCaptions([{ ...item(segs, 0, 1), charTimes: charTimesOf(display, [0, 0.4, 1.7]) }], { maxGraphemes: 1 });
  expect(late.map((c) => [c.start, c.end])).toEqual([[0, 0.4], [0.4, 1], [1, 1]]);
});

test("charTimes whose length does not match the display fall back to grapheme proportion", () => {
  const segs = ["ต่ออายุ", " ", "30", " ", "วัน"];
  const starts = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.9, 1.2, 1.5, 1.9, 2.1, 2.3]; // 13 for a 14-unit display
  const charTimes = starts.map((start) => ({ char: "x", start, end: start + 0.1 }));
  const cues = chunkCaptions([{ ...item(segs, 0, 3), charTimes }], { maxGraphemes: 8 });
  expect(cues.map((c) => c.text)).toEqual(["ต่ออายุ 30", "วัน"]);
  expect(cues[0]!.end).toBeCloseTo(2.4); // same as the pinned proportional split
});

// ---- legal break points and balanced chunks (post-review I2) ----
// Segments below are real PyThaiNLP newmm output with core/thai/dict.txt (newmm splits v|2.1, 30|%, X|ๆ, (|word).

const g = (s: string) => graphemes(s);
const texts = (cues: CaptionCue[]) => cues.map((c) => c.text);

test("I2: never breaks between v and 2.1 (newmm emits them as two segments)", () => {
  const segs = ["ระบบ", "ใหม่", "เชื่อมต่อ", "กับ", "ฐานข้อมูล", "ของ", "องค์กร", "เดิม", "ด้วย", " ", "v", "2.1", " ", "ได้", "ทันที"];
  const cues = chunkCaptions([item(segs)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  expect(texts(cues)).toEqual(["ระบบใหม่เชื่อมต่อกับฐานข้อมูลขององค์กรเดิมด้วย", "v2.1 ได้ทันที"]);
});

test("I2: never breaks before ๆ, also across a space (เด็ก ๆ)", () => {
  const segs = ["ไฟล์", "จาก", "ทุก", "สาขา", "และ", "เอกสาร", "ทั้งหมด", "จะ", "ถูก", "เก็บ", "รวมกัน", "ๆ", " ", "ไว้", "ที่", "เดียว"];
  const cues = chunkCaptions([item(segs)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  for (const c of cues) expect(c.text.startsWith("ๆ")).toBe(false);
  expect(cues.some((c) => c.text.includes("รวมกันๆ"))).toBe(true);
  expectRecovers(segs.join(""), cues);

  const spaced = ["ใช้ได้", "กับ", "เด็ก", " ", "ๆ", " ", "ก็", "ใช้ได้"];
  for (let max = 1; max <= 16; max++) {
    const cs = chunkCaptions([item(spaced)], { maxGraphemes: max });
    for (const c of cs) expect(c.text.startsWith("ๆ")).toBe(false);
    expectRecovers(spaced.join(""), cs);
  }
});

test("I2: never breaks before % or between two directly adjacent non-Thai runs", () => {
  const segs = ["หลังจาก", "เปิด", "ใช้", "ระบบ", "ใหม่", "ยอดขาย", "บริษัท", "เพิ่มขึ้น", "อีก", " ", "30", "%", " ", "ภายใน", "ไตรมาส", "แรก"];
  const cues = chunkCaptions([item(segs)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  for (const c of cues) expect(c.text.startsWith("%")).toBe(false);
  expect(cues.some((c) => c.text.includes("30%"))).toBe(true);

  const glued = ["ใช้", "Microsoft", "365", "ได้", "ทันที"];
  for (let max = 1; max <= 16; max++) {
    const cs = chunkCaptions([item(glued)], { maxGraphemes: max });
    expect(cs.filter((c) => c.text.includes("Microsoft365")).length).toBe(1);
  }
});

test("I2: never breaks after ( or before ), so (DocuSign) stays whole at every width", () => {
  const real = ["ลูกค้า", "สามารถ", "เซ็น", "เอกสาร", "ออนไลน์", "ผ่าน", "ระบบ", " ", "(", "ลายเซ็น", "ดิจิทัล", ")", " ", "ได้", "ทันที", "โดย", "ไม่ต้อง", "พิมพ์"];
  const cues = chunkCaptions([item(real)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  for (const c of cues) {
    expect(c.text.endsWith("(")).toBe(false);
    expect(c.text.startsWith(")")).toBe(false);
  }
  const segs = [" ", "ต่ออายุ", " ", "30", " ", "วัน", "ก่อน", " ", "(", "DocuSign", ")", " "];
  for (let max = 1; max <= 30; max++) {
    const cs = chunkCaptions([item(segs)], { maxGraphemes: max });
    expect(cs.filter((c) => c.text.includes("(DocuSign)")).length).toBe(1);
    expectRecovers(segs.join(""), cs);
  }
});

test("I2: no orphan tail: ทุกครั้งค่ะ is not left alone; chunks are balanced and at least 8 graphemes", () => {
  const segs = ["ระบบ", "จะ", "ส่ง", "อีเมล", "แจ้ง", "เตือน", "ก่อน", "ใบอนุญาต", "หมดอายุ", "ทุกครั้ง", "ค่ะ"];
  expect(g(segs.join(""))).toBe(42);
  const cues = chunkCaptions([item(segs, 0, 4)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  expect(cues.length).toBe(2);
  for (const c of cues) {
    expect(g(c.text)).toBeGreaterThanOrEqual(8);
    expect(g(c.text)).toBeLessThanOrEqual(DEFAULT_MAX_GRAPHEMES);
  }
  expect(Math.abs(g(cues[0]!.text) - g(cues[1]!.text))).toBeLessThanOrEqual(10);
  expect(cues[1]!.end - cues[1]!.start).toBeGreaterThan(1.2);
});

test("I2: an over-long cue beats an orphan when no legal break fits", () => {
  // One unbreakable 40-grapheme Latin run, then a short Thai tail: one over-long cue (the caption layer wraps).
  const run = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD";
  const cues = chunkCaptions([item([run, "ค่ะ"])], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  expect(texts(cues)).toEqual([run + "ค่ะ"]);
});

// ---- keep-together (9:16 spike S2 finding d): English phrases and number + unit never split across cues ----

/** `p` one-grapheme Thai segments, then `group`, then a Thai tail: sweeping `p` moves the 38-grapheme boundary through the group. */
function sweep(group: string[], each: (cues: CaptionCue[], segs: string[]) => void) {
  const tail = [" ", "ใหม่", "ทั้งหมด", "ของ", "บริษัท"];
  for (let p = 18; p <= 37; p++) {
    const segs = [...Array.from({ length: p }, () => "ก"), " ", ...group, ...tail];
    const cues = chunkCaptions([item(segs)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
    expectRecovers(segs.join(""), cues);
    each(cues, segs);
  }
}
const inOneCue = (cues: CaptionCue[], text: string) => cues.filter((c) => c.text.includes(text)).length;

test("keep-together: \"data center\" is never split across cues (no break at a space between two non-Thai tokens)", () => {
  sweep(["data", " ", "center"], (cues) => expect(inOneCue(cues, "data center")).toBe(1));
});

test("keep-together: a two-word name (\"Ada Lovelace\") is never split", () => {
  sweep(["Ada", " ", "Lovelace"], (cues) => expect(inOneCue(cues, "Ada Lovelace")).toBe(1));
});

test("keep-together: \"108,000 ล้านดอลลาร์\" is never split between the number and its units (newmm segments)", () => {
  // Real newmm output: พันล้าน, หมื่นล้าน, แสนล้าน come out as two segments each.
  const amounts: [segs: string[], text: string][] = [
    [["108,000", " ", "ล้าน", "ดอลลาร์"], "108,000 ล้านดอลลาร์"],
    [["5", " ", "พัน", "ล้าน", "บาท"], "5 พันล้านบาท"],
    [["3", " ", "หมื่น", "ล้าน", "บาท"], "3 หมื่นล้านบาท"],
    [["2", " ", "แสน", "ล้าน", "ดอลลาร์"], "2 แสนล้านดอลลาร์"],
    [["74", " ", "เปอร์เซ็นต์"], "74 เปอร์เซ็นต์"],
    [["108,000", "ล้าน", "ดอลลาร์"], "108,000ล้านดอลลาร์"],
  ];
  for (const [segs, text] of amounts) sweep(segs, (cues) => expect({ text, n: inOneCue(cues, text) }).toEqual({ text, n: 1 }));
});

test("keep-together: a number before an ordinary word, and a Thai word after English, still break as before", () => {
  const segs = ["ต่ออายุ", " ", "30", " ", "วัน"];
  expect(chunkCaptions([item(segs)], { maxGraphemes: 5 }).map((c) => c.text)).toEqual(["ต่ออายุ", "30 วัน"]);
  expect(chunkCaptions([item(["ทำ", "ด้วย", " ", "data", " ", "center", " ", "ใหม่"])], { maxGraphemes: 11 }).map((c) => c.text))
    .toEqual(["ทำด้วย", "data center", "ใหม่"]);
});

test("oversized keep group gets its own cue: an English run longer than max is one cue, nothing lost, nothing looped", () => {
  const run = ["Acme", " ", "Corp", " ", "Global", " ", "Holdings", " ", "International", " ", "Limited"];
  const runText = run.join("");
  expect(g(runText)).toBe(47);
  const head = ["ระบบ", "ส่ง", "อีเมล", "แจ้งเตือน", "ผ่าน"];
  const tail = ["ให้", "ผู้รับผิดชอบ", "เซ็น", "ได้", "ทันที"];
  const segs = [...head, " ", ...run, " ", ...tail];
  const cues = chunkCaptions([item(segs, 0, 6)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  expect(texts(cues)).toEqual([head.join(""), runText, tail.join("")]);
  expectRecovers(segs.join(""), cues);
  // between short Thai neighbours, at any width: never split, text intact
  for (let max = 1; max <= 60; max++) {
    const short = ["ใช้", " ", ...run, " ", "ค่ะ"];
    const cs = chunkCaptions([item(short)], { maxGraphemes: max });
    expect(inOneCue(cs, runText)).toBe(1);
    expectRecovers(short.join(""), cs);
  }
});

test("keep-together applies inside Thai text only: an all-Latin sentence (lang: en) still breaks at its spaces", () => {
  const words = "The system emails the owner a reminder thirty days before the filter expires".split(" ");
  const segs = words.flatMap((w, i) => (i ? [" ", w] : [w]));
  const cues = chunkCaptions([item(segs)], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  expect(texts(cues)).toEqual(["The system emails the owner a reminder", "thirty days before the filter expires"]);
});
