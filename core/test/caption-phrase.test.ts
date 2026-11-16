// meta.captions.breakAt: "phrase": in written Thai, a space between two Thai words marks a phrase or clause boundary.
// Cues keep to phrases (merging short ones), split a too-long phrase at Latin-adjacent spaces before word boundaries,
// and never leave a <= 3-grapheme word alone when it can join a neighbour. Off (the default), nothing changes.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { chunkCaptions, type CaptionCue } from "../src/captions/chunk.ts";
import { PHRASE_SENTENCES } from "./fixtures/captions/phrase-sentences.ts";

const seg = new Intl.Segmenter("th", { granularity: "grapheme" });
const g = (s: string) => [...seg.segment(s)].length;
const texts = (cues: CaptionCue[]) => cues.map((c) => c.text);

const MAX = 14;
const STRETCH = 17; // floor(1.25 * 14)

function item(segments: string[], start = 0, end = 5) {
  return { start, end, display: segments.join(""), segments };
}
const phrase = (segments: string[], max = MAX) => chunkCaptions([item(segments)], { maxGraphemes: max, breakAt: "phrase" });
const sentence = (start: string) => {
  const s = PHRASE_SENTENCES.find((segs) => segs.join("").startsWith(start));
  if (!s) throw new Error(`no fixture sentence starts with ${start}`);
  return s;
};

/** Cue texts plus dropped edge whitespace give back the display, in order (nothing lost, nothing repeated). */
function expectRecovers(display: string, cues: CaptionCue[]): [number, number][] {
  const spans: [number, number][] = [];
  let i = 0;
  for (const c of cues) {
    const at = display.indexOf(c.text, i);
    expect(at).toBeGreaterThanOrEqual(i);
    expect(display.slice(i, at).trim()).toBe("");
    spans.push([at, at + c.text.length]);
    i = at + c.text.length;
  }
  expect(display.slice(i).trim()).toBe("");
  return spans;
}

/** A Thai letter, vowel or mark (not a Thai digit or the baht sign). */
const THAI_LETTER = /[\u0E01-\u0E3A\u0E40-\u0E4E]/;
/** Phrases of a display as [start, end) char ranges: split at whitespace runs with a Thai letter on both sides. */
function phrasesOf(display: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (const m of display.matchAll(/\s+/g)) {
    const a = display[m.index! - 1];
    const b = display[m.index! + m[0].length];
    if (a && b && THAI_LETTER.test(a) && THAI_LETTER.test(b)) {
      out.push([from, m.index!]);
      from = m.index! + m[0].length;
    }
  }
  out.push([from, display.length]);
  return out.filter(([s, e]) => display.slice(s, e).trim() !== "");
}

// ---- off by default: byte-identical to the pre-phrase chunker ----

test("breakAt off: the real sentences chunk byte-identically to the frozen pre-phrase output (14 and 38, proportional and charTimes)", () => {
  const golden = JSON.parse(readFileSync(new URL("./fixtures/captions/phrase-sentences.default-golden.json", import.meta.url), "utf8")) as {
    max: number; timing: string; cues: CaptionCue[];
  }[];
  expect(golden.length).toBe(PHRASE_SENTENCES.length * 4);
  let k = 0;
  for (const segments of PHRASE_SENTENCES) {
    const display = segments.join("");
    const charTimes = Array.from({ length: display.length }, (_, i) => ({ char: display[i]!, start: 0.05 * i, end: 0.05 * (i + 1) }));
    for (const max of [14, 38]) {
      for (const timing of ["proportional", "charTimes"]) {
        const base = { start: 1, end: 6, display, segments, ...(timing === "charTimes" ? { charTimes } : {}) };
        const want = golden[k++]!;
        expect({ max: want.max, timing: want.timing }).toEqual({ max, timing });
        expect(JSON.stringify(chunkCaptions([base], { maxGraphemes: max }))).toBe(JSON.stringify(want.cues));
        expect(JSON.stringify(chunkCaptions([base], { maxGraphemes: max, breakAt: undefined }))).toBe(JSON.stringify(want.cues));
      }
    }
  }
});

// ---- the real cues that prompted it ----

test("phrase: แต่ starts the next cue and never ends one (หุ้นร่วงตามข่าว แต่ที่ใครๆ บอกว่า …)", () => {
  const segs = sentence("หุ้นร่วงตามข่าว แต่");
  const cues = phrase(segs);
  expectRecovers(segs.join(""), cues);
  for (const c of cues) expect(c.text.endsWith(" แต่")).toBe(false);
  expect(texts(cues)[0]).toBe("หุ้นร่วงตามข่าว");
  expect(texts(cues)[1]!.startsWith("แต่")).toBe(true);
});

test("phrase: … นอกใจภรรยา ส่วนบอร์ดตั้งการสอบสวนอิสระ โดยตอนนั้นบอกว่า … breaks at the spaces, never as ภรรยา ส่วน", () => {
  const segs = sentence("วันที่ 8 พฤศจิกายน");
  const cues = phrase(segs);
  expectRecovers(segs.join(""), cues);
  for (const c of cues) {
    expect(c.text).not.toContain("ภรรยา ส่วน");
    expect(c.text).not.toContain("อิสระ โดย");
    expect(c.text).not.toContain("กระทบ วัน");
  }
  expect(cues.some((c) => c.text.endsWith("ภรรยา"))).toBe(true);
  expect(cues.some((c) => c.text.startsWith("ส่วน"))).toBe(true);
  expect(cues.some((c) => c.text.endsWith("อิสระ"))).toBe(true);
  expect(cues.some((c) => c.text.startsWith("โดย"))).toBe(true);
});

test("phrase: spaces next to Latin or digits are not forced breaks (ชะลอ Nvidia ลง 9.3% แต่หุ้นชิป…)", () => {
  const segs = sentence("ย้อนไปวันที่ 5");
  const cues = phrase(segs);
  expectRecovers(segs.join(""), cues);
  // The Thai-Thai spaces (พฤศจิกายน ตลาด, กว่า ถึง) are phrase breaks ...
  for (const c of cues) {
    expect(c.text).not.toContain("พฤศจิกายน ตลาด");
    expect(c.text).not.toContain("กว่า ถึง");
  }
  // ... but a cue still runs across a space next to a Latin or digit run (ชะลอ Nvidia, Nvidia ลง, ลง 9.3%, 9.3% แต่ ...).
  const weakInside = /[A-Za-z0-9%] [\u0E01-\u0E4E]|[\u0E01-\u0E4E] [A-Za-z0-9]/;
  expect(cues.filter((c) => weakInside.test(c.text)).length).toBeGreaterThanOrEqual(2);
});

test("phrase: inside a phrase, a cue does not end on a short Thai word between spaces (… 7% แต่ ‖ Nvidia …)", () => {
  // Real newmm output (core dict). The spaces around แต่ touch 7% and Nvidia, so they are weak: one phrase.
  const segs = ["หุ้น", "ชิป", "ทั้ง", "กลุ่ม", "พุ่ง", "เกือบ", " ", "7", "%", " ", "แต่", " ", "Nvidia", " ", "ร่วง", "อยู่ตัว", "เดียว", "ใน", "กลุ่ม"];
  expect(texts(chunkCaptions([item(segs)], { maxGraphemes: MAX }))).toContain("เกือบ 7% แต่");
  const cues = phrase(segs);
  expectRecovers(segs.join(""), cues);
  for (const c of cues) expect(c.text.endsWith(" แต่")).toBe(false);
  expect(cues.some((c) => c.text.startsWith("แต่ Nvidia"))).toBe(true);
  // A number after a space is not such a word: the date stays whole.
  const date = ["และ", "วันที่", " ", "12", " ", "ที่ประกาศ", "ลาออก", " ", "หุ้น", "ชิป", "ทั้ง", "กลุ่ม", "ลง", "แค่", " ", "0.5", "%"];
  expect(texts(phrase(date))[0]).toBe("และวันที่ 12");
});

test("phrase: no real cue crosses a Thai-Thai space except to merge whole phrases or to carry a one-word <= 3-grapheme phrase", () => {
  for (const segs of PHRASE_SENTENCES) {
    const display = segs.join("");
    const cues = phrase(segs);
    const spans = expectRecovers(display, cues);
    const phrases = phrasesOf(display);
    const starts = new Set(phrases.map((p) => p[0]));
    const ends = new Set(phrases.map((p) => p[1]));
    const orphan = ([s, e]: [number, number]) => g(display.slice(s, e)) <= 3 && !/\s/.test(display.slice(s, e));
    spans.forEach(([s, e], k) => {
      const inside = phrases.filter(([ps, pe]) => ps < e && pe > s);
      if (inside.length === 1) return; // within one phrase
      const whole = starts.has(s) && ends.has(e);
      // a one-word phrase carried at either end, the rest inside one phrase
      const carried = (orphan(inside[0]!) && inside[0]![0] === s && inside.length === 2) ||
        (orphan(inside.at(-1)!) && inside.at(-1)![1] === e && inside.length === 2);
      expect({ cue: cues[k]!.text, ok: whole || carried }).toEqual({ cue: cues[k]!.text, ok: true });
    });
  }
});

test("phrase: every cue is <= 14 graphemes, or <= 17 carrying a <= 3-grapheme word at one end, or a kept-together group", () => {
  // The real sentences, plus small inputs that do stretch (no real cue lands in 15..17 at 14).
  const stretching = [
    ["ใบอนุญาตหมดอายุ", "แล้ว"],
    ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ใบอนุญาตหมดอายุ"],
    ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ใบอนุญาตหมดอายุแล้ว"],
  ];
  const kept = (c: CaptionCue) => c.text === "108,000 ล้านดอลลาร์" || c.segments.length === 1; // one unbreakable unit
  let stretched = 0;
  for (const segs of [...PHRASE_SENTENCES, ...stretching]) {
    for (const c of phrase(segs)) {
      const n = g(c.text);
      if (n <= MAX || kept(c)) continue;
      const parts = c.segments;
      const carries = parts.some((_, k) => {
        const head = parts.slice(0, k + 1).join("").trim(), tail = parts.slice(k + 1).join("").trim();
        return tail !== "" && ((g(head) <= 3 && g(tail) <= MAX) || (g(tail) <= 3 && g(head) <= MAX));
      });
      expect({ cue: c.text, n, ok: n <= STRETCH && carries }).toEqual({ cue: c.text, n, ok: true });
      stretched++;
    }
  }
  expect(stretched).toBeGreaterThanOrEqual(2);
});

test("phrase: a too-long phrase splits at Latin-adjacent spaces first, so ผู้ร่วมก่อตั้ง and รายได้ที่ stay whole", () => {
  const a = phrase(sentence("สื่อรายงานว่า Jensen"));
  for (const c of a) expect(c.text.endsWith("ผู้")).toBe(false);
  expect(a.some((c) => c.text.includes("ผู้ร่วมก่อตั้ง"))).toBe(true);
  const b = phrase(sentence("guidance"));
  for (const c of b) expect(c.text.endsWith("ราย")).toBe(false);
  expect(b.some((c) => c.text.includes("รายได้ที่"))).toBe(true);
});

// ---- the rules on small inputs ----

test("phrase: consecutive phrases merge while the merged text fits, and a cue never runs into part of the next phrase", () => {
  // Three 5-grapheme phrases of one-letter words: greedy fill would end the first cue two words into the third phrase.
  const p = (s: string) => [...s];
  const segs = [...p("กขคงจ"), " ", ...p("ฉชซฌญ"), " ", ...p("ฎฏฐฑฒ")];
  expect(texts(chunkCaptions([item(segs)], { maxGraphemes: MAX }))).toEqual(["กขคงจ ฉชซฌญ ฎฏ", "ฐฑฒ"]);
  expect(texts(phrase(segs))).toEqual(["กขคงจ ฉชซฌญ", "ฎฏฐฑฒ"]);
  expect(texts(phrase(segs, 17))).toEqual(["กขคงจ ฉชซฌญ ฎฏฐฑฒ"]);
});

test("phrase: a one-word phrase of <= 3 graphemes attaches to the following phrase (ทีนี้ ที่ว่า …)", () => {
  expect(texts(phrase(sentence("ทีนี้")))[0]).toBe("ทีนี้ ที่ว่า Nvidia");
  // แต่ fits before ระบบใหม่: it goes forward even though ข้อมูลทั้งหมด แต่ (12) would fit too.
  const segs = ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ระบบ", "ใหม่"];
  expect(texts(chunkCaptions([item(segs)], { maxGraphemes: MAX }))).toEqual(["ข้อมูลทั้งหมด แต่", "ระบบใหม่"]);
  expect(texts(phrase(segs))).toEqual(["ข้อมูลทั้งหมด", "แต่ ระบบใหม่"]);
});

test("phrase: a forward attach may stretch to 125 % before falling back to the previous phrase", () => {
  // แต่ + ใบอนุญาตหมดอายุ (13, one word) = 16: over 14, within 17, so it still goes forward.
  const fwd = ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ใบอนุญาตหมดอายุ"];
  expect(texts(phrase(fwd))).toEqual(["ข้อมูลทั้งหมด", "แต่ ใบอนุญาตหมดอายุ"]);
  // แต่ + ใบอนุญาตหมดอายุแล้ว (16, one word) = 19 > 17: it attaches to the previous phrase instead.
  const back = ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ใบอนุญาตหมดอายุแล้ว"];
  expect(texts(phrase(back))).toEqual(["ข้อมูลทั้งหมด แต่", "ใบอนุญาตหมดอายุแล้ว"]);
  // Neither fits: it stays alone rather than overrun 17.
  const alone = ["ใบอนุญาตหมดอายุแล้ว", " ", "แต่", " ", "ใบอนุญาตหมดอายุแล้ว"];
  expect(texts(phrase(alone))).toEqual(["ใบอนุญาตหมดอายุแล้ว", "แต่", "ใบอนุญาตหมดอายุแล้ว"]);
});

test("phrase: a cue stretches past the limit only to absorb a <= 3-grapheme orphan", () => {
  // ใบอนุญาตหมดอายุ (13) + แล้ว (3), one phrase: 16 graphemes beat a lone แล้ว.
  expect(texts(chunkCaptions([item(["ใบอนุญาตหมดอายุ", "แล้ว"])], { maxGraphemes: MAX }))).toEqual(["ใบอนุญาตหมดอายุ", "แล้ว"]);
  expect(texts(phrase(["ใบอนุญาตหมดอายุ", "แล้ว"]))).toEqual(["ใบอนุญาตหมดอายุแล้ว"]);
  // เจ้าหน้าที่ดูแล (10) + ทุกครั้ง (5) = 15: no orphan to avoid, so it splits.
  expect(texts(phrase(["เจ้าหน้าที่ดูแล", "ทุกครั้ง"]))).toEqual(["เจ้าหน้าที่ดูแล", "ทุกครั้ง"]);
});

test("phrase: segment, keep-together and canBreak rules still hold at every width", () => {
  const inputs = [
    [" ", "ต่ออายุ", " ", "30", " ", "วัน", "ก่อน", " ", "(", "DocuSign", ")", " "],
    ["ใช้ได้", "กับ", "เด็ก", " ", "ๆ", " ", "ก็", "ใช้ได้"],
    ["ทำ", "ด้วย", " ", "data", " ", "center", " ", "ใหม่", " ", "108,000", " ", "ล้าน", "ดอลลาร์", " ", "แล้ว"],
    ["ยอดขาย", "เพิ่มขึ้น", "อีก", " ", "30", "%", " ", "ภายใน", "ไตรมาส", "แรก"],
  ];
  for (const segs of inputs) {
    for (let max = 1; max <= 40; max++) {
      const cues = phrase(segs, max);
      expectRecovers(segs.join(""), cues);
      for (const c of cues) {
        expect(c.text).toBe(c.text.trim());
        expect(c.text).toBe(c.segments.join(""));
        expect(c.text.startsWith("ๆ") || c.text.startsWith("%") || c.text.startsWith(")") || c.text.endsWith("(")).toBe(false);
      }
      for (const kept of ["(DocuSign)", "data center", "108,000 ล้านดอลลาร์", "30%"]) {
        if (segs.join("").includes(kept)) expect(cues.filter((c) => c.text.includes(kept)).length).toBe(1);
      }
    }
  }
  expect(phrase([" ", " "])).toEqual([]);
  expect(phrase([])).toEqual([]);
});

test("phrase: cue times still come from the vendor char times (or proportional), contiguous within the sentence", () => {
  const segs = ["ข้อมูล", "ทั้งหมด", " ", "แต่", " ", "ระบบ", "ใหม่"];
  const display = segs.join("");
  const starts = [...display].map((_, i) => 0.1 * i * i / display.length); // non-linear
  const charTimes = starts.map((start, i) => ({ char: display[i]!, start, end: start + 0.05 }));
  const cues = chunkCaptions([{ ...item(segs, 2, 4), charTimes }], { maxGraphemes: MAX, breakAt: "phrase" });
  expect(texts(cues)).toEqual(["ข้อมูลทั้งหมด", "แต่ ระบบใหม่"]);
  expect(cues[0]!.start).toBe(2);
  expect(cues[0]!.end).toBeCloseTo(2 + starts[display.indexOf("แต่")]!, 9);
  expect(cues[1]!.start).toBe(cues[0]!.end);
  expect(cues[1]!.end).toBe(4);
  const prop = phrase(segs);
  expect(prop[0]!.end).toBeCloseTo(5 * g("ข้อมูลทั้งหมด") / (g("ข้อมูลทั้งหมด") + g("แต่ ระบบใหม่")), 9);
});
