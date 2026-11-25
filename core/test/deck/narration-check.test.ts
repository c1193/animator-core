// The script check (core/src/deck/narration/check.ts): `anim deck script-check`, and the gate of every narrate run.
// Each rule on the narrated fixture (a temporary copy staged by ./narration/stage.ts, never the fixture in place) or on
// a small invented deck in a temporary folder, with the script as a second language's notes (fact parity on) and as
// the slides' own notes (off); the holds it reads from deck.yaml, held to what each layout's own build gives by
// mounting the layouts in happy-dom; the rules file; the owner-rewrite line. Nothing here is voiced.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { narrationData } from "../../src/deck/build.ts";
import {
  checkScript, findingText, layoutHolds, loadRules, ownerRewrite, ownerRewriteLine, scriptCheck, slideHolds, videoHolds,
  type Finding, type ScriptCheck,
} from "../../src/deck/narration/check.ts";
import { loadNarration, narrationClips, sentHash } from "../../src/deck/narration/config.ts";
import { spokenChars, type Manifest } from "../../src/deck/narration/script.ts";
import { narrate, type NarrateOptions } from "../../src/deck/narration/narrate.ts";
import { LAYOUTS } from "../../src/deck/runtime/layouts/index.ts";
import { FRAME } from "../../src/deck/runtime/motion.ts";
import type { ImageRef, Mark, SlideCtx, SlideResult } from "../../src/deck/runtime/types.ts";
import { DeckSpecError, LAYOUT_NAMES, loadDeck, type LayoutName, type SlideSpec } from "../../src/deck/spec.ts";
import { gsap } from "../../src/kit/util.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { createTextHelper } from "../../src/runtime/thai-spans.ts";
import type { TtsProvider } from "../../src/tts/types.ts";
import { CLIP_SECONDS, stageNarrated, type Staged } from "./narration/stage.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url)); // animationTool root

let staged: Staged;
beforeAll(async () => {
  staged = await stageNarrated();
});
const temps: string[] = [];
afterAll(() => {
  staged?.dispose();
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
/** An empty credential folder: no key can be found in it. */
const NO_KEYS = mkdtempSync(join(tmpdir(), "script-check-no-keys-"));
temps.push(NO_KEYS);

/** narrate() on a deck with a voice that must never be asked, no keys and no network; its lines collected. */
async function narrateAt(deck: string, opts: NarrateOptions) {
  const refuse: TtsProvider = {
    name: "fake",
    synthesize: async () => {
      throw new Error("the voice must not be called");
    },
  };
  const noFetch = (async () => {
    throw new Error("no request may leave this test");
  }) as unknown as typeof fetch;
  const out: string[] = [];
  const err: string[] = [];
  const code = await narrate(deck, opts, { out: (l) => out.push(l), err: (l) => err.push(l), provider: refuse, credentialDir: NO_KEYS, fetch: noFetch });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
/** scriptCheck() in-process: its exit code and its stdout lines. */
async function scriptCheckAt(deck: string, o: { times?: boolean } = {}) {
  const out: string[] = [];
  const code = await scriptCheck(deck, o, { out: (l) => out.push(l), err: () => {} });
  return { code, out };
}

/** A finding as script-check prints it. */
const line = (f: Finding) => `${f.level}: ${findingText(f)}`;
const lines = (r: ScriptCheck) => r.findings.map(line);

/** [file of the staged copy, text that is in it once, its replacement] */
type Edit = [file: string, from: string, to: string];
/** checkScript on the staged fixture with `edits` made; every file is put back afterwards. */
async function checkWith(edits: Edit[], o: { slides?: string[] } = {}): Promise<ScriptCheck> {
  const saved = new Map<string, string>();
  try {
    for (const [file, from, to] of edits) {
      const path = join(staged.dir, file);
      const text = readFileSync(path, "utf8");
      if (!saved.has(path)) saved.set(path, text);
      expect(text.split(from)).toHaveLength(2);
      writeFileSync(path, text.replace(from, to));
    }
    const deck = await loadDeck(staged.deck);
    return await checkScript(deck, loadNarration(deck), o);
  } finally {
    for (const [path, text] of saved) writeFileSync(path, text);
  }
}

/** A deck folder of its own in a new temporary folder: deck.yaml and the other files given (paths in it). Returns deck.yaml. */
function deckOf(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "script-check-"));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return join(dir, "deck.yaml");
}
async function checkAt(path: string, o: { slides?: string[] } = {}) {
  const deck = await loadDeck(path);
  const n = loadNarration(deck);
  return { n, r: await checkScript(deck, n, o) };
}

/** An invented one-language deck: the script is the slides' own notes, so there is no fact parity. */
const ONE_LANGUAGE = (lang = "en", steps = `      Hold 1 (fill): [calm] Fill the can at the tap.

      Hold 2 (walk): [plain] Walk the row once.

      Hold 3 (log): [warm] Log the time on the board.`) => `meta:
  title: One language
  aspect: "16:9"
  lang: ${lang}
  narration: { lang: ${lang} }
slides:
  - id: open
    layout: statement
    text: Two taps for the garden
    notes: |-
      Hold 1: [calm] We have 38 plots and two taps.
  - id: steps
    layout: bullets
    title: Three steps
    build: each
    items: [Fill the can, Walk the row, Log the time]
    notes: |-
${steps}
`;

describe("the narrated fixture", () => {
  test("is clean: no error, no warning; every slide's holds are known, and the owner-rewrite line is read", async () => {
    const r = await checkWith([]);
    expect(lines(r)).toEqual([]);
    expect([r.errors, r.warnings]).toEqual([0, 0]);
    expect(r.slides.map((s) => [s.id, s.appendix, s.holds, s.paragraphs, s.clips])).toEqual([
      ["welcome", false, { min: 1, max: 1 }, 1, 1],
      ["rota", false, { min: 3, max: 3 }, 3, 3],
      ["booking", false, { min: 2, max: 2 }, 2, 4],
      ["thanks", false, { min: 1, max: 1 }, 1, 1],
      ["pump", true, { min: 1, max: 1 }, 1, 1],
    ]);
    expect(r.rewrite).toEqual({ file: join(staged.dir, "notes.th.yaml"), date: "2026-02-03" });
    // with no audio, every slide's speech is estimated from what the voice is sent
    const deck = await loadDeck(staged.deck);
    const n = loadNarration(deck);
    const welcome = narrationClips(deck, n).find((c) => c.key === "welcome/1")!;
    expect(r.slides[0]!.chars).toBe(welcome.tts.length);
    expect(r.slides.every((s) => s.measured === 0)).toBe(true);
  });
});

describe("the holds of a slide", () => {
  test("from deck.yaml: one, one per item, row or phase under build, a figure's picture then one per spot; a scene's are unknown", () => {
    const of = (layout: LayoutName | undefined, params: Record<string, unknown>) => layoutHolds({ layout, params });
    expect(of("statement", { text: "x" })).toBe(1);
    expect(of("bullets", { items: ["a", "b", "c"] })).toBe(1);
    expect(of("bullets", { items: ["a", "b", "c"], build: "each" })).toBe(3);
    expect(of("table", { columns: ["a"], rows: [["1"], ["2"]], build: "rows" })).toBe(2);
    expect(of("timeline", { phases: [{ label: "a" }, { label: "b" }], build: "each" })).toBe(2);
    expect(of("figure", { src: "x.png" })).toBe(1);
    expect(of("figure", { src: "x.png", spots: [{}, {}] })).toBe(3);
    expect(of(undefined, {})).toBeUndefined();
    expect(of("video", {})).toBeUndefined();
  });

  test("a scene slide: the check says why it cannot tell", async () => {
    const scene = { id: "s", scene: "/x/scene.ts", transition: "swap", chrome: true, appendix: false, params: {} } as SlideSpec;
    expect(await slideHolds(scene)).toEqual({ why: "a scene, whose holds are known only in the browser" });
  });

  test("a video slide: its hold marks, then the clip's end; a hold mark near the end leaves one hold open", async () => {
    const deck = await loadDeck(staged.deck);
    const booking = deck.spec.slides.find((s) => s.id === "booking")!;
    expect(await videoHolds(booking)).toEqual({ min: 2, max: 2 });
    const marks = (list: Mark[], cut: { from?: number; to?: number } = {}) => ({ params: { ...booking.params, ...cut, marks: list } });
    expect(await videoHolds(marks([]))).toEqual({ min: 1, max: 1 });
    expect(await videoHolds(marks([{ t: 0, hold: true }, { t: 3, hold: true }]))).toEqual({ min: 3, max: 3 });
    // the clip is 6 s long: a hold mark on its last frames may be the end's own hold
    expect(await videoHolds(marks([{ t: 0, hold: true }, { t: CLIP_SECONDS - 0.02, hold: true }]))).toEqual({ min: 2, max: 3 });
    // a cut from 1 s to 4 s is 3 s long: a hold at 2.98 s is by its end, one at 1 s is not
    expect(await videoHolds(marks([{ t: 2.98, hold: true }], { from: 1, to: 4 }))).toEqual({ min: 1, max: 2 });
    expect(await videoHolds(marks([{ t: 1, hold: true }], { from: 1, to: 4 }))).toEqual({ min: 2, max: 2 });
    // half a second before the end is not clear of it
    expect(await videoHolds(marks([{ t: 0, hold: true }, { t: CLIP_SECONDS - 0.5, hold: true }]))).toEqual({ min: 2, max: 3 });
    // a file that is no clip: both counts stay open
    expect(await videoHolds({ params: { ...booking.params, src: staged.deck } })).toEqual({ min: 1, max: 2 });
  });
});

describe("layoutHolds says what each layout's own build gives", () => {
  // Each layout is mounted as the player mounts it, and its holds counted: the check's reading of deck.yaml must not
  // drift from the layouts.
  const IMG: ImageRef = { url: "media/0a1b2c3d-plan.png", w: 320, h: 180 };
  const two = [{ heading: "Before", text: "On paper" }, { heading: "After", text: "On a board" }];
  const CASES: [LayoutName, Record<string, unknown>][] = [
    ["title", { kicker: "Spring" }],
    ["statement", { text: "One tap for the whole garden" }],
    ["end", { lines: ["Thank you"] }],
    ["agenda", { items: [{ label: "Where we are" }, { label: "What changes" }] }],
    ["bullets", { items: ["Fill", "Walk", "Log"] }],
    ["bullets", { items: ["Fill", "Walk", "Log"], build: "each" }],
    ["columns", { items: two }],
    ["columns", { items: two, build: "each" }],
    ["stats", { items: [{ value: 12, label: "Plots" }, { value: 3, label: "Taps" }] }],
    ["stats", { items: [{ value: 12, label: "Plots" }, { value: 3, label: "Taps" }], build: "each" }],
    ["timeline", { phases: [{ label: "Dig" }, { label: "Plant" }, { label: "Water" }], build: "each" }],
    ["timeline", { total: 10, unit: "W", phases: [{ label: "Dig", from: 0, to: 4 }, { label: "Plant", from: 4, to: 10 }], build: "each" }],
    ["timeline", { total: 10, unit: "W", phases: [{ label: "Dig", from: 0, to: 4 }, { label: "Plant", from: 4, to: 10 }] }],
    ["table", { columns: ["Plot", "Slot"], rows: [["A", "Mon"], ["B", "Tue"], ["C", "Wed"]], build: "rows" }],
    ["table", { columns: ["Plot", "Slot"], rows: [["A", "Mon"], ["B", "Tue"]] }],
    ["figure", { src: IMG }],
    ["figure", { src: IMG, spots: [{ x: 10, y: 10, w: 50, h: 20, label: "This plot" }, { x: 200, y: 100, w: 80, h: 40, label: "That tap" }] }],
  ];
  /** Any text, cut at its spaces (the build segments Thai; these samples are English). */
  const text: SlideCtx["text"] = { th: (el, t, o) => createTextHelper({ [t]: t.split(/( )/).filter((x) => x !== "") }).th(el, t, o) };
  const SAFE = SAFE_AREA["16:9"];

  test("the cases cover every layout but video (whose holds are its marks and clip)", () => {
    expect(new Set(CASES.map((c) => c[0]))).toEqual(new Set(LAYOUT_NAMES.filter((l) => l !== "video")));
  });

  test.each(CASES)("%s %j", (layout, params) => {
    document.body.innerHTML = "";
    const root = document.createElement("div");
    document.body.append(root);
    const chrome = layout !== "title" && layout !== "end";
    const ctx: SlideCtx = {
      size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...SAFE },
      content: chrome ? { ...FRAME.content } : { x: SAFE.left, y: SAFE.top, w: 1920 - SAFE.left - SAFE.right, h: 1080 - SAFE.top - SAFE.bottom },
      text, camera: createCamera(root, { w: 1920, h: 1080 }), gsap, params: structuredClone(params), slide: { id: layout, title: "A slide title" },
    };
    const out = LAYOUTS[layout]!.mount(root, ctx) as SlideResult;
    const holds = out.holds ?? [];
    expect(holds.at(-1)).toBeCloseTo(out.tl.duration(), 6);
    expect(layoutHolds({ layout, params })).toBe(new Set(holds.map((h) => h.toFixed(3))).size);
  });
});

describe("errors: structural, and they stop narrate", () => {
  test("a slide with no script; under --slide, a slide outside it is never missing", async () => {
    const drop: Edit = ["notes.th.yaml", "thanks: |-\n  Hold 1: [warm] ขอบคุณที่ฟังครับ\n\n", ""];
    expect(lines(await checkWith([drop]))).toEqual(["error: thanks: no script: notes.th.yaml has no entry for this slide"]);
    const some = await checkWith([drop], { slides: ["welcome", "pump"] });
    expect(lines(some)).toEqual([]);
    expect(some.slides.map((s) => s.id)).toEqual(["welcome", "pump"]);
  });

  test("a slide whose script has no Hold N paragraph, which the parser gives no clip and no word", async () => {
    const r = await checkWith([["notes.th.yaml", "thanks: |-\n  Hold 1: [warm]", "thanks: |-\n  [warm]"]]);
    expect(lines(r)).toEqual(['error: thanks: no "Hold N" paragraph, so nothing on this slide is voiced: what is said at hold N goes in a paragraph that starts "Hold N:"']);
  });

  test("a hold more than the slide has, or one fewer, against the slide itself", async () => {
    const more = await checkWith([["notes.th.yaml", "ไว้แล้ว\n\n  ห้ามพูด:", "ไว้แล้ว\n\n  Hold 4 (extra): [calm] ข้อนี้ไม่มีบนสไลด์\n\n  ห้ามพูด:"]]);
    expect(lines(more)).toEqual(["error: rota Hold 4: the slide has 3 holds, so no key press ever lands on this paragraph"]);
    const fewer = await checkWith([["notes.th.yaml", "  Hold 3 (board): [plain] กระดานข้างประตูบอกไว้แล้ว\n\n", ""]]);
    expect(lines(fewer)).toEqual(["error: rota Hold 3: no paragraph, so this hold is silent: the slide has 3 holds"]);
  });

  test("the same with the script as the slides' own notes: held to the slide, with no notes to compare", async () => {
    const clean = await checkAt(deckOf({ "deck.yaml": ONE_LANGUAGE() }));
    expect(clean.n.parity).toBe(false);
    expect(lines(clean.r)).toEqual([]);
    const four = ONE_LANGUAGE("en", `      Hold 1 (fill): [calm] Fill the can at the tap.

      Hold 2 (walk): [plain] Walk the row once.

      Hold 3 (log): [warm] Log the time on the board.

      Hold 4 (more): [calm] There is no fourth step.`);
    expect(lines((await checkAt(deckOf({ "deck.yaml": four }))).r)).toEqual(["error: steps Hold 4: the slide has 3 holds, so no key press ever lands on this paragraph"]);
    const two = ONE_LANGUAGE("en", `      Hold 1 (fill): [calm] Fill the can at the tap.

      Hold 3 (log): [warm] Log the time on the board.`);
    expect(lines((await checkAt(deckOf({ "deck.yaml": two }))).r)).toEqual(["error: steps Hold 2: no paragraph, so this hold is silent: the slide has 3 holds"]);
  });

  test("a slide that loses a press: the script's last hold is past it, with the script in a second language or not", async () => {
    // rota loses an item (build: each), so it has two holds; the Thai script and the English notes still have three
    const r = await checkWith([["deck.yaml", "      - The board by the gate shows this week\n", ""]]);
    expect(lines(r)).toEqual([
      "error: rota Hold 3: the slide has 2 holds, so no key press ever lands on this paragraph",
      "warning: rota: the slide's own notes do not follow its 2 holds: Hold 3 there, past the slide's 2 holds",
    ]);
    const one = await checkAt(deckOf({ "deck.yaml": ONE_LANGUAGE().replace("items: [Fill the can, Walk the row, Log the time]", "items: [Fill the can, Walk the row]") }));
    expect(lines(one.r)).toEqual(["error: steps Hold 3: the slide has 2 holds, so no key press ever lands on this paragraph"]);
  });

  test("own notes that lack a hold of the slide: a warning, since that hold of the script goes unchecked", async () => {
    const r = await checkWith([["deck.yaml", "\n\n      Hold 3 (board): The board by the gate shows the slots for this week.", ""]]);
    expect(lines(r)).toEqual(["warning: rota: the slide's own notes do not follow its 3 holds: no Hold 3 there, so that hold of the script gets no label or figure check"]);
  });

  test("a hold label other than the slide's own notes have", async () => {
    const r = await checkWith([["notes.th.yaml", "Hold 2 (weekly):", "Hold 2 (week):"]]);
    expect(lines(r)).toEqual(['error: rota Hold 2: the label is "week", and the slide\'s own notes have "weekly" for this hold: do the holds still line up?']);
  });

  test("a spoken line with no tag: named under the same slide id the build warns with", async () => {
    const edit: Edit = ["notes.th.yaml", "[calm] มาดูว่าเราแบ่งกันยังไง", "มาดูว่าเราแบ่งกันยังไง"];
    const r = await checkWith([edit]);
    expect(lines(r)).toEqual(["error: welcome Hold 1: this line has no [tag] in front, so it cannot be voiced (a note about the whole slide is set apart from the holds by an empty line): มาดูว่าเราแบ่งกันยังไง"]);
    // the build, through the same parser, leaves that slide silent and names it
    const path = join(staged.dir, "notes.th.yaml");
    const before = readFileSync(path, "utf8");
    try {
      writeFileSync(path, before.replace(edit[1], edit[2]));
      const warnings: string[] = [];
      const data = narrationData(await loadDeck(staged.deck), warnings);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toStartWith(`narration: slide "${r.findings[0]!.slide}" plays no clip`);
      expect(Object.keys(data!.sent).some((k) => k.startsWith("welcome/"))).toBe(false);
    } finally {
      writeFileSync(path, before);
    }
  });

  test("a square bracket that is not a tag, at the start of a line or inside it, is named as such", async () => {
    const start = await checkWith([["notes.th.yaml", "[calm] มาดูว่า", "[Calm] มาดูว่า"]]);
    expect(lines(start)).toEqual(['error: welcome Hold 1: "[Calm]" is not a [tag] (lower-case English letters, spaces, commas, apostrophes and hyphens in square brackets), so the voice would read it out: [Calm] มาดูว่าเราแบ่งกันยังไง']);
    const inside = await checkWith([["notes.th.yaml", "[calm] มาดูว่า", "[calm] มาดู [ok?] ว่า"]]);
    expect(lines(inside)).toEqual(['error: welcome Hold 1: "[ok?]" is not a [tag] (lower-case English letters, spaces, commas, apostrophes and hyphens in square brackets), so the voice would read it out: [calm] มาดู [ok?] ว่าเราแบ่งกันยังไง']);
  });

  test("a hold where nothing is said", async () => {
    const r = await checkWith([["notes.th.yaml", "Hold 3 (board): [plain] กระดานข้างประตูบอกไว้แล้ว", "Hold 3 (board): (ชี้ที่กระดาน)"]]);
    expect(lines(r)).toEqual(["error: rota Hold 3: nothing is said at this hold: its lines are all stage or cue lines"]);
  });

  test("digits of the language's own script in spoken text (th), and none of that in English", async () => {
    const r = await checkWith([["notes.th.yaml", "[warm] สวัสดีครับ 40 แปลง", "[warm] สวัสดีครับ ๔๐ แปลง"]]);
    // the figure itself is the same as the notes' 40: no parity warning
    expect(lines(r)).toEqual(["error: welcome Hold 1: th digits in spoken text: write figures with 0-9, which is what the voice is sent"]);
    const en = await checkAt(deckOf({ "deck.yaml": ONE_LANGUAGE().replace("We have 38 plots", "We have ๓๘ plots") }));
    expect(lines(en.r)).toEqual([]);
  });

  test("a placeholder in angle brackets left in a spoken line, as the starter script has them; outside speech it is no matter", async () => {
    const r = await checkWith([["notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "[warm] <thanks, and the invitation to ask>"]]);
    expect(lines(r)).toEqual(['error: thanks Hold 1: a placeholder left in the script: "<thanks, and the invitation to ask>" stands where the words to say go, and the voice would read it out']);
    // two on one line, the second after a tag, are one error naming the first
    const two = await checkWith([["notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "[warm] <a> ครับ [calm] <b>"]]);
    expect(lines(two).filter((l) => l.includes("placeholder"))).toEqual(['error: thanks Hold 1: a placeholder left in the script: "<a>" stands where the words to say go, and the voice would read it out']);
    // a paragraph about the whole slide, or a stage line, is never voiced
    const aside = await checkWith([
      ["notes.th.yaml", "ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน", "ห้ามพูด: <who asked for the change>"],
      ["notes.th.yaml", "(ชี้ที่ข้อแรก)", "(<point at the first item>)"],
    ]);
    expect(lines(aside)).toEqual([]);
  });

  test("a pattern the rules file forbids", async () => {
    const r = await checkWith([["notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "[warm] ขอบคุณที่ฟังครับ TODO"]]);
    expect(lines(r)).toEqual(['error: thanks Hold 1: the rules file forbids this in speech: a placeholder left in ("TODO")']);
  });

  test("a cue line off a video slide", async () => {
    const r = await checkWith([["notes.th.yaml", "(ชี้ที่ข้อแรก)", "(▸ Pick a free slot)"]]);
    expect(lines(r)).toEqual(['error: rota Hold 1: "(▸ …)" lines are for video slides, and this slide has no clip: nothing waits for the caption, and the line is dropped like a stage direction: (▸ Pick a free slot)']);
  });

  test("cue lines must be the captions of the marks, in order, in whichever holds they stand", async () => {
    const changed = await checkWith([["notes.th.yaml", "(▸ The board shows it at once)", "(▸ The board shows it)"]]);
    expect(lines(changed)).toEqual(['error: booking: the cue lines are not the captions of the marks, in order: the marks have "Pick a free slot", "The board shows it at once"; the script has "Pick a free slot", "The board shows it"']);
    const none = await checkWith([["notes.th.yaml", "  (▸ Pick a free slot)\n", ""], ["notes.th.yaml", "  (▸ The board shows it at once)\n", ""]]);
    expect(lines(none)).toEqual(['error: booking: the cue lines are not the captions of the marks, in order: the marks have "Pick a free slot", "The board shows it at once"; the script has none']);
    // the first cue moved up into Hold 1: still the captions in order
    const moved = await checkWith([
      ["notes.th.yaml", "  (รอให้คลิปขึ้นภาพแรก)\n", "  (▸ Pick a free slot)\n  [calm] เลือกช่วงที่ว่าง\n"],
      ["notes.th.yaml", "Hold 2: [plain] เริ่มจากตาราง\n  (▸ Pick a free slot)\n  [calm] เลือกช่วงที่ว่าง\n", "Hold 2: [plain] เริ่มจากตาราง\n"],
    ]);
    expect(lines(moved)).toEqual([]);
  });
});

describe("a scene slide, whose holds only the browser knows", () => {
  // An invented deck of one scene slide: spec.ts asks only that its module exists, and nothing here loads it. The
  // slide's own notes are English; the script is its Thai notes, so the script is held to those notes' holds.
  const OWN = `      Hold 1 (gate): Open the gate.

      Hold 2 (tap): Turn the tap twice.

      Hold 3 (log): Write the time on the board.`;
  const THAI = `walk: |-
  Hold 1 (gate): [calm] เปิดประตูสวน

  Hold 2 (tap): [plain] หมุนก๊อกสองรอบ

  Hold 3 (log): [warm] จดเวลาไว้บนกระดาน
`;
  const deckYaml = (notesLang: string, notes = OWN) => `meta:
  title: A scene
  aspect: "16:9"
  lang: en
  notes: { th: notes.th.yaml }
  narration: { lang: ${notesLang} }
slides:
  - id: walk
    scene: scenes/walk.ts
    notes: |-
${notes}
`;
  const sceneDeck = (script = THAI) =>
    deckOf({ "deck.yaml": deckYaml("th"), "notes.th.yaml": script, "scenes/walk.ts": "export default {};\n" });
  const DROPPED = THAI.replace("\n\n  Hold 3 (log): [warm] จดเวลาไว้บนกระดาน", "");
  const ADDED = `${THAI.trimEnd()}\n\n  Hold 4 (lock): [calm] ล็อกประตูก่อนกลับ\n`;
  const UNPINNED = "holds not known here for walk (a scene, whose holds are known only in the browser): anim deck check compares the notes with the holds it counts in the browser";

  test("the script is held to the slide's own notes: a hold dropped, or one added, is an error", async () => {
    const clean = await checkAt(sceneDeck());
    expect(clean.n.parity).toBe(true);
    expect(lines(clean.r)).toEqual([]);
    expect(clean.r.slides.map((s) => [s.id, s.holds, s.why, s.paragraphs])).toEqual([["walk", undefined, "a scene, whose holds are known only in the browser", 3]]);
    expect(DROPPED).not.toContain("Hold 3");
    expect(lines((await checkAt(sceneDeck(DROPPED))).r)).toEqual(["error: walk Hold 3: no paragraph, though the slide's own notes have one"]);
    expect(lines((await checkAt(sceneDeck(ADDED))).r)).toEqual(["error: walk Hold 4: the slide's own notes have no such hold"]);
  });

  test("narrate stops on a dropped hold, a dry run too: exit 1, nothing sent or written", async () => {
    const path = sceneDeck(DROPPED);
    for (const opts of [{ dryRun: true }, {}]) {
      const r = await narrateAt(path, opts);
      expect(r.code).toBe(1);
      expect(r.err).toContain("anim deck narrate: error: walk Hold 3: no paragraph, though the slide's own notes have one");
      expect(r.err).toContain("the script check found 1 error");
      expect(r.out).toBe("");
    }
    expect(existsSync(join(dirname(path), "narration"))).toBe(false);
    expect(existsSync(join(dirname(path), "cache"))).toBe(false);
  });

  test("script-check and narrate --dry-run each name the scene whose holds they cannot tell", async () => {
    const path = sceneDeck();
    const sc = await scriptCheckAt(path, { times: true });
    expect(sc.code).toBe(0);
    expect(sc.out).toContain(UNPINNED);
    expect(sc.out.join("\n")).toMatch(/^walk +\? +3 /m);
    const dry = await narrateAt(path, { dryRun: true });
    expect(dry.code).toBe(0);
    expect(dry.out.split("\n")).toContain(UNPINNED);
  });

  test("with the script as the slides' own notes, nothing here holds it: a fourth hold passes, and the line still says so", async () => {
    const four = `      Hold 1 (gate): [calm] Open the gate.

      Hold 2 (tap): [plain] Turn the tap twice.

      Hold 3 (log): [warm] Write the time on the board.

      Hold 4 (lock): [calm] Lock the gate on the way out.`;
    const path = deckOf({ "deck.yaml": deckYaml("en", four).replace("  notes: { th: notes.th.yaml }\n", ""), "scenes/walk.ts": "export default {};\n" });
    const { n, r } = await checkAt(path);
    expect(n.parity).toBe(false);
    expect(lines(r)).toEqual([]);
    expect((await scriptCheckAt(path)).out).toContain(UNPINNED);
  });
});

describe("warnings: printed, and they stop nothing", () => {
  test("a rounded figure and a record id that differ from the slide's own notes: one warning per hold", async () => {
    const r = await checkWith([["deck.yaml", "Our 40 plots", "Our 38 plots"], ["notes.th.yaml", "แปลง B-12", "แปลง B-13"]]);
    expect(lines(r)).toEqual([
      "warning: welcome Hold 1: figures or ids differ from the slide's own notes: those notes have 38, the script does not; the script has 40, those notes do not (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)",
      "warning: pump Hold 1: figures or ids differ from the slide's own notes: those notes have B-12, the script does not; the script has B-13, those notes do not (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)",
    ]);
    expect(r.errors).toBe(0);
  });

  test("parity.skipSource, parity.skip and parity.sayAs", async () => {
    const pump = "Hold 1: The pump by plot B-12 uses about 40 kWh a month.";
    // a line the rules mark as no speech carries no figure to say
    const ref: Edit = ["deck.yaml", pump, `${pump}\n      Reference only: the bill was 1,200 last month.`];
    expect(lines(await checkWith([ref]))).toEqual([]);
    const noSkip: Edit = ["script-rules.yaml", 'skipSource: ["^(Reference only|If asked)\\\\b"]', "skipSource: []"];
    expect(lines(await checkWith([ref, noSkip]))).toEqual([
      "warning: pump Hold 1: figures or ids differ from the slide's own notes: those notes have 1,200, the script does not (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)",
    ]);
    // a figure the script may leave out
    const since: Edit = ["deck.yaml", pump, "Hold 1: The pump by plot B-12 uses about 40 kWh a month, since 2024."];
    expect(lines(await checkWith([since]))).toHaveLength(1);
    expect(lines(await checkWith([since, ["script-rules.yaml", "skip: []", 'skip: ["2024"]']]))).toEqual([]);
    // a written form the script says another way
    const time: Edit = ["deck.yaml", "Hold 1: Thank you for listening.", "Hold 1: Thank you for listening. The tap opens at 06:30."];
    const sayAs: Edit = ["script-rules.yaml", "sayAs: {}", 'sayAs: { "06:30": หกโมงครึ่ง }'];
    expect(lines(await checkWith([time]))).toEqual([
      "warning: thanks Hold 1: figures or ids differ from the slide's own notes: those notes have 06 30, the script does not (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)",
    ]);
    expect(lines(await checkWith([time, sayAs]))).toEqual([
      "warning: thanks Hold 1: \"06:30\" of the slide's own notes is said \"หกโมงครึ่ง\" (parity.sayAs in the rules file), and the script does not say that",
    ]);
    expect(lines(await checkWith([time, sayAs, ["notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "[warm] ขอบคุณที่ฟังครับ ก๊อกเปิดหกโมงครึ่ง"]]))).toEqual([]);
  });

  test("with the script as the slides' own notes, nothing is compared: no parity, no labels", async () => {
    const { r } = await checkAt(deckOf({ "deck.yaml": ONE_LANGUAGE().replace("Hold 2 (walk)", "Hold 2 (stroll)") }));
    expect(lines(r)).toEqual([]);
  });

  test("speech over a slide's budget: estimated before audio, the clips' own length after (a voice other than fake)", async () => {
    const budget: Edit = ["deck.yaml", "    title: The watering rota\n", "    title: The watering rota\n    budget: 0.05\n"];
    // the check reads the deck's voice and never calls it: no key is needed and nothing is sent
    const real: Edit = ["voice.yaml", "provider: fake\nmodel: fake-tone\nvoice: tone", "provider: elevenlabs\nmodel: test-model\nvoice: test-voice"];
    const before = await checkWith([budget]);
    expect(lines(before)).toEqual([`warning: rota: the slide's budget is 3 s, and its speech takes about ${Math.round(before.slides[1]!.seconds)} s (estimated at 13 chars/s)`]);
    expect(before.slides[1]!.seconds).toBeGreaterThan(3);

    // a manifest of rota's clips, voiced from today's words: their length counts, not the estimate
    const deck = await loadDeck(staged.deck);
    const rota = narrationClips(deck, loadNarration(deck)).filter((c) => c.slide === "rota");
    const audio = join(staged.dir, "narration", "th");
    const manifest = (secs: number, sent = (tts: string) => sentHash(tts)): Manifest =>
      Object.fromEntries(rota.map((c) => [c.key, { file: `${c.key.replace(/\//g, "-")}.mp3`, sent: sent(c.tts), duration: secs, sentences: [] }]));
    mkdirSync(audio, { recursive: true });
    try {
      writeFileSync(join(audio, "manifest.json"), JSON.stringify(manifest(0.5)));
      const short = await checkWith([budget, real]);
      expect(lines(short)).toEqual([]);
      expect([short.slides[1]!.seconds, short.slides[1]!.measured]).toEqual([1.5, 3]);
      writeFileSync(join(audio, "manifest.json"), JSON.stringify(manifest(2)));
      expect(lines(await checkWith([budget, real]))).toEqual(["warning: rota: the slide's budget is 3 s, and its speech takes about 6 s (the clips' own length)"]);
      // audio voiced from other words does not count: back to the estimate
      writeFileSync(join(audio, "manifest.json"), JSON.stringify(manifest(0.5, () => "0123456789ab")));
      expect((await checkWith([budget, real])).slides[1]!.measured).toBe(0);
    } finally {
      rmSync(join(staged.dir, "narration"), { recursive: true, force: true });
    }
  });

  test("with the fake voice the speech stays the estimate, marked as such: a test tone's length is not speech time", async () => {
    const deck = await loadDeck(staged.deck);
    const n = loadNarration(deck);
    expect(n.voice.provider).toBe("fake");
    const rota = narrationClips(deck, n).filter((c) => c.slide === "rota");
    // entries voiced from today's words, each 9 s long: with any other voice they would be the slide's speech time
    const m: Manifest = Object.fromEntries(rota.map((c) => [c.key, { file: `${c.key.replace(/\//g, "-")}.mp3`, sent: sentHash(c.tts), duration: 9, sentences: [] }]));
    const audio = join(staged.dir, "narration", "th");
    mkdirSync(audio, { recursive: true });
    try {
      writeFileSync(join(audio, "manifest.json"), JSON.stringify(m));
      const r = await checkWith([]);
      const slide = r.slides.find((x) => x.id === "rota")!;
      expect(slide.measured).toBe(0);
      expect(slide.seconds).toBeCloseTo(rota.reduce((a, c) => a + spokenChars(c.tts), 0) / n.charsPerSec, 6);
      const { out } = await scriptCheckAt(staged.deck, { times: true });
      expect(out.join("\n")).toMatch(/^rota +3 +3 +~8 s /m);
      expect(out.find((l) => l.startsWith("main slides:"))).toContain("(estimated at 13 chars/s)");
    } finally {
      rmSync(join(staged.dir, "narration"), { recursive: true, force: true });
    }
  });

  test("a tag in a paragraph about the whole slide, and round brackets inside a spoken line", async () => {
    const r = await checkWith([
      ["notes.th.yaml", "ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน", "[calm] ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน"],
      ["notes.th.yaml", "[warm] ขอบคุณที่ฟังครับ", "[warm] ขอบคุณ (มาก) ที่ฟังครับ"],
    ]);
    expect(lines(r)).toEqual([
      'warning: rota: a [tag] in a paragraph without "Hold N:", which is never voiced; if it is speech, give it its "Hold N:": [calm] ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน',
      "warning: thanks Hold 1: round brackets in a spoken line are said aloud; a stage direction takes a whole line of its own: ขอบคุณ (มาก) ที่ฟังครับ",
    ]);
  });

  test("the filler rules of a rules file: per sentence, spaced, away from figures, and how often; only a whole word counts", async () => {
    const talk = ONE_LANGUAGE().replace("  narration: { lang: en }", "  narration: { lang: en, rules: rules.yaml }").replace(
      "      Hold 1: [calm] We have 38 plots and two taps.",
      "      Hold 1: [calm] So um, we start here.\n      [plain] Then um um we go on.\n      [warm] We have um 40 plots.\n" +
        "      [plain] We count the number of plots, in summary a drum of water.\n      [calm] That is all um",
    );
    const rules = "filler: { word: um, perSentence: 1, spaced: true, awayFromFacts: [10, 30], minSeconds: 20 }\n";
    const path = deckOf({ "deck.yaml": talk, "rules.yaml": rules });
    const { r } = await checkAt(path);
    // "number", "summary" and "drum" hold the letters, not the word: no warning, and they are not counted
    expect(lines(r)).toEqual([
      'warning: open Hold 1: "um" must stand alone inside a sentence, with a space before it and after it: So «um», we start here.',
      'warning: open Hold 1: 2 × "um" in one sentence, where the rules allow 1: Then um um we go on.',
      'warning: open Hold 1: "um" too close to a figure or a record id (the rules keep 10 characters before it and 30 after it clear): We have «um» 40 plots.',
      'warning: open Hold 1: "um" must stand alone inside a sentence, with a space before it and after it: That is all «um»',
      `warning: open: 5 × "um" in about ${Math.round(r.slides[0]!.seconds)} s of speech, where the rules allow one per 20 s at most`,
    ]);
    expect(r.slides.map((s) => s.filler)).toEqual([5, 0]);
    // script-check's lines for the count across the main slides, and for a script file with no owner-rewrite line
    const { code, out } = await scriptCheckAt(path);
    expect(code).toBe(0);
    const secs = r.slides.reduce((a, s) => a + s.seconds, 0);
    expect(out).toContain(`filler "um": 5 across the main slides, about one per ${Math.round(secs / 5)} s of speech`);
    expect(out).toContain(`owner-rewrite: none: the header of ${path} has no owner-rewrite line; narrate refuses a voice other than fake until the owner's rewrite is recorded there`);
    // no rules file: no filler rules
    expect(lines((await checkAt(deckOf({ "deck.yaml": talk.replace(", rules: rules.yaml", "") }))).r)).toEqual([]);
  });

  test("in a language written without word spaces (th), the filler word counts inside a run of letters, and spaced flags it there", async () => {
    const talk = ONE_LANGUAGE("th").replace("  narration: { lang: th }", "  narration: { lang: th, rules: rules.yaml }").replace(
      "      Hold 1: [calm] We have 38 plots and two taps.",
      "      Hold 1: [calm] วันนี้อืมเราเริ่มที่แปลงแรก\n      [plain] แล้ว อืม เราก็เดินต่อ",
    );
    const { r } = await checkAt(deckOf({ "deck.yaml": talk, "rules.yaml": "filler: { word: อืม, spaced: true }\n" }));
    expect(lines(r)).toEqual(['warning: open Hold 1: "อืม" must stand alone inside a sentence, with a space before it and after it: วันนี้«อืม»เราเริ่มที่แปลงแรก']);
    expect(r.slides[0]!.filler).toBe(2);
  });
});

describe("the rules file", () => {
  const rulesAt = (text: string) => {
    const dir = mkdtempSync(join(tmpdir(), "script-rules-"));
    temps.push(dir);
    writeFileSync(join(dir, "rules.yaml"), text);
    return join(dir, "rules.yaml");
  };
  const refusal = (text: string) => {
    try {
      loadRules(rulesAt(text));
    } catch (e) {
      expect(e).toBeInstanceOf(DeckSpecError);
      return (e as Error).message.replace(/^deck\.yaml: meta\.narration\.rules \([^)]*\): /, "");
    }
    return "loaded";
  };

  test("is strict: an unknown key at the top, in parity, in filler or in a forbidden entry is an error that names it", () => {
    expect(refusal("forbiden: []\n")).toBe('unknown key "forbiden" (it takes forbidden, ids, parity, filler): a misspelt key would switch its rule off without a word');
    expect(refusal("parity: { skipsource: [] }\n")).toBe('unknown key "skipsource" in parity (it takes skipSource, skip, sayAs): a misspelt key would switch its rule off without a word');
    expect(refusal("filler: { word: um, perSentense: 1 }\n")).toBe('unknown key "perSentense" in filler (it takes word, perSentence, spaced, awayFromFacts, minSeconds): a misspelt key would switch its rule off without a word');
    expect(refusal('forbidden: [{ re: x, why: y, flag: i }]\n')).toBe('unknown key "flag" in forbidden[0] (it takes re, why, flags): a misspelt key would switch its rule off without a word');
  });

  test("checks every value: patterns, flags, numbers", () => {
    expect(refusal('ids: ["(unclosed"]\n')).toStartWith("ids[0] is not a regular expression:");
    expect(refusal("forbidden: [{ re: x, why: y, flags: g }]\n")).toBe('forbidden[0].flags takes the letters i, m, s and u, got "g"');
    expect(refusal("forbidden: [{ re: x }]\n")).toBe("forbidden[0].why must be non-empty text, got undefined");
    expect(refusal("filler: { perSentence: 1 }\n")).toBe("filler.word must be non-empty text, got undefined");
    expect(refusal("filler: { word: um, awayFromFacts: [10] }\n")).toBe("filler.awayFromFacts must be [characters before, characters after], got [10]");
    expect(refusal("filler: { word: um, minSeconds: 0 }\n")).toBe("filler.minSeconds must be a number of seconds above 0, got 0");
    expect(refusal("- a list\n")).toBe('the file must be a mapping with forbidden, ids, parity, filler, got ["a list"]');
    expect(refusal("")).toBe("loaded");
  });

  test("a bad rules file stops the check, which narrate runs first", async () => {
    await expect(checkWith([["script-rules.yaml", "ids:", "idz:"]])).rejects.toThrow('unknown key "idz"');
  });

  test("the example in DECK.md loads, and its owner-rewrite line is the one the check reads", () => {
    const md = readFileSync(join(ROOT, "core/skills/animtool/DECK.md"), "utf8");
    const from = md.indexOf("The rules file holds");
    expect(from).toBeGreaterThan(0);
    const example = /```text\n([\s\S]*?)```/.exec(md.slice(from))![1]!;
    const r = loadRules(rulesAt(example));
    expect(r.forbidden.map((f) => f.why)).toEqual(["a placeholder left in", "the deck spells it color"]);
    expect(r.forbidden[1]!.re.flags).toBe("i");
    expect(r.ids.map(String)).toEqual(["/\\b[A-Z]-\\d{2}\\b/"]);
    expect(r.parity.skipSource.map(String)).toEqual(["/^(Reference only|If asked)\\b/"]);
    expect(r.filler).toEqual({ word: "um", perSentence: 1, spaced: true, awayFromFacts: [10, 30], minSeconds: 20 });
    expect(md).toContain(`\`\`\`text\n${ownerRewriteLine("2026-03-14")}\n\`\`\``);
  });
});

describe("the owner-rewrite line", () => {
  const fileOf = (text: string) => {
    const dir = mkdtempSync(join(tmpdir(), "owner-rewrite-"));
    temps.push(dir);
    writeFileSync(join(dir, "notes.th.yaml"), text);
    return join(dir, "notes.th.yaml");
  };
  test("is a comment line of the header, with a real date; anything after the date is ignored", () => {
    const f = fileOf(`# the notes\n\n${ownerRewriteLine("2026-03-14")}  the owner, on the edit page\nwelcome: x\n`);
    expect(ownerRewrite(f)).toEqual({ file: f, date: "2026-03-14" });
    const none = fileOf("# the notes\nwelcome: x\n");
    expect(ownerRewrite(none)).toEqual({ file: none });
  });
  test("a line that does not count says why: no date, a date that does not exist, or below the first entry", () => {
    const placeholder = fileOf("# owner-rewrite: <date>\nwelcome: x\n");
    expect(ownerRewrite(placeholder).problem).toBe('it gives "<date>", which is not a date (YYYY-MM-DD)');
    expect(ownerRewrite(fileOf("# owner-rewrite: 2026-02-30\nwelcome: x\n")).problem).toBe('it gives "2026-02-30", which is not a date (YYYY-MM-DD)');
    expect(ownerRewrite(fileOf("# owner-rewrite: 2026-13-45\nwelcome: x\n")).problem).toBe('it gives "2026-13-45", which is not a date (YYYY-MM-DD)');
    expect(ownerRewrite(fileOf("welcome: x\n# owner-rewrite: 2026-03-14\n")).problem).toBe("it stands below the first entry, and only the header counts");
  });
  test("a leading YAML document marker (---) is part of the header, not its end", () => {
    const after = fileOf(`---\n${ownerRewriteLine("2026-03-14")}\nwelcome: x\n`);
    expect(ownerRewrite(after)).toEqual({ file: after, date: "2026-03-14" });
    const comment = fileOf(`# the notes\n--- # the only document\n\n${ownerRewriteLine("2026-03-14")}\nwelcome: x\n`);
    expect(ownerRewrite(comment)).toEqual({ file: comment, date: "2026-03-14" });
    // a marker that opens a second document is past the first entry: a line after it is not in the header
    const second = fileOf(`welcome: x\n---\n${ownerRewriteLine("2026-03-14")}\n`);
    expect(ownerRewrite(second).problem).toBe("it stands below the first entry, and only the header counts");
  });

  test("the script is the slides' own notes: deck.yaml's header holds the line", async () => {
    const path = deckOf({ "deck.yaml": `${ownerRewriteLine("2026-03-14")}\n${ONE_LANGUAGE()}` });
    const { n, r } = await checkAt(path);
    expect(n.scriptFile).toBe(path);
    expect(r.rewrite).toEqual({ file: path, date: "2026-03-14" });
  });
});

describe("a speech language with no plug-in", () => {
  test("gets the generic rules, with a one-line notice, and no crash", async () => {
    const path = deckOf({ "deck.yaml": ONE_LANGUAGE("fr") });
    const { n, r } = await checkAt(path);
    expect(n.speech.code).toBe("fr");
    expect(lines(r)).toEqual([]);
    const out: string[] = [];
    const err: string[] = [];
    expect(await scriptCheck(path, {}, { out: (l) => out.push(l), err: (l) => err.push(l) })).toBe(0);
    expect(err.filter((l) => l.includes("plug-in"))).toEqual(['narration: no speech-language plug-in for "fr" (core has en, th): generic rules only, 12 chars/s assumed']);
    expect(out.at(-1)).toBe(`${path}: 0 errors, 0 warnings`);
  });
});

describe("anim deck script-check", () => {
  async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], {
      cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: NO_KEYS },
    });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr };
  }

  test("exit 0 on the fixture, with the totals and the owner-rewrite line; --times adds the table", async () => {
    const help = await anim("deck", "--help");
    expect(help.stdout).toContain("anim deck script-check <deck.yaml> [--times] [--slide <id>,<id>...]");
    const r = await anim("deck", "script-check", staged.deck);
    expect(r.code).toBe(0);
    expect(r.stdout.split("\n").filter(Boolean)).toEqual([
      "main slides: 4 · Hold paragraphs: 7 · clips: 9 · speech: about 0.3 min (estimated at 13 chars/s) · characters for the voice: 329",
      "appendix slides: 1 · Hold paragraphs: 1 · clips: 1 · speech: about 0.1 min (estimated at 13 chars/s) · characters for the voice: 66",
      `owner-rewrite: 2026-02-03 (${join(staged.dir, "notes.th.yaml")})`,
      `${join(staged.dir, "notes.th.yaml")}: 0 errors, 0 warnings`,
    ]);
    const times = await anim("deck", "script-check", staged.deck, "--times", "--slide", "rota,booking");
    expect(times.code).toBe(0);
    expect(times.stdout).toMatch(/^slide +holds +paragraphs +speech +budget +used +characters$/m);
    expect(times.stdout).toMatch(/^rota +3 +3 +~8 s +- +- +\d+$/m);
    expect(times.stdout).toMatch(/^booking +2 +2 +~\d+ s +- +- +\d+$/m);
    expect(times.stdout).not.toMatch(/^welcome /m);
    expect(times.stdout).toContain("main slides: 2 · Hold paragraphs: 5 · clips: 7");
  }, 30_000);

  test("exit 1 on an error, 2 on an unknown slide or a usage error", async () => {
    const notes = join(staged.dir, "notes.th.yaml");
    const before = readFileSync(notes, "utf8");
    try {
      writeFileSync(notes, before.replace("[warm] ขอบคุณที่ฟังครับ", "ขอบคุณที่ฟังครับ"));
      const r = await anim("deck", "script-check", staged.deck);
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("error: thanks Hold 1: this line has no [tag] in front");
      expect(r.stdout).toContain("1 error, 0 warnings: a narrate run stops on them, except on a slide with no script that the run leaves out");
    } finally {
      writeFileSync(notes, before);
    }
    const unknown = await anim("deck", "script-check", staged.deck, "--slide", "nope");
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("no slide with the id nope");
    for (const [args, says] of [
      [["deck", "script-check", staged.deck, "--out", "x"], "--out is for build and check (script-check writes nothing)"],
      [["deck", "script-check", staged.deck, "--all"], "--dry-run, --all, --quota and --force are for narrate"],
      [["deck", "build", staged.deck, "--times"], "--times is for script-check"],
      [["deck", "present", staged.deck, "--slide", "rota"], "--slide is for check, narrate and script-check"],
    ] as const) {
      const u = await anim(...args);
      expect(u.code).toBe(2);
      expect(u.stderr).toContain(says);
    }
    const plain = await anim("deck", "script-check", "core/test/fixtures/deck/basic/deck.yaml");
    expect(plain.code).toBe(2);
    expect(plain.stderr).toContain("meta.narration is not set");
  }, 30_000);
});
