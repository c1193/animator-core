// Vendor char times survive a lexicon hit: the display keeps the on-screen spelling ("Acme") while the TTS speaks
// the respelling ("แอคมี"), so the spoken chars no longer equal the display. Unreplaced display chars keep their own
// vendor time; the chars of a replaced span share that span's spoken time, spread linearly. Cues and caption splits
// then use real times instead of falling back to the proportional estimate for the whole sentence.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseNarration, type Sentence } from "../src/spec/cues.ts";
import type { VoiceRef } from "../src/spec/types.ts";
import type { TimingPlan } from "../src/timing/build.ts";
import { cacheKey, synthesizeText } from "../src/tts/cache.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import { alignedCharTimes, spokenText } from "../src/tts/spoken.ts";
import type { CachedAudio, CharTime, TtsProvider } from "../src/tts/types.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");

const EL: VoiceRef = { provider: "elevenlabs", model: "eleven_v4", voice: "voice-a", options: { voice_settings: { stability: 0 } } };
/** An ElevenLabs model that gets the tags stripped (it would read them aloud), but still returns char times. */
const NO_TAGS: VoiceRef = { ...EL, model: "eleven_multilingual_v2" };
const LEX = { Acme: "แอคมี", Beta: "เบต้า" };

const one = (line: string): Sentence => {
  const s = parseNarration("b01", line);
  expect(s).toHaveLength(1);
  return s[0]!;
};

/** Vendor char times over `text`, one per UTF-16 unit: quadratic (far from linear), each ending where the next starts. */
function vendor(text: string, span = 3): CharTime[] {
  const starts = Array.from({ length: text.length }, (_, i) => 0.1 + span * (i / text.length) ** 2);
  return starts.map((start, i) => ({ char: text[i]!, start, end: starts[i + 1] ?? 0.1 + span }));
}
const audio = (ttsText: string, charTimes: CharTime[] | undefined): CachedAudio => ({ wavPath: "/x.wav", duration: 3.2, ttsText, charTimes });

/** A stretch of the display: copied 1:1 from `t` in the sent text, or (hit) the lexicon replacement spoken at `t`. */
type Region = { d: [number, number]; t: [number, number]; hit?: boolean };

/**
 * `got` covers the display char for char: a copied region carries the vendor's own entry for that spoken char; a hit
 * spreads the display chars linearly from its first spoken char's start to its last spoken char's end. The whole
 * result is monotonic, each entry with end >= start.
 */
function expectAligned(got: CharTime[] | undefined, display: string, sent: string, ct: CharTime[], regions: Region[]) {
  expect(got).toBeDefined();
  expect(got!.length).toBe(display.length);
  expect(got!.map((c) => c.char).join("")).toBe(display);
  expect(regions.map((r) => display.slice(...r.d)).join("")).toBe(display); // the regions tile the display
  for (const { d: [ds, de], t: [ts, te], hit } of regions) {
    if (!hit) {
      expect(sent.slice(ts, te)).toBe(display.slice(ds, de));
      for (let k = 0; k < de - ds; k++) expect(got![ds + k]).toEqual(ct[ts + k]!);
      continue;
    }
    const S = ct[ts]!.start;
    const E = ct[te - 1]!.end;
    const n = de - ds;
    for (let k = 0; k < n; k++) {
      expect(got![ds + k]!.start).toBeCloseTo(S + ((E - S) * k) / n, 9);
      expect(got![ds + k]!.end).toBeCloseTo(S + ((E - S) * (k + 1)) / n, 9);
    }
  }
  got!.forEach((c, i) => {
    expect(c.end).toBeGreaterThanOrEqual(c.start);
    if (i > 0) expect(c.start).toBeGreaterThanOrEqual(got![i - 1]!.start);
  });
}

test("one lexicon hit mid-line: the chars around it keep their vendor times, its chars share its spoken time", () => {
  const s = one("ระบบส่ง Acme ทุกวัน");
  const sent = spokenText(s, EL, LEX);
  expect(sent).toBe("ระบบส่ง แอคมี ทุกวัน");
  const ct = vendor(sent);
  const a = s.display.indexOf("Acme");
  const n = s.display.length;
  expectAligned(alignedCharTimes(audio(sent, ct), s, LEX), s.display, sent, ct, [
    { d: [0, a], t: [0, a] },
    { d: [a, a + 4], t: [a, a + 5], hit: true },
    { d: [a + 4, n], t: [a + 5, n + 1] },
  ]);
});

test("a hit at the start and one at the end of the line", () => {
  const s = one("Acme ส่งงานให้ Beta");
  const sent = spokenText(s, EL, LEX);
  expect(sent).toBe("แอคมี ส่งงานให้ เบต้า");
  const ct = vendor(sent);
  const b = s.display.indexOf("Beta");
  expect(b + 4).toBe(s.display.length);
  expectAligned(alignedCharTimes(audio(sent, ct), s, LEX), s.display, sent, ct, [
    { d: [0, 4], t: [0, 5], hit: true },
    { d: [4, b], t: [5, b + 1] },
    { d: [b, b + 4], t: [b + 1, b + 6], hit: true },
  ]);
});

test("two hits, one respelled longer and one shorter than the display", () => {
  const lex = { Acme: "แอคมี", Beta: "บี" };
  const s = one("ใช้ Acme กับ Beta ทุกวัน");
  const sent = spokenText(s, EL, lex);
  expect(sent).toBe("ใช้ แอคมี กับ บี ทุกวัน");
  const ct = vendor(sent);
  const a = s.display.indexOf("Acme");
  const b = s.display.indexOf("Beta");
  const n = s.display.length;
  expectAligned(alignedCharTimes(audio(sent, ct), s, lex), s.display, sent, ct, [
    { d: [0, a], t: [0, a] },
    { d: [a, a + 4], t: [a, a + 5], hit: true },
    { d: [a + 4, b], t: [a + 5, b + 1] },
    { d: [b, b + 4], t: [b + 1, b + 3], hit: true },
    { d: [b + 4, n], t: [b + 3, n - 1] },
  ]);
});

test("a hit on each side of an audio tag sent to eleven_v4: the tag's chars are dropped, both hits spread", () => {
  const s = one("Acme [calm] ส่งให้ Beta");
  expect(s.display).toBe("Acme ส่งให้ Beta");
  const sent = spokenText(s, EL, LEX);
  expect(sent).toBe("แอคมี [calm] ส่งให้ เบต้า");
  const ct = vendor(sent);
  const tagEnd = sent.indexOf("ส"); // after "[calm] "
  const b = s.display.indexOf("Beta");
  const got = alignedCharTimes(audio(sent, ct), s, LEX);
  expectAligned(got, s.display, sent, ct, [
    { d: [0, 4], t: [0, 5], hit: true },
    { d: [4, 5], t: [5, 6] },
    { d: [5, b], t: [tagEnd, tagEnd + b - 5] },
    { d: [b, b + 4], t: [tagEnd + b - 5, tagEnd + b - 5 + 5], hit: true },
  ]);
  const tagTimes = ct.slice(6, tagEnd).map((c) => c.start);
  for (const c of got!) expect(tagTimes).not.toContain(c.start);
});

test("the same line on a model that gets the tags stripped: the hits still spread over the untagged spoken text", () => {
  const s = one("Acme [calm] ส่งให้ Beta");
  const sent = spokenText(s, NO_TAGS, LEX);
  expect(sent).toBe("แอคมี ส่งให้ เบต้า");
  const ct = vendor(sent);
  const b = s.display.indexOf("Beta");
  expectAligned(alignedCharTimes(audio(sent, ct), s, LEX), s.display, sent, ct, [
    { d: [0, 4], t: [0, 5], hit: true },
    { d: [4, b], t: [5, b + 1] },
    { d: [b, b + 4], t: [b + 1, b + 6], hit: true },
  ]);
});

test("a lexicon entry that deletes its word: the deleted chars sit at the boundary, zero length", () => {
  const lex = { Acme: "" };
  const s = one("ก Acme ข");
  const sent = spokenText(s, EL, lex);
  expect(sent).toBe("ก  ข");
  const ct = vendor(sent);
  const got = alignedCharTimes(audio(sent, ct), s, lex);
  expect(got?.map((c) => c.char).join("")).toBe(s.display);
  for (const c of got!.slice(2, 6)) expect(c).toEqual({ char: c.char, start: ct[1]!.end, end: ct[1]!.end });
  expect(got![6]).toEqual(ct[2]!);
  expect(got![7]).toEqual(ct[3]!);
});

test("the vendor's chars must still match outside the hits: a mismatch gives no char times", () => {
  const s = one("ระบบส่ง Acme ทุกวัน");
  const sent = spokenText(s, EL, LEX);
  const ct = vendor(sent);
  ct[0] = { ...ct[0]!, char: "x" };
  expect(alignedCharTimes(audio(sent, ct), s, LEX)).toBeUndefined();
});

// ---- the CLI wiring: anim build with a lexicon.yaml -----------------------------------------------------

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "anim-lex-times-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

type Built = TimingPlan & { captions: { start: number; end: number; text: string }[] };

test("anim build: with a lexicon hit, cues and caption splits use the vendor char times, not the proportional estimate", async () => {
  const line = "[calm] {{cue:brand}}Acme ส่งอีเมลแจ้งเตือน{{cue:mid}} ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใครเลยสักคนเดียว";
  const dir = join(work, "lex");
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(CORE, "test/fixtures/red-square/sequences"), join(dir, "sequences"));
  const yaml = join(dir, "video.yaml");
  writeFileSync(yaml, [
    "meta:", "  title: lex", '  aspect: "16:9"', "  fps: 30", "  lang: th",
    "  voice: { provider: elevenlabs, model: eleven_v4, voice: voice-a, options: { voice_settings: { stability: 0 } } }",
    "sequences:", "  - id: s01", "    world: sequences/s01.ts", "    beats:", "      - id: b01",
    '        source: "test fixture (non-confidential)"', "        narration: |", `          ${line}`, "",
  ].join("\n"));
  writeFileSync(join(dir, "lexicon.yaml"), "Acme: แอคมี\n");
  const s = one(line);
  const sent = spokenText(s, EL, { Acme: "แอคมี" });
  expect(sent).toBe(`[calm] แอคมี${s.display.slice(4)}`);

  // Seed the cache as ElevenLabs would fill it (alignment over the text sent, tag included), so no paid call happens.
  const fake = createFakeProvider();
  const seeder: TtsProvider = {
    name: "elevenlabs",
    async synthesize(text, v) {
      expect(text).toBe(sent);
      const a = await fake.synthesize(text, v);
      const span = 0.08 * [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(text)].length;
      return { ...a, charTimes: vendor(text, span) };
    },
  };
  await synthesizeText(seeder, sent, EL, join(dir, "cache/tts"));
  // the cache shifts the times by the trimmed lead silence: read them back as the build will
  const ct = (JSON.parse(readFileSync(join(dir, "cache/tts", `${cacheKey(EL, sent)}.json`), "utf8")) as { charTimes: CharTime[] }).charTimes;

  const noCreds = join(work, "no-credentials");
  mkdirSync(noCreds, { recursive: true });
  const out = join(dir, "out");
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "build", yaml, "--out", out], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: noCreds },
  });
  const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-3000));
  expect(code).toBe(0); // a cache miss would fail: no credentials

  const t = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as Built;
  const ts = t.sentences[0]!;
  expect(ts.display).toBe(s.display);
  const seqStart = t.sequences[0]!.start;
  // Every display char after the hit is spoken at (its offset + the sent text's extra length): "[calm] " and +1 for แอคมี.
  const spokenAt = (o: number) => sent.length - (s.display.length - o);
  const proportional = (o: number) => ts.start + ((ts.end - ts.start) * o) / s.display.length;

  const mid = s.cues.find((c) => c.name === "mid")!.charOffset;
  expect(seqStart + t.sequences[0]!.cues.mid!).toBeCloseTo(ts.start + ct[spokenAt(mid)]!.start, 6);
  expect(Math.abs(seqStart + t.sequences[0]!.cues.mid! - proportional(mid))).toBeGreaterThan(0.1);
  // a cue on the replaced word itself lands on its first spoken char, after the tag
  expect(seqStart + t.sequences[0]!.cues.brand!).toBeCloseTo(ts.start + ct[sent.indexOf("แอคมี")]!.start, 6);

  const caps = t.captions;
  expect(caps.length).toBeGreaterThan(1);
  let cursor = 0;
  caps.forEach((c, k) => {
    const at = s.display.indexOf(c.text, cursor);
    expect(at).toBeGreaterThanOrEqual(cursor);
    cursor = at + c.text.length;
    if (k > 0) expect(c.start).toBeCloseTo(ts.start + ct[spokenAt(at)]!.start, 6);
  });
  expect(caps[0]!.start).toBe(ts.start);
  expect(caps.at(-1)!.end).toBe(ts.end);
}, 60_000);
