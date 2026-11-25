// The narration script parser (clips, sentenceStarts), its whole-word lexicon (say, parseLexicon), the speech-language
// plug-ins and the deck's narration config (loadNarration), on the narrated fixture: a temporary copy staged by
// ./narration/stage.ts, never the fixture folder in place. Every term and text here is invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FAKE_VOICE, loadNarration, narrationClips, scriptOf, type Narration } from "../../src/deck/narration/config.ts";
import { GENERIC_CHARS_PER_SEC, SPEECH_LANGS, speechLang } from "../../src/deck/narration/lang/index.ts";
import { parseLexicon, say } from "../../src/deck/narration/lexicon.ts";
import { clips, sentenceStarts, type Clip } from "../../src/deck/narration/script.ts";
import { CUE, STAGE, TAG, slideNotesWarnings, splitNotes } from "../../src/deck/runtime/notes.ts";
import type { Mark } from "../../src/deck/runtime/types.ts";
import { DeckSpecError, loadDeck, type LoadedDeck } from "../../src/deck/spec.ts";
import { stageNarrated, type Staged } from "./narration/stage.ts";

/** Every tag of a text (a global copy of TAG). */
const TAGS = new RegExp(TAG.source, "g");
/** The fixture's record ids (its rules file: ids). */
const ids = (t: string) => t.match(/\b[A-Z]-\d{2}\b/g) ?? [];

let staged: Staged;
let deck: LoadedDeck;
let n: Narration;
/** slide id → its Thai script */
let th: Record<string, string>;
/** the fixture's clips with no lexicon: `tts` holds the script's own words */
let all: Clip[];
/** the same clips through the fixture's lexicon: what the voice gets */
let sent: Clip[];
let byKey: Map<string, Clip>;
let byKeySent: Map<string, Clip>;
const of = (slide: string) => all.filter((c) => c.slide === slide);

beforeAll(async () => {
  staged = await stageNarrated();
  deck = await loadDeck(staged.deck);
  n = loadNarration(deck);
  th = scriptOf(deck, n);
  all = clips(th, deck.spec.slides);
  sent = narrationClips(deck, n);
  byKey = new Map(all.map((c) => [c.key, c]));
  byKeySent = new Map(sent.map((c) => [c.key, c]));
});
afterAll(() => staged?.dispose());

/** A copy of the staged deck.yaml with `edit` applied, written beside it as `name`; returns the loaded deck. */
async function variant(name: string, edit: (yaml: string) => string): Promise<LoadedDeck> {
  const before = readFileSync(staged.deck, "utf8");
  const after = edit(before);
  expect(after).not.toBe(before);
  writeFileSync(join(staged.dir, name), after);
  return loadDeck(join(staged.dir, name));
}
/** The DeckSpecError (or other error) loadNarration throws on a deck, as a message. */
const narrationError = (d: LoadedDeck) => {
  try {
    loadNarration(d);
  } catch (e) {
    expect(e).toBeInstanceOf(DeckSpecError);
    return (e as Error).message;
  }
  return "loaded";
};

describe("the narration config", () => {
  test("the fixture: its voice file, lexicon and rules, and the defaults for the rest", () => {
    const at = (f: string) => join(staged.dir, f);
    expect({ ...n, speech: n.speech.code, lexiconEntries: n.lexiconEntries.map((e) => e.term) }).toEqual({
      lang: "th",
      speech: "th",
      voice: { provider: "fake", model: "fake-tone", voice: "tone" },
      voiceFile: at("voice.yaml"),
      scriptFile: at("notes.th.yaml"),
      parity: true,
      lexicon: { GardenBoard: "การ์เดนบอร์ด", kWh: "กิโลวัตต์ชั่วโมง" },
      lexiconEntries: ["GardenBoard", "kWh"],
      lexiconFile: at("narration-lexicon.yaml"),
      rules: at("script-rules.yaml"),
      // the folder does not exist yet: a narrate run makes it
      audio: at("narration/th"),
      processing: { lufs: -16, peak: -1.5, head: 0.06 },
      charsPerSec: speechLang("th").charsPerSec,
      port: 4173,
      notices: [],
    });
    expect(n.lexiconEntries[1]).toEqual({ term: "kWh", say: "กิโลวัตต์ชั่วโมง", why: "a unit the voice would otherwise read letter by letter", try: ["กิโลวัตต์"] });
  });

  test("no voice: the fake voice, with a one-line notice; a clean clone loads with no key", async () => {
    const d = await variant("novoice.yaml", (y) => y.replace("    voice: voice.yaml\n", ""));
    const got = loadNarration(d);
    expect(got.voice).toEqual(FAKE_VOICE);
    expect(got.voice).not.toBe(FAKE_VOICE);
    expect(got.voiceFile).toBeUndefined();
    expect(got.notices).toEqual([expect.stringMatching(/^narration: meta\.narration names no voice, so the fake voice is used/)]);
    expect(got.notices[0]).not.toContain("\n");
  });

  test("an inline voice is checked like a voice file; a bad one is a located DeckSpecError", async () => {
    const inline = (v: string) => (y: string) => y.replace("voice: voice.yaml", `voice: ${v}`);
    const ok = await variant("inline.yaml", inline("{ provider: elevenlabs, model: m1, voice: v1, style: calm, options: { voice_settings: { stability: 0.4 } } }"));
    expect(loadNarration(ok).voice).toEqual({ provider: "elevenlabs", model: "m1", voice: "v1", style: "calm", options: { voice_settings: { stability: 0.4 } } });
    expect(loadNarration(ok).notices).toEqual([]);
    const bad: [string, RegExp][] = [
      ["{ provider: robot, model: m, voice: v }", /voice: provider must be elevenlabs \| gemini \| fake, got "robot"/],
      ["{ provider: fake, voice: v }", /voice: model must be non-empty text, got undefined/],
      ["{ provider: fake, model: m, voice: \"\" }", /voice: voice must be non-empty text, got ""/],
      ["{ provider: fake, model: m, voice: v, speed: 2 }", /voice: unknown field "speed" \(allowed: provider, model, voice, style, options\)/],
      ["{ provider: fake, model: m, voice: v, options: [1] }", /voice: options must be a mapping, got \[1\]/],
      ["{ provider: fake, model: m, voice: v, style: 3 }", /voice: style must be text, got 3/],
    ];
    for (const [i, [v, re]] of bad.entries()) {
      const msg = narrationError(await variant(`inline-${i}.yaml`, inline(v)));
      expect([v, msg]).toEqual([v, expect.stringMatching(new RegExp(`^deck\\.yaml: meta\\.narration\\.${re.source}`))]);
    }
  });

  test("a voice file that is not a voice: located errors that name the file", async () => {
    const file = (name: string, body: string) => {
      writeFileSync(join(staged.dir, name), body);
      return (y: string) => y.replace("voice: voice.yaml", `voice: ${name}`);
    };
    const list = narrationError(await variant("vlist.yaml", file("v-list.yaml", "- fake\n")));
    expect(list).toMatch(/^deck\.yaml: meta\.narration\.voice \(.*v-list\.yaml\): must be a mapping with provider, model and voice, got \["fake"\]/);
    const broken = narrationError(await variant("vbroken.yaml", file("v-broken.yaml", "provider: [fake\n")));
    expect(broken).toMatch(/^deck\.yaml: meta\.narration\.voice: .*v-broken\.yaml is not valid YAML/);
    const real = narrationError(await variant("vnomodel.yaml", file("v-nomodel.yaml", "provider: gemini\nvoice: v\n")));
    expect(real).toMatch(/^deck\.yaml: meta\.narration\.voice \(.*v-nomodel\.yaml\): model must be non-empty text/);
  });

  test("given audio, processing, charsPerSec and port win over the defaults, field by field", async () => {
    const d = await variant("given.yaml", (y) => y.replace("    rules: script-rules.yaml\n",
      "    rules: script-rules.yaml\n    audio: sound/voice-th\n    processing: { peak: -2 }\n    charsPerSec: 10.5\n    port: 4999\n"));
    const got = loadNarration(d);
    expect([got.audio, got.processing, got.charsPerSec, got.port]).toEqual([join(staged.dir, "sound/voice-th"), { lufs: -16, peak: -2, head: 0.06 }, 10.5, 4999]);
  });

  test("the script is a second language's notes with parity on, or the slides' own notes with parity off", async () => {
    expect(Object.keys(th)).toEqual(["welcome", "rota", "booking", "thanks", "pump"]);
    expect(th.rota).toStartWith("Hold 1 (slots): [calm] ทั้ง 40 แปลง");
    // narration in meta.lang: the script is deck.yaml's own notes, and there is nothing to compare it with
    const own = await variant("own.yaml", (y) => y.replace("    lang: th\n    voice", "    lang: en\n    voice"));
    const got = loadNarration(own);
    expect([got.lang, got.speech.code, got.parity, got.scriptFile]).toEqual(["en", "en", false, join(staged.dir, "own.yaml")]);
    const script = scriptOf(own, got);
    expect(script.welcome).toBe("Hold 1: Welcome. Our 40 plots share one tap, and this is how we take turns.");
    expect(Object.keys(script)).toEqual(Object.keys(th));
    // the fixture's English notes are for the presenter: they carry no tags, so they are not a script a voice may read
    expect(() => narrationClips(own, got)).toThrow(/^welcome Hold 1: this line has no \[tag\] in front, so it cannot be voiced/);
  });

  test("the video pipeline's lexicon.yaml beside deck.yaml is never read", async () => {
    // a file in the video lexicon's shape, and one that is not even yaml: neither is touched
    writeFileSync(join(staged.dir, "lexicon.yaml"), "kWh: [unclosed\n");
    try {
      expect(loadNarration(deck).lexicon).toEqual(n.lexicon);
      const bare = await variant("nolexicon.yaml", (y) => y.replace("    lexicon: narration-lexicon.yaml\n", ""));
      const got = loadNarration(bare);
      expect([got.lexicon, got.lexiconEntries, got.lexiconFile]).toEqual([{}, [], undefined]);
      expect(narrationClips(bare, got).find((c) => c.key === "pump/1")!.tts).toContain("40 kWh");
    } finally {
      writeFileSync(join(staged.dir, "lexicon.yaml"), "");
    }
  });

  test("a lexicon file that breaks a rule is a located DeckSpecError", async () => {
    writeFileSync(join(staged.dir, "lex-digit.yaml"), "kWh: { say: กิโลวัตต์ ๑ ชั่วโมง, why: a unit read letter by letter }\n");
    const msg = narrationError(await variant("lexdigit.yaml", (y) => y.replace("lexicon: narration-lexicon.yaml", "lexicon: lex-digit.yaml")));
    expect(msg).toMatch(/^deck\.yaml: meta\.narration\.lexicon \(.*lex-digit\.yaml\): kWh: "say" needs a single line with no surrounding spaces, no brackets and no th digits \(write 0-9\)$/);
  });

  test("a language with no plug-in: generic rules, a generic rate and a one-line notice", async () => {
    const d = await variant("sw.yaml", (y) => y.replace("notes: { th: notes.th.yaml }", "notes: { sw: notes.th.yaml }").replace("    lang: th\n", "    lang: sw\n"));
    const got = loadNarration(d);
    expect([got.speech.code, got.speech.nativeDigits, got.charsPerSec]).toEqual(["sw", undefined, GENERIC_CHARS_PER_SEC]);
    expect(got.notices).toEqual([`narration: no speech-language plug-in for "sw" (core has ${SPEECH_LANGS.join(", ")}): generic rules only, ${GENERIC_CHARS_PER_SEC} chars/s assumed`]);
    // the parser does not depend on the language
    expect(narrationClips(d, got).map((c) => c.key)).toEqual(sent.map((c) => c.key));
  });

  test("a deck without meta.narration says what to add", async () => {
    const plain = await variant("plain.yaml", (y) => y.replace(/  narration:\n(    .*\n)+/, ""));
    expect(narrationError(plain)).toMatch(/^deck\.yaml: meta\.narration is not set: add meta\.narration: \{ lang: <the script's language> \}/);
  });
});

describe("speech-language plug-ins", () => {
  test("th and en have their own; a region subtag uses its language's; any other code gets the generic one", () => {
    expect(SPEECH_LANGS).toEqual(["en", "th"]);
    const thai = speechLang("th");
    expect([thai.code, thai.notice, speechLang("th-TH"), speechLang("en-GB")]).toEqual(["th", undefined, thai, speechLang("en")]);
    expect(speechLang("en").nativeDigits).toBeUndefined();
    for (const code of ["th", "en"]) expect(speechLang(code).charsPerSec).toBeGreaterThan(0);
    const other = speechLang("zh-Hant");
    expect([other.code, other.charsPerSec, other.nativeDigits]).toEqual(["zh-Hant", GENERIC_CHARS_PER_SEC, undefined]);
    expect(other.notice).toContain('"zh-Hant"');
  });

  test("Thai digits: an error in spoken text, and read as 0-9 for comparing figures", () => {
    const thai = speechLang("th");
    expect(["๔๐ แปลง", "40 แปลง", "แปลง B-12"].map((s) => thai.nativeDigits!.test(s))).toEqual([true, false, false]);
    expect(thai.toAsciiDigits!("แปลง ๔๐ กับ ๙๐๑")).toBe("แปลง 40 กับ 901");
  });
});

describe("clips() on the fixture", () => {
  test("welcome: one clip of two sentences; its stage line is not in the text sent", () => {
    const c = of("welcome");
    expect(c.map((x) => x.key)).toEqual(["welcome/1"]);
    expect(c[0]!.tts).not.toContain("(");
    expect(c[0]!.tts).not.toContain("ยิ้ม");
    expect(c[0]!.cue).toBeUndefined();
    expect(c[0]!.sentences).toEqual(["สวัสดีครับ 40 แปลงใช้ก๊อกเดียวกัน", "มาดูว่าเราแบ่งกันยังไง"]);
  });

  test("booking: /1, then its second hold as a lead /2/0 and one block per caption, whose cues are the marks' captions", () => {
    expect(of("booking").map((x) => x.key)).toEqual(["booking/1", "booking/2/0", "booking/2/1", "booking/2/2"]);
    expect([byKey.get("booking/1")!.cue, byKey.get("booking/2/0")!.cue]).toEqual([undefined, undefined]);
    const marks = deck.spec.slides.find((s) => s.id === "booking")!.params.marks as Mark[];
    const captions = marks.map((m) => m.caption).filter((c): c is string => typeof c === "string");
    expect(captions).toHaveLength(2);
    expect(of("booking").filter((c) => c.cue !== undefined).map((c) => c.cue)).toEqual(captions);
    expect(of("booking").filter((c) => c.cue !== undefined).every((c) => c.hold === 2)).toBe(true);
    expect(byKey.get("booking/2/0")!.tts).toBe("[plain] เริ่มจากตาราง");
  });

  test("no line of a note about the whole slide reaches the voice", () => {
    const noteLines = Object.values(th).flatMap((text) => splitNotes(text).general.flatMap((p) => p.split("\n").map((l) => l.trim())));
    expect(noteLines).toHaveLength(4); // rota, booking, and pump's two
    for (const line of noteLines) for (const c of all) expect(c.tts.includes(line)).toBe(false);
    for (const c of all) expect(c.tts).not.toMatch(/ห้ามพูด|อ้างอิง/);
  });

  test("a slide note whose blank line above is lost makes clips() throw rather than speak it", () => {
    const asStaged = new Map(all.map((c) => [c.key, c.tts]));
    const outcome: string[] = [];
    for (const s of deck.spec.slides) {
      const text = th[s.id]!;
      for (const para of splitNotes(text).general) {
        const gap = text.indexOf(`\n\n${para}`);
        expect(gap).toBeGreaterThan(-1);
        const joined = { [s.id]: `${text.slice(0, gap)}\n${text.slice(gap + 2)}` };
        let got: Clip[];
        try {
          got = clips(joined, [s]);
        } catch (e) {
          expect((e as Error).message).toStartWith(`${s.id} Hold `);
          outcome.push(`${s.id}: thrown`);
          continue;
        }
        // joined to the note before it, the paragraph is still a note: every clip is as staged
        for (const c of got) expect(c.tts).toBe(asStaged.get(c.key)!);
        outcome.push(`${s.id}: still a note`);
      }
    }
    expect(outcome).toEqual(["rota: thrown", "booking: thrown", "pump: thrown", "pump: still a note"]);
    const rota = th.rota!.replace("ไว้แล้ว\n\nห้ามพูด:", "ไว้แล้ว\nห้ามพูด:");
    expect(rota).not.toBe(th.rota);
    expect(() => clips({ rota }, [{ id: "rota" }])).toThrow(/^rota Hold 3: .*ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน$/);
    // the same on a video slide, where the untagged line sits in the block after a cue
    expect(() => clips({ v: "Hold 1: [calm] first\n\nHold 2: [calm] before\n(▸ A caption)\n[warm] after\nDo not say: anything" }, [{ id: "v", layout: "video" }])).toThrow(/^v Hold 2: /);
  });

  test("a slide with no script, or a script with no Hold N paragraph, gets no clip", () => {
    expect(clips({ welcome: th.welcome! }, [{ id: "welcome" }, { id: "rota" }]).map((c) => c.key)).toEqual(["welcome/1"]);
    expect(clips({ a: "[calm] A whole-slide text with no hold." }, [{ id: "a" }])).toEqual([]);
  });

  test("cue lines split only a video slide's hold; elsewhere they are stage lines", () => {
    const text = "Hold 1: [calm] opening words\n(▸ First caption)\n[warm] words after it";
    expect(clips({ s: text }, [{ id: "s", layout: "statement" }])).toEqual([{ key: "s/1", slide: "s", hold: 1, tts: "[calm] opening words [warm] words after it", sentences: ["opening words", "words after it"] }]);
    expect(clips({ s: text }, [{ id: "s", layout: "video" }]).map((c) => [c.key, c.cue])).toEqual([["s/1/0", undefined], ["s/1/1", "First caption"]]);
    // a video hold with no cue line is one clip
    expect(clips({ s: "Hold 1: [a] one" }, [{ id: "s", layout: "video" }]).map((c) => c.key)).toEqual(["s/1"]);
  });
});

describe("clips() against a plain reading of each hold", () => {
  // a hold's speech read the simple way: every non-empty line trimmed, any line in round brackets left out, one space between
  const speechOf = (para: string) => para.split("\n").map((l) => l.trim()).filter((l) => l && !STAGE.test(l)).join(" ");

  test("for each of the 8 holds the clips, joined, give that speech; with the lexicon, each clip's text is that speech through say() alone", () => {
    const seen: string[] = [];
    for (const s of deck.spec.slides) {
      for (const [h, note] of splitNotes(th[s.id]).holds) {
        seen.push(`${s.id}/${h}`);
        const written = all.filter((c) => c.slide === s.id && c.hold === h);
        expect(written.map((c) => c.tts).join(" ")).toBe(speechOf(note.text));
        const voiced = sent.filter((c) => c.slide === s.id && c.hold === h);
        expect(voiced.map((c) => c.tts)).toEqual(written.map((c) => say(c.tts, n.lexicon)));
      }
    }
    expect(seen).toEqual(["welcome/1", "rota/1", "rota/2", "rota/3", "booking/1", "booking/2", "thanks/1", "pump/1"]);
    expect(sent.map((c) => c.key)).toEqual(all.map((c) => c.key));
  });

  test("ten clips with distinct keys, in slide order; only booking's second hold (it has cue lines) is cut into blocks", () => {
    expect(byKey.size).toBe(all.length);
    expect(all.length).toBe(10);
    const order = deck.spec.slides.map((s) => s.id);
    const idx = all.map((c) => order.indexOf(c.slide));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    for (const c of all) expect(c.key.split("/").length === 3).toBe(c.slide === "booking" && c.hold === 2);
    expect(all.filter((c) => c.cue).length).toBe(2);
    expect(all.filter((c) => c.key.endsWith("/2/0")).length).toBe(1);
  });

  test("what is sent keeps the tags and loses the cue lines; the sentence list is the same words with the tags out", () => {
    for (const c of all) {
      expect(c.tts).not.toContain("▸");
      expect(c.tts).toBe(c.tts.trim());
      expect(c.sentences.join(" ").replace(/\s+/g, " ")).toBe(c.tts.replace(TAGS, " ").replace(/\s+/g, " ").trim());
    }
  });
});

describe("the fixture's lexicon applied to its script", () => {
  test("only the text sent changes, in two clips: the sentence list, the tags, the record ids and where each sentence opens stay put", () => {
    const changed: string[] = [];
    for (const asWritten of all) {
      const voiced = byKeySent.get(asWritten.key)!;
      expect(voiced.sentences).toEqual(asWritten.sentences);
      expect(voiced.tts.match(TAGS) ?? []).toEqual(asWritten.tts.match(TAGS) ?? []);
      expect(ids(voiced.tts)).toEqual(ids(asWritten.tts));
      const starts = sentenceStarts(voiced.tts);
      expect(starts).toHaveLength(voiced.sentences.length);
      for (const st of starts) expect(voiced.tts[st.at]).toBe("[");
      if (voiced.tts !== asWritten.tts) changed.push(voiced.key);
    }
    expect(changed).toEqual(["booking/1", "pump/1"]);
  });

  test("each entry is used and explained; after it, none of its terms is left in what the voice gets", () => {
    for (const e of n.lexiconEntries) {
      expect(sent.filter((c) => c.tts.includes(e.say)).length).toBeGreaterThan(0);
      expect(e.why.length).toBeGreaterThan(10);
    }
    const booking = byKeySent.get("booking/1")!;
    expect(booking.tts).toBe("[warm] มาดูการจองใน การ์เดนบอร์ด ครับ");
    expect(booking.sentences).toEqual(["มาดูการจองใน GardenBoard ครับ"]);
    // B-12 stays an id: nothing in it is a term on its own
    expect(byKeySent.get("pump/1")!.tts).toBe("[plain] ปั๊มน้ำข้างแปลง B-12 ใช้ไฟราว 40 กิโลวัตต์ชั่วโมง ต่อเดือน");
    for (const c of sent) for (const e of n.lexiconEntries) expect(say(c.tts, { [e.term]: "<left>" })).toBe(c.tts);
  });
});

describe("a script with one hold more than the slide", () => {
  test("the extra hold is kept as its own clip, and the notes warnings name the slide and the hold", async () => {
    const extra = await stageNarrated();
    try {
      const file = join(extra.dir, "notes.th.yaml");
      const text = readFileSync(file, "utf8");
      const more = text.replace("ไว้แล้ว\n\n  ห้ามพูด:", "ไว้แล้ว\n\n  Hold 4 (extra): [calm] ข้อนี้ไม่มีบนสไลด์\n\n  ห้ามพูด:");
      expect(more).not.toBe(text);
      writeFileSync(file, more);
      // the loader does not know the holds: it loads
      const d = await loadDeck(extra.deck);
      const got = narrationClips(d, loadNarration(d));
      const rota = got.filter((c) => c.slide === "rota");
      expect(rota.map((c) => c.key)).toEqual(["rota/1", "rota/2", "rota/3", "rota/4"]);
      expect(rota.at(-1)).toMatchObject({ hold: 4, tts: "[calm] ข้อนี้ไม่มีบนสไลด์" });
      // nothing else moved
      expect(got.filter((c) => c.slide !== "rota")).toEqual(sent.filter((c) => c.slide !== "rota"));
      // the slide's own notes (the script's source) have three holds, as the slide does (build: each, three items)
      const slide = d.spec.slides.find((s) => s.id === "rota")!;
      const holds = splitNotes(slide.notes).holds.size;
      expect(holds).toBe(3);
      expect(slideNotesWarnings("rota", slide.notes, slide.notesAlt, holds)).toEqual(["rota (th): notes have Hold 4, but the slide has 3 holds"]);
      // the staged fixture as it is: no warning
      const clean = deck.spec.slides.find((s) => s.id === "rota")!;
      expect(slideNotesWarnings("rota", clean.notes, clean.notesAlt, 3)).toEqual([]);
    } finally {
      extra.dispose();
    }
  });
});

describe("say()", () => {
  test("a term is replaced where it stands alone, in its own case; a longer Latin word that holds it is left", () => {
    const lx = { Trowel: "โทรเวล" };
    expect(say("Trowel, Trowels, MiniTrowel, trowel, (Trowel) Trowel!", lx)).toBe("โทรเวล, Trowels, MiniTrowel, trowel, (โทรเวล) โทรเวล!");
    // Thai is written without spaces: Thai letters on either side leave the term standing on its own
    expect(say("ใช้Trowelขุด", lx)).toBe("ใช้โทรเวลขุด");
  });

  test("where terms overlap the longer one is used, and what a replacement inserts is not scanned again", () => {
    const lx = { Hose: "H", "Hose 2": "Hose ทู" };
    expect(say("ต่อ Hose 2 เข้ากับ Hose", lx)).toBe("ต่อ Hose ทู เข้ากับ H");
    expect(say("x9 y9", { x9: "y9", y9: "z9" })).toBe("y9 z9");
  });

  test("the words inside a tag are never replaced, even when they are terms", () => {
    expect(say("[calm] calm then [slow, warm] warm", { calm: "C", slow: "S", warm: "W" })).toBe("[calm] C then [slow, warm] W");
  });

  test("ids joined by a hyphen, a dot or a slash, and hyphenated words, keep every part", () => {
    const lx = { PL: "p", "0042": "q", MK: "m", "3": "t", N: "n", S: "s", well: "w", water: "v" };
    expect(say("PL-0042 MK.3 N/S water-well", lx)).toBe("PL-0042 MK.3 N/S water-well");
    expect(say("รดน้ำ 3 รอบ ฝั่ง S", lx)).toBe("รดน้ำ t รอบ ฝั่ง s");
    expect(say("กระถาง 2x3 และ 12x3", { "2x3": "สองคูณสาม" })).toBe("กระถาง สองคูณสาม และ 12x3");
  });

  test("a multi-word term matches in full only; a short term is not found inside a bigger word", () => {
    const lx = { "North Bed Team": "North Bed Crew", Aug: "August" };
    expect(say("Bed Team, North Bed Team, North Bed Crew", lx)).toBe("Bed Team, North Bed Crew, North Bed Crew");
    expect(say("sown on 3 Aug 2026; August, Augment, Aug. and AUG", lx)).toBe("sown on 3 August 2026; August, Augment, August. and AUG");
  });
});

describe("parseLexicon()", () => {
  test("a good file reads into terms and entries; an empty one into none", () => {
    const thai = speechLang("th");
    expect(parseLexicon({ PlotMap: { say: "พล็อตแมป", why: "the app's name", try: ["พลอตแมป"] } }, thai).lexicon).toEqual({ PlotMap: "พล็อตแมป" });
    expect(parseLexicon(null, thai)).toEqual({ lexicon: {}, entries: [] });
    expect(parseLexicon({ PlotMap: { say: "พล็อตแมป", why: " the name ", try: null } }, thai).entries).toEqual([{ term: "PlotMap", say: "พล็อตแมป", why: "the name", try: [] }]);
  });

  test("each broken entry names the term and the rule; the digit rule comes from the language", () => {
    const thai = speechLang("th");
    const en = speechLang("en");
    const cases: [unknown, typeof thai, RegExp][] = [
      [["PlotMap"], thai, /^lexicon: the file holds one mapping/],
      [{ PlotMap: { say: "[x] พล็อต", why: "r" } }, thai, /^lexicon: PlotMap: "say" needs a single line with no surrounding spaces, no brackets and no th digits \(write 0-9\)$/],
      [{ PlotMap: { say: " พล็อต", why: "r" } }, thai, /^lexicon: PlotMap: "say" needs a single line/],
      [{ "Hose 2": { say: "Hose ๒", why: "r" } }, thai, /^lexicon: Hose 2: "say" needs .* no th digits/],
      [{ PlotMap: { say: "(x)", why: "r" } }, en, /^lexicon: PlotMap: "say" needs a single line with no surrounding spaces, no brackets$/],
      [{ " PlotMap": { say: "พล็อตแมป", why: "r" } }, thai, /^lexicon: " PlotMap": a term begins and ends with a Latin letter or a digit$/],
      [{ PlotMap: { say: "พล็อตแมป" } }, thai, /^lexicon: PlotMap: "why" is empty/],
      [{ PlotMap: { say: "PlotMap", why: "r" } }, thai, /^lexicon: PlotMap: "say" repeats the term unchanged/],
      [{ PlotMap: { say: "พล็อตแมป", why: "r", try: "พลอตแมป" } }, thai, /^lexicon: PlotMap: "try" is a list of spellings/],
      [{ PlotMap: { say: "พล็อตแมป", why: "r", try: ["พลอต ๑"] } }, thai, /^lexicon: PlotMap: "try" is a list of spellings/],
    ];
    for (const [raw, lang, re] of cases) expect(() => parseLexicon(raw, lang)).toThrow(re);
    // English has no digits of its own: a Thai digit in `say` is its writer's business there
    expect(parseLexicon({ "Hose 2": { say: "Hose ๒", why: "r" } }, en).lexicon).toEqual({ "Hose 2": "Hose ๒" });
  });
});

describe("sentenceStarts()", () => {
  test("a sentence opens at its tag; words ahead of every tag make a sentence that opens at 0", () => {
    expect(sentenceStarts("[calm] dig here [slow, warm] then water")).toEqual([{ at: 0, text: "dig here" }, { at: 16, text: "then water" }]);
    expect(sentenceStarts("first [calm] second")).toEqual([{ at: 0, text: "first" }, { at: 6, text: "second" }]);
    // adjacent tags open a single sentence, whose index is the leftmost tag's
    expect(sentenceStarts("[calm] [slow] words")).toEqual([{ at: 0, text: "words" }]);
    // a tag with nothing after it opens nothing
    expect(sentenceStarts("words [calm]")).toEqual([{ at: 0, text: "words" }]);
  });

  test("in a fixture clip every sentence opens on a tag", () => {
    const c = byKey.get("rota/2")!;
    const st = sentenceStarts(c.tts);
    expect(st.map((x) => x.text)).toEqual(c.sentences);
    expect(st).toHaveLength(2);
    for (const x of st) expect(c.tts[x.at]).toBe("[");
  });
});

describe("the marks notes.ts shares with the parser", () => {
  test("TAG keeps no state and keeps the tag in a split; STAGE and CUE read a trimmed line", () => {
    expect(TAG.global).toBe(false);
    expect("[a] x [b, c] y".split(TAG)).toEqual(["", "[a]", " x ", "[b, c]", " y"]);
    expect([TAG.test("[calm] x"), TAG.test("[calm] x"), TAG.test("[Calm] x")]).toEqual([true, true, false]);
    expect(["(ชี้ที่ข้อแรก)", "(▸ Pick a free slot)", "[a] (not a stage line)", "(open"].map((l) => STAGE.test(l))).toEqual([true, true, false, false]);
    expect(["(▸ Pick a free slot)", "(ชี้ที่ข้อแรก)", "(▸Pick)"].map((l) => CUE.test(l))).toEqual([true, false, false]);
  });
});
