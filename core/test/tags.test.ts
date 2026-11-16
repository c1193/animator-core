// Per-line audio tags (spec P1 item 1): `[...]` in narration is sent to TTS (ElevenLabs eleven_v3/eleven_v4 only) but stripped from
// the display text, captions and cue offsets. Vendor char times count the tag's characters too (spec §11), so
// they are mapped back onto the display before cues and caption splits use them.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseNarration, type Sentence } from "../src/spec/cues.ts";
import type { LoadedSpec } from "../src/spec/load.ts";
import type { VoiceRef } from "../src/spec/types.ts";
import { buildTiming, type TimingPlan } from "../src/timing/build.ts";
import { cacheKey, synthesizeText } from "../src/tts/cache.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import { alignedCharTimes, spokenText, ttsTextOf } from "../src/tts/spoken.ts";
import type { CachedAudio, CharTime, TtsProvider } from "../src/tts/types.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");

const EL: VoiceRef = { provider: "elevenlabs", model: "eleven_v4", voice: "voice-a", options: { voice_settings: { stability: 0 } } };
const FAKE: VoiceRef = { provider: "fake", model: "fake-tone", voice: "tone" };
const GEMINI: VoiceRef = { provider: "gemini", model: "g", voice: "v" };

const one = (line: string): Sentence => {
  const s = parseNarration("b01", line);
  expect(s).toHaveLength(1);
  return s[0]!;
};

/** ttsText with every tag range cut out (what the display must be). */
const withoutRanges = (text: string, ranges: [number, number][]) =>
  [...text].filter((_, i) => !ranges.some(([b, e]) => i >= b && i < e)).join("");

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "anim-tags-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

// ---- parsing + spoken text ------------------------------------------------------------------------

test("a leading tag is stripped from the display and spoken in front: [casual] ใครถือ", () => {
  const s = one("[casual] ใครถือ");
  expect(s.display).toBe("ใครถือ");
  expect(s.tags).toEqual([{ offset: 0, text: "[casual]" }]);
  expect(s.cues).toEqual([]);
  expect(ttsTextOf(s, {}, { tags: true })).toEqual({ text: "[casual] ใครถือ", tagRanges: [[0, 9]] });
});

test("a mid-line tag: ก [calm] ข shows as ก ข and is spoken where it was written", () => {
  const s = one("ก [calm] ข");
  expect(s.display).toBe("ก ข");
  expect(s.tags).toEqual([{ offset: 2, text: "[calm]" }]);
  expect(ttsTextOf(s, {}, { tags: true }).text).toBe("ก [calm] ข");
});

test("tag spacing: the spoken text is 'text [tag] text', and cutting the tag ranges gives the display exactly", () => {
  const cases: [line: string, display: string, spoken: string][] = [
    ["a[x]b", "ab", "a [x] b"],
    ["a [x]b", "a b", "a [x] b"],
    ["a[x] b", "a b", "a [x] b"],
    ["a [x] b", "a b", "a [x] b"],
    ["ข้อความ [laughs]", "ข้อความ", "ข้อความ [laughs]"], // trailing tag: no trailing space
    ["ข้อความ[laughs]   ", "ข้อความ", "ข้อความ [laughs]"],
    ["[a] [b] ข", "ข", "[a] [b] ข"],
    ["[a][b]ข", "ข", "[a] [b] ข"],
    ["  [calm, a little dry]   ก   ข  ", "ก ข", "[calm, a little dry] ก ข"],
    ["ก{{cue:x}}[calm]ข", "กข", "ก [calm] ข"],
  ];
  for (const [line, display, spoken] of cases) {
    const s = one(line);
    const t = ttsTextOf(s, {}, { tags: true });
    expect({ line, display: s.display, spoken: t.text }).toEqual({ line, display, spoken });
    expect({ line, cut: withoutRanges(t.text, t.tagRanges) }).toEqual({ line, cut: display });
    expect({ line, untagged: ttsTextOf(s, {}, { tags: false }) }).toEqual({ line, untagged: { text: display, tagRanges: [] } });
  }
});

test("a tag-only line is dropped like a marker-only line", () => {
  expect(parseNarration("b01", "[calm]\nก")).toEqual([{ id: "b01#0", display: "ก", cues: [], tags: [] }]);
});

test("an unreadable tag (stray or nested bracket, empty tag, cue inside a tag) fails the load instead of being captioned", () => {
  for (const line of ["ก [calm ข", "ก calm] ข", "ก [] ข", "ก [[calm]] ข", "ก [calm{{cue:x}}] ข"]) {
    expect(() => parseNarration("b07", line)).toThrow(/beat b07: unreadable audio tag/);
  }
});

test("lexicon does not touch tags: it rewrites only the display text between them", () => {
  const s = one("calm [calm] calm");
  expect(s.display).toBe("calm calm");
  expect(ttsTextOf(s, { calm: "x" }, { tags: true }).text).toBe("x [calm] x");
  expect(ttsTextOf(s, { calm: "x" }, { tags: false }).text).toBe("x x");
  expect(ttsTextOf(one("[a, calm] Acme"), { calm: "x", Acme: "แอคมี" }, { tags: true }).text).toBe("[a, calm] แอคมี");
});

test("tags are sent to ElevenLabs only; other providers get the text without them", () => {
  const s = one("[calm] ก ข");
  expect(spokenText(s, EL, {})).toBe("[calm] ก ข");
  expect(spokenText(s, FAKE, {})).toBe("ก ข");
  expect(spokenText(s, GEMINI, {})).toBe("ก ข");
});

test("tags are sent only to ElevenLabs models that take them (eleven_v3, eleven_v4); other ElevenLabs models get them stripped", () => {
  const s = one("[calm] ก ข");
  const el = (model: string): VoiceRef => ({ ...EL, model });
  expect(spokenText(s, el("eleven_v3"), {})).toBe("[calm] ก ข");
  expect(spokenText(s, el("eleven_v4"), {})).toBe("[calm] ก ข");
  // these would read "[calm]" aloud
  for (const model of ["eleven_multilingual_v2", "eleven_flash_v2_5", "eleven_turbo_v2_5", "eleven_v30"]) {
    expect({ model, spoken: spokenText(s, el(model), {}) }).toEqual({ model, spoken: "ก ข" });
  }
  expect(s.display).toBe("ก ข"); // the display is stripped either way
});

test("no tags = no change: the spoken text and TTS cache key are byte-identical to the pre-tag pipeline (golden)", () => {
  // Golden keys computed with the code before tags existed: cacheKey(voice, applyLexicon(display, lexicon)).
  const golden: [line: string, lexicon: Record<string, string>, spoken: string, el: string, fake: string][] = [
    ["ดิน{{cue:x}}แห้ง   ใช้ Docu", { Docu: "ด็อก" }, "ดินแห้ง ใช้ ด็อก",
      "cca8dee2cd8bcaaf041f4b1a0374f528bbc7123db66d1e0a19ceef23ce4f2dc6",
      "b689cf74e4a7eb5877d86263e5a5d6fd997d3bd660a564e25059e143954c21ae"],
    ["  สวัสดีครับ ยินดีต้อนรับ  ", {}, "สวัสดีครับ ยินดีต้อนรับ",
      "38008bfb54c9c552ce7d8ba4ba92af47de42d4dede6f5a34d37b3ee8c6b40af4",
      "4ccb5576094f2c40de63c2ca7e4388f276dc165dca8cdc8f88c3246965b86c03"],
  ];
  for (const [line, lex, spoken, el, fake] of golden) {
    const s = one(line);
    expect(s.tags).toEqual([]);
    expect(spokenText(s, EL, lex)).toBe(spoken);
    expect(spokenText(s, FAKE, lex)).toBe(spoken);
    expect(cacheKey(EL, spokenText(s, EL, lex))).toBe(el);
    expect(cacheKey(FAKE, spokenText(s, FAKE, lex))).toBe(fake);
  }
});

// ---- vendor char times ----------------------------------------------------------------------------

/** One CharTime per UTF-16 unit of `text`, starting at `starts[i]`. */
const timesFor = (text: string, starts: number[]): CharTime[] =>
  [...text].map((char, i) => ({ char, start: starts[i]!, end: starts[i + 1] ?? starts[i]! + 0.05 }));
const audio = (ttsText: string, charTimes: CharTime[] | undefined, duration = 2): CachedAudio =>
  ({ wavPath: "/x.wav", duration, ttsText, charTimes });

test("alignedCharTimes drops the tag's characters: the first display char starts after the tag time", () => {
  const s = one("[casual] ใครถือ");
  const sent = "[casual] ใครถือ"; // 9 tag chars (with the space), then 6 display chars
  // v4 spends ~0.07 s on a leading tag (spec §11): tag chars 0..0.064, display from 0.08
  const starts = [0, 0.008, 0.016, 0.024, 0.032, 0.04, 0.048, 0.056, 0.064, 0.08, 0.2, 0.3, 0.4, 0.5, 0.6];
  const got = alignedCharTimes(audio(sent, timesFor(sent, starts)), s, {});
  expect(got?.map((c) => c.char).join("")).toBe("ใครถือ");
  expect(got?.map((c) => c.start)).toEqual([0.08, 0.2, 0.3, 0.4, 0.5, 0.6]);
});

test("alignedCharTimes: untagged audio (non-ElevenLabs) maps 1:1; a lexicon rewrite spreads over its spoken chars; a foreign ttsText gives none", () => {
  const s = one("[calm] calm ก");
  const plain = "calm ก";
  const t = timesFor(plain, [0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  expect(alignedCharTimes(audio(plain, t), s, {})).toEqual(t);
  // the lexicon changed the spoken text: "calm" (display 0..4) was spoken as คาม (sent 7..10, 0.7 to 1.0 s)
  const lex = { calm: "คาม" };
  const sent = "[calm] คาม ก";
  const lexTimes = alignedCharTimes(audio(sent, timesFor(sent, sent.split("").map((_, i) => i / 10))), s, lex);
  expect(lexTimes?.map((c) => Math.round(c.start * 1e9) / 1e9)).toEqual([0.7, 0.775, 0.85, 0.925, 1.0, 1.1]);
  // cached under a spoken text this sentence would never produce, or with a length mismatch
  expect(alignedCharTimes(audio(`${plain} `, timesFor(`${plain} `, [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6])), s, {})).toBeUndefined();
  expect(alignedCharTimes(audio(plain, t.slice(0, 5)), s, {})).toBeUndefined();
  expect(alignedCharTimes(audio(plain, undefined), s, {})).toBeUndefined();
});

/** One sequence, one beat, one sentence: timing defaults (leadIn 0.5). */
function timed(s: Sentence, a: CachedAudio, lexicon: Record<string, string> = {}): TimingPlan {
  const loaded: LoadedSpec = {
    spec: {
      meta: { title: "t", aspect: "16:9", fps: 30, lang: "th", voice: EL },
      sequences: [{ id: "s01", world: "/dev/null", transitionOut: "cut", beats: [{ id: "b01", narration: "", source: "fixture" }] }],
    },
    dir: "/fixture", sentences: [{ sequenceId: "s01", beatId: "b01", sentence: s }], lexicon, dictPaths: [],
  };
  return buildTiming(loaded, new Map([[s.id, a]]));
}

test("cue after mid-line tag: cue offsets index the display, and their times come from the display's chars, not the tag's", () => {
  const s = one("ข้อความ{{cue:before}} [calm] {{cue:after}}ต่อ");
  expect(s.display).toBe("ข้อความ ต่อ");
  expect(s.cues).toEqual([{ name: "before", charOffset: 7 }, { name: "after", charOffset: 8 }]);
  expect(s.display[8]).toBe("ต");
  const sent = "ข้อความ [calm] ต่อ"; // ต is index 15 of what was sent; the tag is 8..14
  expect(sent[15]).toBe("ต");
  const starts = [...sent].map((_, i) => i * 0.1);
  const cues = timed(s, audio(sent, timesFor(sent, starts))).sequences[0]!.cues;
  expect(cues.before).toBeCloseTo(0.5 + 0.7, 9); // the space before the tag
  expect(cues.after).toBeCloseTo(0.5 + 1.5, 9); // ต, after the tag (raw index 8 would be 0.8; proportional 1.45)
  // a lexicon hit in the display text: the cue on the replaced word lands on its first spoken char (ต, sent index 15)
  const lex = { ต่อ: "ต่อไป" };
  const sentLex = "ข้อความ [calm] ต่อไป";
  const fallback = timed(s, audio(sentLex, timesFor(sentLex, [...sentLex].map((_, i) => i * 0.1))), lex).sequences[0]!.cues;
  expect(fallback.after).toBeCloseTo(0.5 + 1.5, 9); // proportional was 0.5 + (2 * 8) / 11
});

// ---- the CLI wiring: anim build ---------------------------------------------------------------------

async function animBuild(yaml: string, out: string): Promise<{ code: number; stderr: string }> {
  // No credentials on purpose: a cache miss on the ElevenLabs voice fails loudly instead of making a paid call.
  const noCreds = join(work, "no-credentials");
  mkdirSync(noCreds, { recursive: true });
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "build", yaml, "--out", out], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: noCreds },
  });
  const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-3000));
  return { code, stderr };
}

/** A one-sequence project in a temp dir (world: the red-square fixture module). */
function project(name: string, voice: string, narration: string[]): { dir: string; yaml: string } {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(CORE, "test/fixtures/red-square/sequences"), join(dir, "sequences"));
  const yaml = join(dir, "video.yaml");
  writeFileSync(yaml, [
    "meta:", "  title: tags", '  aspect: "16:9"', "  fps: 30", "  lang: th", `  voice: ${voice}`,
    "sequences:", "  - id: s01", "    world: sequences/s01.ts", "    beats:", "      - id: b01",
    '        source: "test fixture (non-confidential)"', "        narration: |",
    ...narration.map((l) => `          ${l}`), "",
  ].join("\n"));
  return { dir, yaml };
}

type Built = TimingPlan & { captions: { start: number; end: number; text: string }[] };

test("captions never contain a tag: anim build with a non-ElevenLabs voice speaks, shows and captions the text without tags", async () => {
  const { dir, yaml } = project("fake-voice", "{ provider: fake, model: fake-tone, voice: tone }", [
    "[casual] ระบบส่งอีเมลแจ้งเตือน{{cue:a}} [dry, a small laugh] ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใคร",
    "ทุกขั้นตอนบันทึกไว้ [warm]",
  ]);
  const out = join(dir, "out");
  expect((await animBuild(yaml, out)).code).toBe(0);
  const t = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as Built;
  expect(t.sentences.map((s) => s.display)).toEqual([
    "ระบบส่งอีเมลแจ้งเตือน ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใคร",
    "ทุกขั้นตอนบันทึกไว้",
  ]);
  expect(t.captions.length).toBeGreaterThan(2);
  for (const c of t.captions) expect(c.text).not.toContain("[");
  const tts = join(dir, "cache/tts");
  const spoken = readdirSync(tts).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(tts, f), "utf8")).ttsText);
  expect(spoken.sort()).toEqual(t.sentences.map((s) => s.display).sort());
}, 60_000);

test("anim build with an ElevenLabs voice: the tag is in the cache key, and cues and caption splits use the tag-aligned char times", async () => {
  const line = "[calm] ระบบส่งอีเมลแจ้งเตือนผ่าน Acme{{cue:mid}} ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใคร";
  const display = "ระบบส่งอีเมลแจ้งเตือนผ่าน Acme ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใคร";
  const sent = `[calm] ${display}`;
  const TAG = 7; // "[calm] "
  const voice = "{ provider: elevenlabs, model: eleven_v4, voice: voice-a, options: { voice_settings: { stability: 0 } } }";
  const { dir, yaml } = project("el-voice", voice, [line]);

  // Seed the cache as ElevenLabs would fill it: alignment over the text sent, tag included (quadratic, far from linear).
  const fake = createFakeProvider();
  const seeder: TtsProvider = {
    name: "elevenlabs",
    async synthesize(text, v) {
      expect(text).toBe(sent);
      const a = await fake.synthesize(text, v);
      const span = 0.08 * [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(text)].length;
      const starts = [...text].map((_, i) => 0.15 + span * (i / text.length) ** 2);
      return { ...a, charTimes: timesFor(text, starts) };
    },
  };
  await synthesizeText(seeder, sent, EL, join(dir, "cache/tts"));
  const entry = JSON.parse(readFileSync(join(dir, "cache/tts", `${cacheKey(EL, sent)}.json`), "utf8")) as { charTimes: CharTime[] };
  const startOf = (displayOffset: number) => entry.charTimes[displayOffset + TAG]!.start;

  const out = join(dir, "out");
  expect((await animBuild(yaml, out)).code).toBe(0); // a cache miss would fail: no credentials
  const t = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as Built;
  const s = t.sentences[0]!;
  expect(s.display).toBe(display);
  const mid = display.indexOf(" ให้");
  expect(t.sequences[0]!.cues.mid! + t.sequences[0]!.start).toBeCloseTo(s.start + startOf(mid), 6);

  const caps = t.captions;
  expect(caps.length).toBeGreaterThan(1);
  let cursor = 0;
  caps.forEach((c, k) => {
    expect(c.text).not.toContain("[");
    const at = display.indexOf(c.text, cursor);
    expect(at).toBeGreaterThanOrEqual(cursor);
    cursor = at + c.text.length;
    if (k > 0) expect(c.start).toBeCloseTo(s.start + startOf(at), 6);
  });
  expect(caps[0]!.start).toBe(s.start);
  expect(caps.at(-1)!.end).toBe(s.end);
}, 60_000);
