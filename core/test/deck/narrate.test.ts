// anim deck narrate (core/src/deck/narration/narrate.ts), offline and free: clip names, sentence times,
// the loudness pass, the failure rules of a run, the listen page, and runs on temporary copies of the narrated fixture
// (core/test/deck/narration/stage.ts) voiced by the fake provider, a tone. Wherever a run could reach a voice, the
// provider is a spy; the tests that give a deck a voice with a key also give an empty credential folder, a provider
// that throws and a fetch that throws, so nothing here can be billed whatever the machine holds.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/audio/probe.ts";
import { FAKE_VOICE, loadNarration, narrationClips, NARRATION_DEFAULTS, type Narration } from "../../src/deck/narration/config.ts";
import {
  audioHash, decodedSeconds, encode, fileName, listenHtml, loudness, makeAll, narrate, OLD_CLIPS, processKey, sentenceTimes,
  sentHash, spokenChars, type NarrateIo, type NarrateOptions, type Processing,
} from "../../src/deck/narration/narrate.ts";
import { clips, type Clip, type Manifest } from "../../src/deck/narration/script.ts";
import { loadDeck } from "../../src/deck/spec.ts";
import { cacheKey, synthesizeText } from "../../src/tts/cache.ts";
import { createFakeProvider } from "../../src/tts/fake.ts";
import type { TtsProvider } from "../../src/tts/types.ts";
import { stageNarrated, type Staged } from "./narration/stage.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url)); // animationTool root
const P: Processing = { ...NARRATION_DEFAULTS.processing };
/** The processing key under the default processing, as clip names have always hashed it. */
const PROCESS_DEFAULT = '{"LUFS":-16,"PEAK_DB":-1.5,"HEAD":0.06,"ENCODE":["-ar","44100","-ac","1","-c:a","libmp3lame","-b:a","128k"],"v":1}';
/** The fixture's main clips, in deck order (the appendix slide pump is voiced only when asked). */
const MAIN = ["welcome/1", "rota/1", "rota/2", "rota/3", "booking/1", "booking/2/0", "booking/2/1", "booking/2/2", "thanks/1"];
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** An empty credential folder for the whole file: no key can be found in it. */
const NO_KEYS = mkdtempSync(join(tmpdir(), "narrate-no-keys-"));
afterAll(() => rmSync(NO_KEYS, { recursive: true, force: true }));
/** A fetch that refuses every request. */
const noFetch = (async () => {
  throw new Error("no request may leave this test");
}) as unknown as typeof fetch;
/** A provider that must never be asked. */
const refuse = (name: TtsProvider["name"]): TtsProvider => ({
  name,
  synthesize: async () => {
    throw new Error("the voice must not be called");
  },
});

/** The fake provider behind a counter of the texts it was asked to say. */
function spy(inner: TtsProvider = createFakeProvider()) {
  const calls: string[] = [];
  const provider: TtsProvider = {
    name: inner.name,
    synthesize: (text, voice) => {
      calls.push(text);
      return inner.synthesize(text, voice);
    },
  };
  return { calls, provider };
}

/** The fake tone with made-up character times (one every 10 ms), as a voice that times its characters gives them. */
const timed = (): TtsProvider => {
  const fake = createFakeProvider();
  return {
    name: "fake",
    synthesize: async (text, voice) => ({ ...(await fake.synthesize(text, voice)), charTimes: [...text].map((char, i) => ({ char, start: i * 0.01, end: i * 0.01 + 0.01 })) }),
  };
};

/** narrate() with its lines collected, the given provider, no keys and no network. */
async function narrateWith(deck: string, opts: NarrateOptions, provider: TtsProvider, extra: Partial<NarrateIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await narrate(deck, opts, { out: (l) => out.push(l), err: (l) => err.push(l), provider, credentialDir: NO_KEYS, fetch: noFetch, ...extra });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const audioOf = (s: Staged) => join(s.dir, "narration/th");
const manifestOf = (s: Staged) => JSON.parse(readFileSync(join(audioOf(s), "manifest.json"), "utf8")) as Manifest;
const manifestText = (s: Staged) => readFileSync(join(audioOf(s), "manifest.json"), "utf8");
async function narrationOf(s: Staged): Promise<{ n: Narration; clips: Clip[] }> {
  const deck = await loadDeck(s.deck);
  const n = loadNarration(deck);
  return { n, clips: narrationClips(deck, n) };
}
/** Replaces `from` (which must be there) in a file of the staged copy. */
function edit(s: Staged, file: string, from: string, to: string) {
  const path = join(s.dir, file);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(from);
  writeFileSync(path, text.replace(from, to));
}

describe("clip names", () => {
  test("the processing key under the default processing is the one clip names have always hashed", () => {
    expect(processKey(P)).toBe(PROCESS_DEFAULT);
    expect(processKey({ ...P, head: 0.1 })).not.toBe(PROCESS_DEFAULT);
  });

  test("a name hashes the cache key of the text sent with the processing key; slide, hold and block lead it", () => {
    const [whole, lead, block] = clips({ v: "Hold 1: [a] หนึ่ง\n\nHold 2: [a] สอง\n(▸ Pick one)\n[b] สาม" }, [{ id: "v", layout: "video" }]);
    expect([whole!.key, lead!.key, block!.key]).toEqual(["v/1", "v/2/0", "v/2/1"]);
    const hash = (tts: string) => createHash("sha256").update(`${cacheKey(FAKE_VOICE, tts)}|${PROCESS_DEFAULT}`).digest("hex").slice(0, 8);
    expect(audioHash(whole!.tts, FAKE_VOICE, P)).toBe(hash(whole!.tts));
    expect(fileName(whole!, FAKE_VOICE, P)).toBe(`v-h1-${hash(whole!.tts)}.mp3`);
    expect(fileName(lead!, FAKE_VOICE, P)).toBe(`v-h2-0-${hash(lead!.tts)}.mp3`);
    expect(fileName(block!, FAKE_VOICE, P)).toBe(`v-h2-1-${hash(block!.tts)}.mp3`);
    // another voice, or other processing, renames the clip
    expect(fileName(whole!, { ...FAKE_VOICE, options: { speed: 1.1 } }, P)).not.toBe(fileName(whole!, FAKE_VOICE, P));
    expect(fileName(whole!, FAKE_VOICE, { ...P, lufs: -14 })).not.toBe(fileName(whole!, FAKE_VOICE, P));
  });

  test("only the text sent counts: the lexicon renames the clips it changes, and no other", () => {
    const lx = { GardenBoard: "การ์เดนบอร์ด", kWh: "กิโลวัตต์ชั่วโมง" };
    const text = { x: "Hold 1: [calm] เลือกช่วงที่ว่าง\n\nHold 2: [warm] จองใน GardenBoard ครับ" };
    const [plain1, plain2] = clips(text, [{ id: "x" }]);
    const [lex1, lex2] = clips(text, [{ id: "x" }], lx);
    expect(fileName(lex1!, FAKE_VOICE, P)).toBe(fileName(plain1!, FAKE_VOICE, P));
    expect(fileName(lex2!, FAKE_VOICE, P)).not.toBe(fileName(plain2!, FAKE_VOICE, P));
  });
});

describe("sentence times", () => {
  test("a voice that times its characters: a sentence begins where its tag sits in what was sent, after the lead-in; the script's wording is kept", () => {
    const lx = { GardenBoard: "การ์เดนบอร์ด" };
    const script = { x: "Hold 1: [warm] จองใน GardenBoard ครับ [calm] เลือกช่วงที่ว่าง" };
    const [c] = clips(script, [{ id: "x" }], lx);
    expect(c!.tts).toBe("[warm] จองใน การ์เดนบอร์ด ครับ [calm] เลือกช่วงที่ว่าง");
    // fake times: each character 0.1 s after the one before it
    const charTimes = [...c!.tts].map((char, i) => ({ char, start: i * 0.1, end: i * 0.1 + 0.1 }));
    const at = c!.tts.indexOf("[calm]");
    expect(sentenceTimes(c!, { ttsText: c!.tts, charTimes, duration: c!.tts.length * 0.1 }, 0.06)).toEqual({
      sentences: [{ t: 0.06, text: "จองใน GardenBoard ครับ" }, { t: r3(0.06 + at * 0.1), text: "เลือกช่วงที่ว่าง" }],
      estimated: false,
    });
    // speech made from the script's own words (the lexicon not applied) is refused
    const written = clips(script, [{ id: "x" }])[0]!.tts;
    expect(() => sentenceTimes(c!, { ttsText: written, charTimes, duration: 9 }, 0.06)).toThrow(/made from a different text/);
    expect(() => sentenceTimes(c!, { ttsText: c!.tts, charTimes: charTimes.slice(1), duration: 9 }, 0.06)).toThrow(/character times do not line up/);
  });

  test("without character times each start is the sentence's share of the spoken characters, and is marked estimated", () => {
    expect(spokenChars("[warm] ab c\n[calm] d")).toBe(4);
    const [c] = clips({ x: "Hold 1: [a] กขค [b] งจฉชซ" }, [{ id: "x" }]);
    // 3 of the 8 spoken characters come before the second sentence
    expect(sentenceTimes(c!, { ttsText: c!.tts, duration: 4 }, 0.06)).toEqual({
      sentences: [{ t: 0.06, text: "กขค" }, { t: 1.56, text: "งจฉชซ" }],
      estimated: true,
    });
  });
});

describe("makeAll", () => {
  const clip = (key: string): Clip => ({ key, slide: key.split("/")[0]!, hold: 1, tts: `[a] ${key}`, sentences: [key] });
  const list = ["a/1", "a/2", "b/1", "c/1", "c/2", "d/1"].map(clip);

  test("a clip whose make step throws is listed as failed, and every other clip is still made", async () => {
    const made: string[] = [];
    const r = await makeAll(list, async (c) => c.key, async (c, a) => {
      if (c.key === "a/2") throw new Error("a/2: times out of step");
      if (c.key === "c/1") throw new Error("encoder failed");
      return a;
    }, (_c, m) => made.push(m));
    expect(made.sort()).toEqual(["a/1", "b/1", "c/2", "d/1"]);
    // in list order, with the clip's own key taken off the front of its message
    expect(r.failed).toEqual([{ key: "a/2", message: "times out of step" }, { key: "c/1", message: "encoder failed" }]);
    expect(r.stopped).toBeUndefined();
  });

  test("a voice that throws stops the run: the clip in flight finishes, no further clip is started", async () => {
    const asked: string[] = [];
    const api = new Error("refused by the voice");
    const r = await makeAll(list, async (c) => {
      asked.push(c.key);
      if (c.key === "a/2") throw api;
      await Bun.sleep(20);
      return c.key;
    }, async (_c, a) => a, () => {});
    expect(asked).toEqual(["a/1", "a/2"]);
    expect(r.stopped).toEqual({ error: api });
    expect(r.failed).toEqual([]);
  });
});

test("the listen page: every clip in order, escaped, in the script's language, with the voice settings and no voice id", () => {
  const m: Manifest = {
    "a/1": { file: "a-h1-0123abcd.mp3", duration: 2.5, sentences: [{ t: 0.06, text: "<b>&\"" }], timing: "estimated" },
    "b/2/1": { file: "b-h2-1-89abcdef.mp3", duration: 1.25, cue: "Pick <one>", sentences: [{ t: 0.06, text: "สาม" }] },
  };
  const voice = { provider: "elevenlabs" as const, model: "model-one", voice: "kept-out-of-the-page", options: { voice_settings: { stability: 0.5 } } };
  const html = listenHtml(m, { lang: "th", voice, processing: P });
  expect(html).toContain('<html lang="th">');
  expect(html).toContain("2 clips");
  expect(html.indexOf('src="a-h1-0123abcd.mp3"')).toBeLessThan(html.indexOf('src="b-h2-1-89abcdef.mp3"'));
  expect(html).toContain("&lt;b&gt;&amp;&quot;");
  expect(html).toContain("waits for: Pick &lt;one&gt;");
  expect(html).toContain("sentence starts estimated");
  expect(html).toContain("model model-one");
  expect(html).toContain("stability");
  expect(html).toContain("-16 LUFS");
  expect(html).not.toContain("kept-out-of-the-page");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("other voice or processing settings");
  // a clip kept from other settings is marked, and the page says the settings above are not its own
  const marked = listenHtml(m, { lang: "th", voice, processing: P, older: new Set(["b/2/1"]) });
  expect(marked).toContain("The 1 clip marked below is an exception");
  expect(marked.match(/made with other voice or processing settings/g)).toHaveLength(1);
  expect(marked.indexOf("made with other voice or processing settings")).toBeGreaterThan(marked.indexOf("<code>b/2/1</code>"));
});

describe("loudness", () => {
  const dir = mkdtempSync(join(tmpdir(), "narrate-loudness-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("the fake tone is measured, and encode sets it to the target with the head in front", async () => {
    const wav = join(dir, "tone.wav");
    writeFileSync(wav, (await createFakeProvider().synthesize("กขคงจฉชซฌญ", FAKE_VOICE)).audio);
    const mp3 = join(dir, "tone.mp3");
    const level = await encode(wav, mp3, P);
    expect(Math.abs(level.out - P.lufs)).toBeLessThanOrEqual(0.3);
    const out = await loudness(mp3, P);
    expect(Math.abs(out.i - P.lufs)).toBeLessThanOrEqual(0.3);
    const seconds = Number((await run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav])).stdout);
    expect(Math.abs((await decodedSeconds(mp3)) - (seconds + P.head))).toBeLessThanOrEqual(0.01);
  }, 30_000);

  test("silence has no loudness reading", async () => {
    const wav = join(dir, "silence.wav");
    await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", "1", wav]);
    await expect(loudness(wav, P)).rejects.toThrow(/no measurable loudness/);
  }, 30_000);
});

describe("a run on the narrated fixture", () => {
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());

  test("a dry run sends nothing, writes nothing, and counts every main clip as new", async () => {
    const v = spy();
    const r = await narrateWith(s.deck, { dryRun: true }, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toEqual([]);
    expect(existsSync(join(s.dir, "narration"))).toBe(false);
    expect(existsSync(join(s.dir, "cache"))).toBe(false);
    expect(r.out).toContain("script: 10 clips on 5 slides");
    for (const key of MAIN) expect(r.out).toMatch(new RegExp(`^${key} +\\d+ chars  NEW · no entry$`, "m"));
    expect(r.out).not.toMatch(/^pump\//m);
    expect(r.out).toContain("main: 4 slides, 9 clips");
    expect(r.out).toContain("to send to the voice (fake): 9 clips");
    expect(r.out).toContain("from the speech cache: 0; approved takes kept: 0");
    expect(r.out).toContain("old clips: 0 mp3");
    expect(r.out).toContain("lexicon: 2 terms, swapping a word in 1 clip of this run");
  }, 30_000);

  test("a run voices the main slides: hash-named mp3s, a manifest in deck order, estimated starts flagged once, a listen page", async () => {
    const v = spy();
    const r = await narrateWith(s.deck, {}, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(9);
    const m = manifestOf(s);
    expect(Object.keys(m)).toEqual(MAIN);
    const { n, clips: all } = await narrationOf(s);
    for (const c of all.filter((c) => MAIN.includes(c.key))) {
      const e = m[c.key]!;
      expect(e.file).toBe(fileName(c, n.voice, n.processing));
      expect(existsSync(join(audioOf(s), e.file))).toBe(true);
      expect(e.timing).toBe("estimated");
      expect(e.sentences.map((x) => x.text)).toEqual(c.sentences);
      expect(e.sentences[0]!.t).toBe(0.06);
      expect(e.cue).toBe(c.cue);
    }
    expect(m["booking/2/1"]!.cue).toBe("Pick a free slot");
    expect(m["booking/2/2"]!.cue).toBe("The board shows it at once");
    const welcome = join(audioOf(s), m["welcome/1"]!.file);
    expect(m["welcome/1"]!.duration).toBeCloseTo(await decodedSeconds(welcome), 3);
    expect(Math.abs((await loudness(welcome, P)).i - P.lufs)).toBeLessThanOrEqual(0.5);
    // one warning about the estimated starts, however many clips have them
    const warnings = r.err.split("\n").filter((l) => l.includes("warning"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("the fake voice gives no character times");
    const html = readFileSync(join(audioOf(s), "listen.html"), "utf8");
    expect(html).toContain('<html lang="th">');
    for (const key of MAIN) expect(html).toContain(`src="${m[key]!.file}"`);
  }, 60_000);

  test("a rerun with the speech cache gone sends nothing: every clip is an approved take", async () => {
    rmSync(join(s.dir, "cache"), { recursive: true, force: true });
    const before = manifestText(s);
    const dry = await narrateWith(s.deck, { dryRun: true }, refuse("fake"));
    expect(dry.code).toBe(0);
    for (const key of MAIN) expect(dry.out).toMatch(new RegExp(`^${key} +\\d+ chars  kept: approved take$`, "m"));
    expect(dry.out).toContain("to send to the voice (fake): 0 clips, 0 characters; from the speech cache: 0; approved takes kept: 9");
    const r = await narrateWith(s.deck, {}, refuse("fake"));
    expect(r.code).toBe(0);
    expect(r.out.match(/kept \(approved take\)/g)).toHaveLength(9);
    expect(manifestText(s)).toBe(before);
  }, 30_000);

  test("--slide voices only those slides and keeps every other slide's entry; the appendix is voiced when asked", async () => {
    const before = manifestOf(s);
    const v = spy();
    const r = await narrateWith(s.deck, { slides: ["pump"] }, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(1);
    const m = manifestOf(s);
    expect(Object.keys(m)).toEqual([...MAIN, "pump/1"]);
    for (const key of MAIN) expect(m[key]).toEqual(before[key]!);
  }, 30_000);

  test("a new spelling that the lexicon turns into the same words sent keeps the take, and the manifest shows the new spelling", async () => {
    const lexicon = join(s.dir, "narration-lexicon.yaml");
    const lexiconBefore = readFileSync(lexicon, "utf8");
    const notes = join(s.dir, "notes.th.yaml");
    const notesBefore = readFileSync(notes, "utf8");
    // a second written form of the app's name, sent to the voice as the same Thai word
    writeFileSync(lexicon, `${lexiconBefore.trimEnd()}\nGarden Board:\n  say: การ์เดนบอร์ด\n  why: the app's name written as two words\n`);
    try {
      const before = manifestOf(s)["booking/1"]!;
      expect(before.sentences.map((x) => x.text)).toEqual(["มาดูการจองใน GardenBoard ครับ"]);
      const respelt = { ...before, sentences: [{ t: before.sentences[0]!.t, text: "มาดูการจองใน Garden Board ครับ" }] };

      // voiced in this run: kept as an approved take, nothing sent, same file and times, the new wording
      edit(s, "notes.th.yaml", "มาดูการจองใน GardenBoard ครับ", "มาดูการจองใน Garden Board ครับ");
      const inRun = await narrateWith(s.deck, { slides: ["booking"] }, refuse("fake"));
      expect(inRun.code).toBe(0);
      expect(inRun.out).toMatch(/^booking\/1 .*kept \(approved take\)$/m);
      expect(manifestOf(s)["booking/1"]).toEqual(respelt);

      // outside the run: the entry carried over by a run of another slide takes the wording of today too
      edit(s, "notes.th.yaml", "มาดูการจองใน Garden Board ครับ", "มาดูการจองใน GardenBoard ครับ");
      const outside = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
      expect(outside.code).toBe(0);
      expect(manifestOf(s)["booking/1"]).toEqual(before);
    } finally {
      writeFileSync(lexicon, lexiconBefore);
      writeFileSync(notes, notesBefore);
    }
  }, 30_000);

  test("changed words: the entry goes even outside the run, its mp3 moves to cache/narration-old, and no old take is kept", async () => {
    edit(s, "notes.th.yaml", "ขอบคุณที่ฟังครับ", "ขอบคุณทุกคนครับ");
    const before = manifestText(s);
    const oldFile = manifestOf(s)["thanks/1"]!.file;
    const oldDir = join(s.dir, OLD_CLIPS);

    // the dry run says what a run would drop and move, and changes nothing
    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    // one clip: the line speaks of it in the singular
    expect(dry.out).toContain("stale outside this run: thanks/1: audio for an older text (or an entry that does not say which); a run drops its entry, and it is silent until voiced (--slide thanks)");
    expect(dry.out).toContain("old clips: 1 mp3");
    expect(manifestText(s)).toBe(before);
    expect(existsSync(oldDir)).toBe(false);

    // a run of another slide drops the stale entry and moves its mp3; nothing is sent (welcome is an approved take)
    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    const m = manifestOf(s);
    expect(m["thanks/1"]).toBeUndefined();
    expect(Object.keys(m)).toHaveLength(9);
    expect(existsSync(join(audioOf(s), oldFile))).toBe(false);
    expect(existsSync(join(oldDir, oldFile))).toBe(true);
    expect(r.err).toContain("thanks/1");
    expect(r.err).toContain("--slide thanks");

    // voiced again, the hold gets a new clip of its own
    const v = spy();
    expect((await narrateWith(s.deck, { slides: ["thanks"] }, v.provider)).code).toBe(0);
    expect(v.calls).toHaveLength(1);
    expect(manifestOf(s)["thanks/1"]!.file).not.toBe(oldFile);
    expect(Object.keys(manifestOf(s))).toEqual([...MAIN, "pump/1"]);
  }, 60_000);
});

describe("runs that stop or fail", () => {
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());

  test("an unknown slide id: exit 2, nothing written", async () => {
    const r = await narrateWith(s.deck, { slides: ["welcome", "nope"] }, refuse("fake"));
    expect(r.code).toBe(2);
    expect(r.err).toContain("no slide with the id");
    expect(r.err).toContain("nope");
    expect(existsSync(join(s.dir, "narration"))).toBe(false);
  });

  test("a spoken line with no tag stops every run, a dry run too, with exit 1 and nothing sent", async () => {
    edit(s, "notes.th.yaml", "[calm] มาดูว่าเราแบ่งกันยังไง", "มาดูว่าเราแบ่งกันยังไง");
    try {
      for (const opts of [{ dryRun: true }, {}, { slides: ["thanks"] }]) {
        const r = await narrateWith(s.deck, opts, refuse("fake"));
        expect(r.code).toBe(1);
        expect(r.err).toContain("anim deck narrate: error: welcome Hold 1: this line has no [tag] in front");
        expect(r.err).toContain("anim deck narrate: the script check found 1 error: nothing is voiced while it stands, --dry-run included (anim deck script-check lists it too)");
        expect(r.out).toBe("");
      }
      expect(existsSync(join(s.dir, "narration"))).toBe(false);
    } finally {
      edit(s, "notes.th.yaml", "มาดูว่าเราแบ่งกันยังไง", "[calm] มาดูว่าเราแบ่งกันยังไง");
    }
  });

  test("no key: a voice with something to send stops before anything is made, naming the missing credential", async () => {
    edit(s, "deck.yaml", "voice: voice.yaml", "voice: { provider: elevenlabs, model: test-model, voice: test-voice }");
    try {
      const r = await narrateWith(s.deck, {}, refuse("elevenlabs"));
      expect(r.code).toBe(2);
      expect(r.err).toContain(join(NO_KEYS, ".elevenlabs"));
      expect(r.err).toContain("ANIMTOOL_CREDENTIAL_DIR");
      expect(r.err).toContain("Nothing was made");
      expect(existsSync(join(s.dir, "narration"))).toBe(false);
      expect(existsSync(join(s.dir, "cache"))).toBe(false);
      // a dry run needs no key
      const dry = await narrateWith(s.deck, { dryRun: true }, refuse("elevenlabs"));
      expect(dry.code).toBe(0);
      expect(dry.out).toContain("to send to the voice (elevenlabs): 9 clips");
      // nor can the quota be read without one
      const quota = await narrateWith(s.deck, { quota: true }, refuse("elevenlabs"));
      expect(quota.code).toBe(2);
      expect(quota.err).toContain(".elevenlabs");
    } finally {
      edit(s, "deck.yaml", "voice: { provider: elevenlabs, model: test-model, voice: test-voice }", "voice: voice.yaml");
    }
    const fake = await narrateWith(s.deck, { quota: true }, refuse("fake"));
    expect(fake.code).toBe(2);
    expect(fake.err).toContain("--quota reads an ElevenLabs account, and this deck's voice is fake");
  });

  test("no key for a voice without an account read (gemini): the same stop, naming that voice's key file", async () => {
    edit(s, "deck.yaml", "voice: voice.yaml", "voice: { provider: gemini, model: test-model, voice: test-voice }");
    try {
      const r = await narrateWith(s.deck, {}, refuse("gemini"));
      expect(r.code).toBe(2);
      expect(r.err).toContain("the gemini voice needs its key to voice 9 clips");
      expect(r.err).toContain(join(NO_KEYS, ".gemini-key"));
      expect(r.err).toContain("Nothing was made");
      expect(existsSync(join(s.dir, "narration"))).toBe(false);
      expect(existsSync(join(s.dir, "cache"))).toBe(false);
    } finally {
      edit(s, "deck.yaml", "voice: { provider: gemini, model: test-model, voice: test-voice }", "voice: voice.yaml");
    }
  });

  test("a clip whose speech fails a check gets no entry (exit 1); an error from the voice stops the run (exit 2) and keeps current entries", async () => {
    // an empty list of character times for one hold: that clip's check fails once its speech is back
    const fake = createFakeProvider();
    const badTimes: TtsProvider = {
      name: "fake",
      synthesize: async (text, voice) => ({ ...(await fake.synthesize(text, voice)), ...(text.includes("ขอบคุณ") ? { charTimes: [] } : {}) }),
    };
    const failed = await narrateWith(s.deck, { slides: ["welcome", "thanks"] }, badTimes);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain("thanks/1: the voice's character times do not line up with the text sent");
    expect(Object.keys(manifestOf(s))).toEqual(["welcome/1"]);

    const broken: TtsProvider = { name: "fake", synthesize: async () => { throw new Error("HTTP 401 from the voice"); } };
    const stopped = await narrateWith(s.deck, { slides: ["rota"] }, broken);
    expect(stopped.code).toBe(2);
    expect(stopped.err).toContain("stopped: HTTP 401 from the voice");
    expect(Object.keys(manifestOf(s))).toEqual(["welcome/1"]);
  }, 60_000);

  test("a manifest that is not a JSON object of clips stops every run with exit 2 and is left as it is; an entry that is not an object is stale", async () => {
    const path = join(audioOf(s), "manifest.json");
    mkdirSync(audioOf(s), { recursive: true });
    const saved = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    try {
      for (const [text, says] of [["{ not json", "is not valid JSON"], ["null", "it holds null"], ["[]", "it holds a list"], ["7", "it holds a number"]] as const) {
        writeFileSync(path, text);
        for (const opts of [{ dryRun: true }, { slides: ["welcome"] }]) {
          const r = await narrateWith(s.deck, opts, refuse("fake"));
          expect(r.code).toBe(2);
          expect(r.err).toContain(says);
          expect(r.err).toContain("restore it from git, or move it aside and run --dry-run first");
          expect(readFileSync(path, "utf8")).toBe(text);
        }
      }
      // rota/1 has no mp3 (its run was stopped): its entry is out of date; welcome/1's mp3 is here: its entry is rebuilt
      writeFileSync(path, JSON.stringify({ "welcome/1": null, "rota/1": [] }));
      const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome", "rota"] }, refuse("fake"));
      expect(dry.code).toBe(0);
      expect(dry.out).toMatch(/^rota\/1 +\d+ chars  NEW · entry out of date$/m);
      expect(dry.out).toMatch(/^welcome\/1 +\d+ chars  kept: mp3 found, entry to rebuild$/m);
    } finally {
      if (saved === undefined) rmSync(path, { force: true });
      else writeFileSync(path, saved);
    }
  }, 30_000);
});

describe("the script check gates every run, and only its errors stop one", () => {
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());

  test("a rounded figure: one warning naming the hold, and the run voices every clip", async () => {
    // the slide's own notes give 38 plots, the script says 40 (rounded on purpose): figures differ, nothing is wrong
    edit(s, "deck.yaml", "Hold 1: Welcome. Our 40 plots", "Hold 1: Welcome. Our 38 plots");
    const warned = (err: string) => err.split("\n").filter((l) => l.startsWith("anim deck narrate: warning: welcome"));
    const dry = await narrateWith(s.deck, { dryRun: true }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("checked: 0 errors, 1 warning");
    expect(warned(dry.err)).toEqual(["anim deck narrate: warning: welcome Hold 1: figures or ids differ from the slide's own notes: those notes have 38, the script does not; the script has 40, those notes do not (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)"]);
    const v = spy();
    const r = await narrateWith(s.deck, {}, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(MAIN.length);
    expect(warned(r.err)).toHaveLength(1);
    expect(Object.keys(manifestOf(s))).toEqual(MAIN);
  }, 60_000);

  test("a slide that loses a press: exit 1 before anything is sent, a dry run too", async () => {
    // rota loses an item (build: each): two holds, and the script's Hold 3 lands nowhere
    edit(s, "deck.yaml", "      - The board by the gate shows this week\n", "");
    try {
      for (const opts of [{ dryRun: true }, { slides: ["welcome"] }]) {
        const r = await narrateWith(s.deck, opts, refuse("fake"));
        expect(r.code).toBe(1);
        expect(r.err).toContain("anim deck narrate: error: rota Hold 3: the slide has 2 holds, so no key press ever lands on this paragraph");
      }
    } finally {
      edit(s, "deck.yaml", "    items:\n      - Every plot has its own watering slot\n      - The slots move on by one each week\n", "    items:\n      - Every plot has its own watering slot\n      - The slots move on by one each week\n      - The board by the gate shows this week\n");
    }
  }, 30_000);

  test("a hold more than the slide has: exit 1 before anything is sent, a dry run too", async () => {
    // rota has three holds (build: each, three items); the script gains a fourth
    edit(s, "notes.th.yaml", "ไว้แล้ว\n\n  ห้ามพูด:", "ไว้แล้ว\n\n  Hold 4 (extra): [calm] ข้อนี้ไม่มีบนสไลด์\n\n  ห้ามพูด:");
    try {
      for (const opts of [{ dryRun: true }, { slides: ["thanks"] }]) {
        const r = await narrateWith(s.deck, opts, refuse("fake"));
        expect(r.code).toBe(1);
        expect(r.err).toContain("anim deck narrate: error: rota Hold 4: the slide has 3 holds, so no key press ever lands on this paragraph");
        expect(r.err).toContain("the script check found 1 error");
      }
    } finally {
      edit(s, "notes.th.yaml", "Hold 4 (extra): [calm] ข้อนี้ไม่มีบนสไลด์\n\n  ", "");
    }
  }, 30_000);

  test("a slide with no script stops only a run that takes it in; outside the run it is a warning, and any other error still stops", async () => {
    const THANKS = "thanks: |-\n  Hold 1: [warm] ขอบคุณที่ฟังครับ\n\n";
    const PUMP = "\n\npump: |-\n  Hold 1: [plain] ปั๊มน้ำข้างแปลง B-12 ใช้ไฟราว 40 kWh ต่อเดือน\n\n  อ้างอิง: บิลค่าไฟของเดือนที่แล้ว\n\n  ห้ามพูด: ชื่อคนที่ดูแลปั๊ม\n";
    const warned = (slide: string) =>
      `anim deck narrate: warning: ${slide}: no script: notes.th.yaml has no entry for this slide (outside this run, so it stops nothing; the slide has no clips until it has a script, and a run moves any mp3 of it to ${OLD_CLIPS})`;
    const stopped = "anim deck narrate: the script check found 1 error: nothing is voiced while it stands, --dry-run included (anim deck script-check lists it too)";

    // both slides voiced first (approved takes when an earlier test has voiced them already: nothing is made then)
    expect((await narrateWith(s.deck, { slides: ["welcome", "thanks"] }, createFakeProvider())).code).toBe(0);

    // a main slide's script gone: a --slide run of another slide goes on, a run of that slide stops
    edit(s, "notes.th.yaml", THANKS, "");
    try {
      const other = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
      expect(other.code).toBe(0);
      expect(other.err.split("\n")).toContain(warned("thanks"));
      expect(other.out).toContain("checked: 0 errors");
      for (const opts of [{ dryRun: true, slides: ["thanks"] }, { dryRun: true }]) {
        const own = await narrateWith(s.deck, opts, refuse("fake"));
        expect(own.code).toBe(1);
        expect(own.err).toContain("anim deck narrate: error: thanks: no script: notes.th.yaml has no entry for this slide");
        expect(own.err).toContain(stopped);
        expect(own.out).toBe("");
      }
      // any other error stops the same --slide run that the missing script lets through
      edit(s, "notes.th.yaml", "[calm] มาดูว่าเราแบ่งกันยังไง", "มาดูว่าเราแบ่งกันยังไง");
      try {
        const broken = await narrateWith(s.deck, { dryRun: true, slides: ["rota"] }, refuse("fake"));
        expect(broken.code).toBe(1);
        expect(broken.err).toContain("anim deck narrate: error: welcome Hold 1: this line has no [tag] in front");
        expect(broken.err.split("\n")).toContain(warned("thanks"));
        expect(broken.err).toContain(stopped);
      } finally {
        edit(s, "notes.th.yaml", "มาดูว่าเราแบ่งกันยังไง", "[calm] มาดูว่าเราแบ่งกันยังไง");
      }
      // a real run of another slide: nothing sent, and the slide with no script loses its entry and its mp3 moves aside
      const thanksFile = manifestOf(s)["thanks/1"]!.file;
      const real = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
      expect(real.code).toBe(0);
      expect(manifestOf(s)["thanks/1"]).toBeUndefined();
      expect(existsSync(join(audioOf(s), thanksFile))).toBe(false);
      expect(existsSync(join(s.dir, OLD_CLIPS, thanksFile))).toBe(true);
    } finally {
      edit(s, "notes.th.yaml", "\n\npump: |-", `\n\n${THANKS}pump: |-`);
    }

    // the appendix slide's script gone: a plain run leaves the appendix out, --all takes it in
    edit(s, "notes.th.yaml", PUMP, "\n");
    try {
      const plain = await narrateWith(s.deck, { dryRun: true }, refuse("fake"));
      expect(plain.code).toBe(0);
      expect(plain.err.split("\n")).toContain(warned("pump"));
      const all = await narrateWith(s.deck, { dryRun: true, all: true }, refuse("fake"));
      expect(all.code).toBe(1);
      expect(all.err).toContain("anim deck narrate: error: pump: no script");
    } finally {
      edit(s, "notes.th.yaml", "ขอบคุณที่ฟังครับ\n", `ขอบคุณที่ฟังครับ${PUMP}`);
    }
    expect(readFileSync(join(s.dir, "notes.th.yaml"), "utf8")).toBe(readFileSync(join(ROOT, "core/test/fixtures/deck/narrated/notes.th.yaml"), "utf8"));
  }, 60_000);
});

describe("the owner's rewrite comes before any real audio", () => {
  // The fixture's script carries the owner-rewrite line; this staged copy has it taken out. Every voice here other
  // than fake is behind a provider that throws, an empty credential folder and a fetch that throws.
  const LINE = "# owner-rewrite: 2026-02-03\n";
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
    edit(s, "notes.th.yaml", LINE, "");
  });
  afterAll(() => s?.dispose());
  /** Runs `body` with the deck's voice set inline to `provider`. */
  async function withVoice(provider: "elevenlabs" | "gemini", body: () => Promise<void>) {
    const inline = `voice: { provider: ${provider}, model: test-model, voice: test-voice }`;
    edit(s, "deck.yaml", "voice: voice.yaml", inline);
    try {
      await body();
    } finally {
      edit(s, "deck.yaml", inline, "voice: voice.yaml");
    }
  }

  test("a voice other than fake with no owner-rewrite line is refused with exit 1, before a key is read or anything is sent", async () => {
    for (const provider of ["elevenlabs", "gemini"] as const) {
      await withVoice(provider, async () => {
        for (const opts of [{}, { slides: ["welcome"] }, { all: true }]) {
          // with no key in the credential folder, a key read would end in exit 2 and name the key file
          const r = await narrateWith(s.deck, opts, refuse(provider));
          expect(r.code).toBe(1);
          expect(r.err).toContain(`anim deck narrate: refused: the ${provider} voice makes real audio, and the header of ${join(s.dir, "notes.th.yaml")} has no owner-rewrite line`);
          expect(r.err).toContain('add the line "# owner-rewrite: <YYYY-MM-DD>"');
          expect(r.err).not.toContain("needs its key");
          expect(existsSync(join(s.dir, "narration"))).toBe(false);
          expect(existsSync(join(s.dir, "cache"))).toBe(false);
        }
      });
    }
  });

  test("the gate reads the deck's voice, not the provider's name: an elevenlabs deck behind a fake-named spy is refused", async () => {
    await withVoice("elevenlabs", async () => {
      const v = spy();
      expect(v.provider.name).toBe("fake");
      // were the gate to read the provider's name, the run would pass it and stop at the missing key with exit 2
      const r = await narrateWith(s.deck, {}, v.provider);
      expect(r.code).toBe(1);
      expect(r.err).toContain("anim deck narrate: refused: the elevenlabs voice makes real audio");
      expect(v.calls).toEqual([]);
      expect(existsSync(join(s.dir, "narration"))).toBe(false);
    });
  });

  test("a dry run says in one line that a real run would refuse, and still prints its counts with exit 0", async () => {
    await withVoice("elevenlabs", async () => {
      const r = await narrateWith(s.deck, { dryRun: true }, refuse("elevenlabs"));
      expect(r.code).toBe(0);
      expect(r.out).toContain("main: 4 slides, 9 clips");
      expect(r.out).toContain("to send to the voice (elevenlabs): 9 clips");
      const lines = r.out.split("\n").filter((l) => l.includes("owner-rewrite"));
      expect(lines).toEqual([`owner-rewrite: the header of ${join(s.dir, "notes.th.yaml")} has no owner-rewrite line, so a real run with the elevenlabs voice would refuse (add "# owner-rewrite: <YYYY-MM-DD>" to its header once the owner's rewrite is done)`]);
    });
  });

  test("a line that does not count is named: a date that is not one, or a line below the first entry", async () => {
    await withVoice("gemini", async () => {
      const notes = join(s.dir, "notes.th.yaml");
      const before = readFileSync(notes, "utf8");
      try {
        writeFileSync(notes, `# owner-rewrite: <date>\n${before}`);
        const placeholder = await narrateWith(s.deck, {}, refuse("gemini"));
        expect(placeholder.code).toBe(1);
        expect(placeholder.err).toContain('does not count: it gives "<date>", which is not a date (YYYY-MM-DD)');
        writeFileSync(notes, `${before.trimEnd()}\n${LINE}`);
        const below = await narrateWith(s.deck, {}, refuse("gemini"));
        expect(below.code).toBe(1);
        expect(below.err).toContain("does not count: it stands below the first entry, and only the header counts");
      } finally {
        writeFileSync(notes, before);
      }
    });
  });

  test("--force lifts this gate alone: the run goes on to its key, and a script error still stops it", async () => {
    await withVoice("gemini", async () => {
      const r = await narrateWith(s.deck, { force: true }, refuse("gemini"));
      expect(r.code).toBe(2);
      expect(r.err).toContain("the gemini voice needs its key to voice 9 clips");
      expect(r.err).not.toContain("refused");
      const dry = await narrateWith(s.deck, { dryRun: true, force: true }, refuse("gemini"));
      expect(dry.code).toBe(0);
      expect(dry.out).toContain("; --force lets a real run with the gemini voice go ahead");
      edit(s, "notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "ขอบคุณที่ฟังครับ");
      try {
        const broken = await narrateWith(s.deck, { force: true }, refuse("gemini"));
        expect(broken.code).toBe(1);
        expect(broken.err).toContain("anim deck narrate: error: thanks Hold 1: this line has no [tag] in front");
        expect(broken.err).not.toContain("needs its key");
      } finally {
        edit(s, "notes.th.yaml", "ขอบคุณที่ฟังครับ", "[warm] ขอบคุณที่ฟังครับ");
      }
    });
  });

  test("the fake voice needs no line: its tone tries the mechanics, it is not audio of it", async () => {
    expect(readFileSync(join(s.dir, "notes.th.yaml"), "utf8")).not.toContain("owner-rewrite:");
    const v = spy();
    const r = await narrateWith(s.deck, { slides: ["welcome"] }, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(1);
    expect(r.err).not.toContain("owner-rewrite");
    const dry = await narrateWith(s.deck, { dryRun: true }, refuse("fake"));
    expect(dry.out).not.toContain("owner-rewrite");
  }, 30_000);
});

describe("an mp3 in the audio folder with no manifest entry (a manifest lost or merged, a run cut short)", () => {
  // Nothing but the clip's words, voice and processing of today give an mp3 that name, so it is the clip's take: it
  // is kept, never sent again, never moved aside, and its entry is rebuilt.
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());
  const oldDir = () => join(s.dir, OLD_CLIPS);
  const forget = (o: { cache: boolean }) => {
    rmSync(join(audioOf(s), "manifest.json"));
    if (o.cache) rmSync(join(s.dir, "cache"), { recursive: true, force: true });
  };

  test("in the run: nothing is sent, the mp3 stays, its entry is rebuilt, and the dry run counts nothing to send", async () => {
    const v = spy();
    expect((await narrateWith(s.deck, { slides: ["welcome"] }, v.provider)).code).toBe(0);
    expect(v.calls).toHaveLength(1);
    const made = manifestOf(s)["welcome/1"]!;
    forget({ cache: true });

    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toMatch(/^welcome\/1 +\d+ chars  kept: mp3 found, entry to rebuild$/m);
    expect(dry.out).toContain("to send to the voice (fake): 0 clips, 0 characters; from the speech cache: 0; approved takes kept: 0; entries rebuilt from their mp3: 1");
    expect(dry.out).toContain("old clips: 0 mp3");

    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^welcome\/1 .*kept \(mp3 found, entry rebuilt\)$/m);
    expect(r.err).toContain("1 clip had an mp3");
    expect(r.err).toContain("sentence starts estimated from the mp3's length for welcome/1");
    expect(existsSync(join(audioOf(s), made.file))).toBe(true);
    expect(existsSync(oldDir())).toBe(false);
    const e = manifestOf(s)["welcome/1"]!;
    expect([e.file, e.duration, e.timing]).toEqual([made.file, made.duration, "estimated"]);
    expect(e.sentences.map((x) => x.text)).toEqual(made.sentences.map((x) => x.text));
    // the starts are shares of the mp3's length less the lead-in, which is within 10 ms of the speech's own length
    e.sentences.forEach((x, i) => expect(Math.abs(x.t - made.sentences[i]!.t)).toBeLessThanOrEqual(0.02));

    // from now on it is an approved take like any other
    const again = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/^welcome\/1 .*kept \(approved take\)$/m);
  }, 60_000);

  test("outside the run: every other slide's mp3 stays and gets its entry back, and a run of those slides sends nothing", async () => {
    const v = spy();
    expect((await narrateWith(s.deck, {}, v.provider)).code).toBe(0);
    expect(v.calls).toHaveLength(MAIN.length - 1); // welcome is an approved take
    const before = manifestOf(s);
    forget({ cache: true });

    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["thanks"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toContain(`outside this run, entries rebuilt from their mp3: ${MAIN.filter((k) => k !== "thanks/1").join(", ")}`);
    expect(dry.out).toContain("old clips: 0 mp3");

    const r = await narrateWith(s.deck, { slides: ["thanks"] }, refuse("fake"));
    expect(r.code).toBe(0);
    expect(r.err).toContain(`${MAIN.length} clips had an mp3`);
    expect(existsSync(oldDir())).toBe(false);
    const m = manifestOf(s);
    expect(Object.keys(m)).toEqual(MAIN);
    for (const key of MAIN) {
      expect(m[key]!.file).toBe(before[key]!.file);
      expect(existsSync(join(audioOf(s), m[key]!.file))).toBe(true);
    }
    const rest = await narrateWith(s.deck, {}, refuse("fake"));
    expect(rest.code).toBe(0);
    expect(rest.out.match(/kept \(approved take\)/g)).toHaveLength(MAIN.length);
  }, 60_000);

  test("with the speech still cached (a run cut short), the rebuilt entry has the voice's own times", async () => {
    expect((await narrateWith(s.deck, { slides: ["pump"] }, timed())).code).toBe(0);
    const made = manifestOf(s)["pump/1"]!;
    expect(made.timing).toBeUndefined();
    forget({ cache: false });

    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    expect(manifestOf(s)["pump/1"]).toEqual(made);
    expect(r.err).not.toMatch(/estimated from the mp3's length for [^\n]*pump\/1/);
  }, 60_000);

  test("an entry outside the run whose mp3 is gone is dropped, and the run names it", async () => {
    const gone = manifestOf(s)["rota/1"]!.file;
    rmSync(join(audioOf(s), gone));
    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("mp3 missing outside this run: rota/1");
    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    expect(manifestOf(s)["rota/1"]).toBeUndefined();
    expect(r.err).toContain(`rota/1: its mp3 (${gone}) is gone`);
    expect(r.err).toContain("--slide rota");
  }, 30_000);

  test("an mp3 with no entry that cannot be read: exit 1, it stays where it is, and nothing is sent", async () => {
    const broken = manifestOf(s)["thanks/1"]!.file;
    writeFileSync(join(audioOf(s), broken), "not an mp3");
    forget({ cache: true });
    const r = await narrateWith(s.deck, { slides: ["thanks"] }, refuse("fake"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("1 clip with an mp3 but no manifest entry could not be read");
    expect(r.err).toContain("thanks/1: ffmpeg exited");
    expect(readFileSync(join(audioOf(s), broken), "utf8")).toBe("not an mp3");
    expect(existsSync(join(oldDir(), broken))).toBe(false);
    expect(manifestOf(s)["thanks/1"]).toBeUndefined();
  }, 30_000);
});

describe("other voice settings: outside the run, a take of the same words stays until its slides are voiced", () => {
  // Each entry records `sent`, a hash of the words the voice was given. New voice options rename every clip (and
  // change every speech cache key, so the spy counts what is really sent); the slides of a run are voiced again,
  // the others keep their takes while their words are the same.
  let s: Staged;
  let voiceBefore = "";
  beforeAll(async () => {
    s = await stageNarrated();
    voiceBefore = readFileSync(join(s.dir, "voice.yaml"), "utf8");
  });
  afterAll(() => s?.dispose());
  const oldDir = () => join(s.dir, OLD_CLIPS);
  /** voice.yaml with options the fake voice ignores but every clip name and speech cache key takes in. */
  const setSpeed = (speed: number) => writeFileSync(join(s.dir, "voice.yaml"), `${voiceBefore.trimEnd()}\noptions: { speed: ${speed} }\n`);
  /** The clips voiced in the first run but welcome's: what a run of welcome alone leaves outside. */
  const OTHERS = [...MAIN.filter((k) => k !== "welcome/1"), "pump/1"];

  test("a --slide run after new voice settings keeps every other slide's mp3 and entry, and names them", async () => {
    const first = spy();
    expect((await narrateWith(s.deck, { all: true }, first.provider)).code).toBe(0);
    expect(first.calls).toHaveLength(MAIN.length + 1);
    const before = manifestOf(s);
    const { clips: was } = await narrationOf(s);
    for (const c of was) expect([c.key, before[c.key]!.sent]).toEqual([c.key, sentHash(c.tts)]);

    setSpeed(1.1);
    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toMatch(/^welcome\/1 +\d+ chars  NEW · entry of other voice settings$/m);
    expect(dry.out).toContain(`other voice settings outside this run: ${OTHERS.join(", ")}: made from the same words`);
    expect(dry.out).toContain("--slide rota,booking,thanks,pump voices them with today's");
    expect(dry.out).not.toContain("stale outside this run");
    expect(dry.out).toContain("old clips: 1 mp3"); // welcome's earlier take, and no other
    expect(manifestOf(s)).toEqual(before);

    const v = spy();
    const r = await narrateWith(s.deck, { slides: ["welcome"] }, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(1);
    const m = manifestOf(s);
    expect(Object.keys(m)).toEqual([...MAIN, "pump/1"]);
    const { n, clips: now } = await narrationOf(s);
    expect(m["welcome/1"]!.file).toBe(fileName(now.find((c) => c.key === "welcome/1")!, n.voice, n.processing));
    expect(m["welcome/1"]!.file).not.toBe(before["welcome/1"]!.file);
    for (const key of OTHERS) {
      expect(m[key]).toEqual(before[key]!);
      expect(existsSync(join(audioOf(s), m[key]!.file))).toBe(true);
    }
    expect(r.err).toContain(`outside this run, ${OTHERS.join(", ")} kept their mp3s from another voice or other processing, as the words are the same; --slide rota,booking,thanks,pump voices them with today's`);
    expect(r.err).not.toContain("lost it");
    expect(readdirSync(oldDir())).toEqual([before["welcome/1"]!.file]);
    const html = readFileSync(join(audioOf(s), "listen.html"), "utf8");
    expect(html).toContain(`The ${OTHERS.length} clips marked below are exceptions`);
    expect(html.match(/made with other voice or processing settings/g)).toHaveLength(OTHERS.length);
  }, 90_000);

  test("a run without --slide voices the kept main clips with today's settings; the appendix stays as it was, named", async () => {
    const before = manifestOf(s);
    const v = spy();
    const r = await narrateWith(s.deck, {}, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(MAIN.length - 1); // welcome is already an approved take of today's settings
    const m = manifestOf(s);
    const { n, clips: now } = await narrationOf(s);
    for (const c of now.filter((x) => MAIN.includes(x.key))) {
      expect(m[c.key]!.file).toBe(fileName(c, n.voice, n.processing));
      if (c.key !== "welcome/1") expect(existsSync(join(oldDir(), before[c.key]!.file))).toBe(true);
    }
    // pump is in the appendix, outside a run of the main slides: kept, and named so it is not missed
    expect(m["pump/1"]).toEqual(before["pump/1"]!);
    expect(r.err).toContain("outside this run, pump/1 kept its mp3 from another voice or other processing, as the words are the same; --slide pump voices it with today's");
    expect(readFileSync(join(audioOf(s), "listen.html"), "utf8")).toContain("The 1 clip marked below is an exception");
  }, 90_000);

  test("words changed on a slide outside the run: its entry goes, though the others of other settings stay", async () => {
    setSpeed(1.2);
    const before = manifestOf(s);
    edit(s, "notes.th.yaml", "ขอบคุณที่ฟังครับ", "ขอบคุณทุกคนครับ");
    try {
      const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
      expect(dry.code).toBe(0);
      expect(dry.out).toContain("stale outside this run: thanks/1: audio for an older text");
      expect(dry.out).toContain(`other voice settings outside this run: ${OTHERS.filter((k) => k !== "thanks/1").join(", ")}: made from the same words`);

      const v = spy();
      const r = await narrateWith(s.deck, { slides: ["welcome"] }, v.provider);
      expect(r.code).toBe(0);
      expect(v.calls).toHaveLength(1);
      const m = manifestOf(s);
      expect(m["thanks/1"]).toBeUndefined();
      expect(existsSync(join(audioOf(s), before["thanks/1"]!.file))).toBe(false);
      expect(existsSync(join(oldDir(), before["thanks/1"]!.file))).toBe(true);
      expect(r.err).toContain("outside this run, thanks/1 had audio for an older text");
      expect(r.err).toContain("--slide thanks)");
      for (const key of OTHERS.filter((k) => k !== "thanks/1")) expect(m[key]).toEqual(before[key]!);
    } finally {
      edit(s, "notes.th.yaml", "ขอบคุณทุกคนครับ", "ขอบคุณที่ฟังครับ");
    }
  }, 60_000);

  test("an entry with no `sent` whose file is not named for today cannot show its words are the same, and is dropped", async () => {
    setSpeed(1.3);
    const path = join(audioOf(s), "manifest.json");
    const raw = JSON.parse(manifestText(s)) as Manifest;
    delete raw["rota/1"]!.sent;
    writeFileSync(path, JSON.stringify(raw, null, 1));
    const v = spy();
    const r = await narrateWith(s.deck, { slides: ["welcome"] }, v.provider);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(1);
    const m = manifestOf(s);
    expect(m["rota/1"]).toBeUndefined();
    expect(existsSync(join(oldDir(), raw["rota/1"]!.file))).toBe(true);
    expect(r.err).toContain("outside this run, rota/1 had audio for an older text (or an entry that does not say which)");
    expect(m["rota/2"]).toEqual(raw["rota/2"]!);

    // an approved take whose entry has no `sent` is kept all the same (its file name vouches for its words) and
    // gains one
    const welcome = (await narrationOf(s)).clips.find((c) => c.key === "welcome/1")!;
    const bare = manifestOf(s);
    delete bare["welcome/1"]!.sent;
    writeFileSync(path, JSON.stringify(bare, null, 1));
    const again = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/^welcome\/1 .*kept \(approved take\)$/m);
    expect(manifestOf(s)["welcome/1"]).toEqual({ ...m["welcome/1"]!, sent: sentHash(welcome.tts) });
  }, 60_000);

  // What the runs above leave outside a run of welcome: rota/1 and thanks/1 have no entry; the others below are takes
  // of the same words from earlier settings.
  const KEPT = ["rota/2", "rota/3", "booking/1", "booking/2/0", "booking/2/1", "booking/2/2", "pump/1"];

  test("an entry of the same words whose mp3 is gone is named on the gone line and dropped, not kept", async () => {
    const before = manifestOf(s);
    expect(Object.keys(before).filter((k) => k !== "welcome/1")).toEqual(KEPT);
    const gone = before["booking/1"]!.file;
    rmSync(join(audioOf(s), gone));
    const rest = KEPT.filter((k) => k !== "booking/1");

    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("mp3 missing outside this run: booking/1:");
    expect(dry.out).toContain(`other voice settings outside this run: ${rest.join(", ")}: made from the same words`);

    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    const m = manifestOf(s);
    expect(m["booking/1"]).toBeUndefined();
    for (const key of rest) expect(m[key]).toEqual(before[key]!);
    expect(r.err).toContain(`booking/1: its mp3 (${gone}) is gone`);
    expect(r.err).toContain(`outside this run, ${rest.join(", ")} kept their mp3s from another voice or other processing`);
  }, 30_000);

  test("an entry with today's words whose file is named for another clip does not count as the same words: it is stale", async () => {
    const before = manifestOf(s);
    const path = join(audioOf(s), "manifest.json");
    const own = before["rota/2"]!.file;
    // rota/2's entry, its `sent` still the hash of its words today, now names rota/3's mp3
    writeFileSync(path, JSON.stringify({ ...before, "rota/2": { ...before["rota/2"]!, file: before["rota/3"]!.file } }, null, 1));
    const rest = KEPT.filter((k) => k !== "booking/1" && k !== "rota/2");

    const dry = await narrateWith(s.deck, { dryRun: true, slides: ["welcome"] }, refuse("fake"));
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("stale outside this run: rota/2: audio for an older text");
    expect(dry.out).toContain(`other voice settings outside this run: ${rest.join(", ")}: made from the same words`);

    const r = await narrateWith(s.deck, { slides: ["welcome"] }, refuse("fake"));
    expect(r.code).toBe(0);
    const m = manifestOf(s);
    expect(m["rota/2"]).toBeUndefined();
    expect(m["rota/3"]).toEqual(before["rota/3"]!);
    expect(existsSync(join(audioOf(s), before["rota/3"]!.file))).toBe(true);
    // rota/2's own mp3, which no entry names any more, is moved aside
    expect(existsSync(join(oldDir(), own))).toBe(true);
    expect(r.err).toContain("outside this run, rota/2 had audio for an older text");
  }, 30_000);
});

describe("a clip is held to the length of its speech", () => {
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());
  /** Gives the speech cache's record of a clip's speech a length `by` seconds longer than its wav. */
  async function lengthen(key: string, by: number) {
    const { n, clips: all } = await narrationOf(s);
    const c = all.find((x) => x.key === key)!;
    const json = join(s.dir, "cache", "tts", `${cacheKey(n.voice, c.tts)}.json`);
    const rec = JSON.parse(readFileSync(json, "utf8")) as { duration: number };
    writeFileSync(json, JSON.stringify({ ...rec, duration: rec.duration + by }));
    return { c, file: fileName(c, n.voice, n.processing) };
  }

  test("a new mp3 that fails its length check never enters the audio folder: exit 1, no entry, nothing swept", async () => {
    // the speech is put in the cache as a run puts it (the fake voice, free), then said to be a second longer
    const { n, clips: all } = await narrationOf(s);
    await synthesizeText(createFakeProvider(), all.find((x) => x.key === "thanks/1")!.tts, n.voice, join(s.dir, "cache", "tts"));
    const { file } = await lengthen("thanks/1", 1);
    const r = await narrateWith(s.deck, { slides: ["thanks"] }, refuse("fake"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("thanks/1: the mp3 decodes to");
    expect(existsSync(join(audioOf(s), file))).toBe(false);
    // moved in before its check, it would have been swept to cache/narration-old at the end of the run
    expect(existsSync(join(s.dir, OLD_CLIPS, file))).toBe(false);
    expect(existsSync(join(s.dir, "cache", "narrate-tmp"))).toBe(false);
    expect(manifestOf(s)["thanks/1"]).toBeUndefined();
  }, 30_000);

  test("an entry rebuilt from its mp3 takes the speech cache's times only when that speech has the mp3's length", async () => {
    expect((await narrateWith(s.deck, { slides: ["pump"] }, timed())).code).toBe(0);
    const made = manifestOf(s)["pump/1"]!;
    expect(made.timing).toBeUndefined();
    await lengthen("pump/1", 0.5);
    rmSync(join(audioOf(s), "manifest.json"));
    const r = await narrateWith(s.deck, { slides: ["pump"] }, refuse("fake"));
    expect(r.code).toBe(0);
    const e = manifestOf(s)["pump/1"]!;
    expect([e.file, e.duration, e.timing]).toEqual([made.file, made.duration, "estimated"]);
    expect(r.err).toContain("sentence starts estimated from the mp3's length for pump/1");
  }, 30_000);
});

describe("an ElevenLabs voice with a stand-in key, account and voice", () => {
  // A credential folder holding a made-up key, a fetch that answers the account request and nothing else, and the
  // fake tone under the elevenlabs name: what a paying run reports, with nothing leaving the machine.
  const KEY = "stand-in-key-for-tests";
  let s: Staged;
  let keys: string;
  beforeAll(async () => {
    s = await stageNarrated();
    edit(s, "deck.yaml", "voice: voice.yaml", "voice: { provider: elevenlabs, model: test-model, voice: test-voice }");
    keys = mkdtempSync(join(tmpdir(), "narrate-stand-in-key-"));
    writeFileSync(join(keys, ".elevenlabs"), `API_KEY=${KEY}\n`);
  });
  afterAll(() => {
    s?.dispose();
    if (keys) rmSync(keys, { recursive: true, force: true });
  });

  /** An account whose count goes up 500 characters with every read; `status` other than 200 refuses the read. */
  function account(status = 200) {
    const reads: string[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (!u.endsWith("/user/subscription")) throw new Error(`no request but the account read may leave this test: ${u}`);
      expect(new Headers(init?.headers).get("xi-api-key")).toBe(KEY);
      reads.push(u);
      if (status !== 200) return new Response("busy", { status });
      return Response.json({ character_count: 1000 + 500 * reads.length, character_limit: 100_000 });
    }) as unknown as typeof fetch;
    return { reads, fetch: f };
  }
  const tone = () => spy({ ...createFakeProvider(), name: "elevenlabs" });
  const narrateAs = (opts: NarrateOptions, provider: TtsProvider, f: typeof fetch) => narrateWith(s.deck, opts, provider, { credentialDir: keys, fetch: f });

  test("--quota prints the account's characters and does nothing else", async () => {
    const acc = account();
    const v = tone();
    const r = await narrateAs({ quota: true }, v.provider, acc.fetch);
    expect(r.code).toBe(0);
    expect(r.out).toBe("ElevenLabs: 1,500 characters spent of 100,000 in this billing period");
    expect(acc.reads).toHaveLength(1);
    expect(v.calls).toEqual([]);
    expect(existsSync(join(s.dir, "narration"))).toBe(false);
  });

  test("an account that cannot be read before the run stops it: exit 2, nothing sent or made, the key not shown", async () => {
    const acc = account(503);
    const v = tone();
    const r = await narrateAs({}, v.provider, acc.fetch);
    expect(r.code).toBe(2);
    expect(r.err).toContain("anim deck narrate: the account could not be read before the run: ElevenLabs account: HTTP 503");
    expect(r.err).toContain("Nothing was sent or made.");
    expect(`${r.out}\n${r.err}`).not.toContain(KEY);
    expect(v.calls).toEqual([]);
    expect(existsSync(join(s.dir, "narration"))).toBe(false);
    expect(existsSync(join(s.dir, "cache"))).toBe(false);
  });

  test("a run with clips to send reads the account before and after it; a run with none reads nothing", async () => {
    const acc = account();
    const v = tone();
    const r = await narrateAs({}, v.provider, acc.fetch);
    expect(r.code).toBe(0);
    expect(v.calls).toHaveLength(9);
    expect(acc.reads).toHaveLength(2);
    expect(r.out).toMatch(/^read before the run: ElevenLabs: 1,500 characters spent of 100,000 in this billing period; 9 clips \([\d,]+ characters\) to send$/m);
    expect(r.out).toContain("read after the run: ElevenLabs: 2,000 characters spent of 100,000 in this billing period");
    expect(`${r.out}\n${r.err}`).not.toContain(KEY);

    const again = account();
    const rerun = await narrateAs({}, refuse("elevenlabs"), again.fetch);
    expect(rerun.code).toBe(0);
    expect(again.reads).toEqual([]);
    expect(rerun.out).not.toContain("read before the run");
  }, 60_000);
});

describe("the CLI", () => {
  let s: Staged;
  beforeAll(async () => {
    s = await stageNarrated();
  });
  afterAll(() => s?.dispose());

  async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], {
      cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: NO_KEYS },
    });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr };
  }

  test("anim deck narrate --dry-run prints the clip counts; usage errors exit 2", async () => {
    const help = await anim("deck", "--help");
    expect(help.stdout).toContain("anim deck narrate <deck.yaml> [--dry-run] [--slide <id>,<id>... | --all] [--quota] [--force]");
    const dry = await anim("deck", "narrate", s.deck, "--dry-run");
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain("main: 4 slides, 9 clips");
    expect(dry.stdout).toContain("to send to the voice (fake): 9 clips");
    const some = await anim("deck", "narrate", s.deck, "--dry-run", "--slide", "rota,pump");
    expect(some.code).toBe(0);
    expect(some.stdout).toContain("rota,pump: 2 slides, 4 clips");
    expect(existsSync(join(s.dir, "narration"))).toBe(false);

    const unknown = await anim("deck", "narrate", s.deck, "--slide", "nope");
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("no slide with the id");
    for (const [args, says] of [
      [["deck", "narrate", s.deck, "--slide", "rota", "--all"], "give --slide or --all, not both"],
      [["deck", "narrate", s.deck, "--quota", "--dry-run"], "give it alone"],
      [["deck", "narrate", s.deck, "--out", "x"], "--out is for build and check"],
      [["deck", "build", s.deck, "--dry-run"], "--dry-run, --all, --quota and --force are for narrate"],
      [["deck", "script-check", s.deck, "--force"], "--dry-run, --all, --quota and --force are for narrate"],
      [["deck", "narrate", s.deck, "--quota", "--force"], "give it alone"],
      [["deck", "narrate", s.deck, "--times"], "--times is for script-check"],
      [["deck", "narrate", s.deck, "--slide", ","], "--slide takes one or more slide ids"],
    ] as const) {
      const r = await anim(...args);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(says);
    }
    const plain = await anim("deck", "narrate", "core/test/fixtures/deck/basic/deck.yaml", "--dry-run");
    expect(plain.code).toBe(2);
    expect(plain.stderr).toContain("meta.narration is not set");
  }, 60_000);
});
