// The presenter window, the overview and the notes split by hold (happy-dom). The presenter is rendered into a
// window's document; most tests pass the test window itself, the focus test a second happy-dom window.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Window as HappyWindow } from "happy-dom";
import { noteMarks, notesWarnings, splitNotes, withoutTags } from "../../src/deck/runtime/notes.ts";
import { createOverview, overviewGrid, type Overview } from "../../src/deck/runtime/overview.ts";
import { startDeck, type DeckHandle, type DeckOptions } from "../../src/deck/runtime/player.ts";
import { clockText, nextSlideIndex, planDelta, renderPresenter, type PresenterPanel, type PresenterView } from "../../src/deck/runtime/presenter.ts";
import type { DeckData, SlideData, SlideModule } from "../../src/deck/runtime/types.ts";
import { deckData, fakeModule, stubFonts } from "./helpers.ts";

let host: HTMLElement;
/** The deck clock (ms): moved by the tests only. */
let clock = 0;
/** The wall clock the presenter shows (epoch ms). */
let wall = 0;
const views: PresenterView[] = [];
beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
  stubFonts();
  history.replaceState(null, "", "#");
  // the notes language a presenter keeps on its document (the tests render into this one)
  delete document.documentElement.dataset.notesLang;
  clock = 0;
  wall = new Date(2026, 10, 25, 9, 5, 0).getTime();
});
// never close() here: the presenter's window is the test window itself
afterEach(() => {
  for (const v of views.splice(0)) v.detach("");
});

const start = (data: DeckData, modules: Record<string, SlideModule>, opts: DeckOptions = {}): Promise<DeckHandle> =>
  startDeck(host, data, modules, { keys: false, hash: false, now: () => clock, ...opts });
const fakes = (data: DeckData, holds: Record<string, number[]>) =>
  Object.fromEntries(data.slides.map((s) => [`scene:${s.id}`, fakeModule(holds[s.id] ?? [1])]));
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const press = (h: DeckHandle, type: "next" | "prev" | "blank" | "overview" | "enter") => h.dispatch({ type, at: clock });

function present(h: DeckHandle, data: DeckData, win: Window = window, onKey: (e: KeyboardEvent) => void = () => {}): PresenterView {
  const v = renderPresenter(win, data, h, onKey, () => wall);
  views.push(v);
  return v;
}
/** Text of the first match of `sel` in the presenter (in `doc`), with runs of white space as one space. */
const txt = (sel: string, doc: Document = document) => (doc.querySelector(`#deck-presenter ${sel}`)?.textContent ?? "").replace(/\s+/g, " ").trim();
/** Text of each paragraph in the first match of `sel`. */
const paras = (sel: string, doc: Document = document) => [...(doc.querySelector(`#deck-presenter ${sel}`)?.querySelectorAll("p") ?? [])].map((p) => p.textContent);
const shown = (sel: string, doc: Document = document) => {
  const e = doc.querySelector<HTMLElement>(`#deck-presenter ${sel}`);
  return !!e && !e.hidden;
};

/** Three main slides and an appendix slide, notes written hold by hold. */
function talk(): DeckData {
  const slides: Partial<SlideData>[] = [
    {
      id: "open", title: "Opening", budget: 1,
      notes: "Hold 1: Good morning.\nSay your name first.\n\nHold 2 (agenda): Here is the hour.\n\nDo not say: the price.\n\nIf asked \"Is it ready?\": Yes, it is in use.",
    },
    { id: "plan", title: "The plan", budget: 2, notes: "One text for the whole slide.\n\nA second paragraph of it." },
    { id: "close", title: "Thank you", notes: "Hold 1: Thank you." },
    { id: "spare", title: "Spare figures", appendix: true },
  ];
  return deckData(slides);
}

/** talk() with notes in a second language, Thai, written as a narration script; "plan" has none in it. */
function bilingual(): DeckData {
  const data = talk();
  data.notesLangs = ["th"];
  data.slides[0]!.notesAlt = {
    th: [
      "Hold 1: [calm] สวัสดีตอนเช้า [plain] ขอแนะนำตัวก่อน\n(พูดชื่อให้ชัด)",
      "Hold 2 (agenda): [plain] นี่คือหนึ่งชั่วโมงของเรา\n(▸ The hour)\n[calm] เริ่มกันเลย",
      "ห้ามพูด: ราคา",
      "ถ้าถูกถาม \"พร้อมใช้ไหม\": พร้อมแล้ว ใช้งานอยู่",
    ].join("\n\n"),
  };
  // the first language's notes are a script too: a tag, and a stage line that stays as it is
  data.slides[2]!.notes = "Hold 1: [warm] Thank you.\n(Wait for the room.)";
  data.slides[2]!.notesAlt = { th: "Hold 1: [plain] ขอบคุณครับ" };
  return data;
}
/** An element's nodes: text as it is, an element as <its class>its text. */
const parts = (e: Element | null | undefined) => [...(e?.childNodes ?? [])]
  .map((n) => (n.nodeType === 3 ? n.textContent : `<${(n as Element).className}>${n.textContent}`));
/** The nodes of the first match of `sel` (parts). */
const nodes = (sel: string, doc: Document = document) => parts(doc.querySelector(`#deck-presenter ${sel}`));
/** Each whole-slide paragraph: its class, then its nodes (parts). */
const generalParts = () => [...document.querySelectorAll("#deck-presenter .p-general .p-para")].map((p) => [p.className, ...parts(p)]);

test("noteMarks: a [tag], a stage line in round brackets and a cue line (▸ …); the rest is said, and nothing is lost", () => {
  const line = "[calm] ปั๊มที่ร้อนเกินคือสัญญาณแรก [plain] ไม่มีใครต้องคอยดูเอง";
  expect(noteMarks(line)).toEqual([
    { kind: "tag", text: "[calm]" }, { kind: "say", text: " ปั๊มที่ร้อนเกินคือสัญญาณแรก " },
    { kind: "tag", text: "[plain]" }, { kind: "say", text: " ไม่มีใครต้องคอยดูเอง" },
  ]);
  expect(noteMarks("(ชี้ที่ตัวเลขบนจอ)")).toEqual([{ kind: "stage", text: "(ชี้ที่ตัวเลขบนจอ)" }]);
  expect(noteMarks("(▸ Pump 2: 71 °C)")).toEqual([{ kind: "cue", text: "(▸ Pump 2: 71 °C)" }]);
  // a hold of a video slide: lines said, a stage line, a cue, then the lines said while the clip waits on it
  const hold = `${line}\n(ชี้ที่ตัวเลขบนจอ)\n  (▸ Pump 2: 71 °C)\n[calm, slow] ส่งข้อความถึงคนดูแล\nทันที`;
  const marks = noteMarks(hold);
  expect(marks.map((m) => m.text).join("")).toBe(hold);
  expect(marks.slice(3)).toEqual([
    { kind: "say", text: " ไม่มีใครต้องคอยดูเอง\n" }, { kind: "stage", text: "(ชี้ที่ตัวเลขบนจอ)" }, { kind: "say", text: "\n" },
    { kind: "cue", text: "  (▸ Pump 2: 71 °C)" }, { kind: "say", text: "\n" },
    { kind: "tag", text: "[calm, slow]" }, { kind: "say", text: " ส่งข้อความถึงคนดูแล\nทันที" },
  ]);
  // none of these is a mark: brackets inside a line, square brackets that are not lower-case English, a whole-slide paragraph
  for (const s of ["Say it (slowly) twice.", "See [A], [2] and [ทดสอบ].", "(a) one (b) two, then more", "ห้ามพูด: ว่าระบบไม่เคยล่ม", "Good morning.\nSay your name first."]) {
    expect(noteMarks(s)).toEqual([{ kind: "say", text: s }]);
  }
  expect(noteMarks("")).toEqual([]);
});

test("withoutTags: each [tag] goes with the spaces after it, in a stage or cue line too; a line with none is as written", () => {
  expect(withoutTags("[calm] สวัสดี [plain] ครับ\n  (พูดชื่อ [calm] ให้ชัด)\n(▸ [plain] The hour)\n[calm]\n  as is  ")).toBe(
    "สวัสดี ครับ\n(พูดชื่อ ให้ชัด)\n(▸ The hour)\n  as is  ");
  const plain = "See [A], [2] and [ทดสอบ].\n(a) one\n ห้ามพูด: ราคา ";
  expect(withoutTags(plain)).toBe(plain);
  // a tag that the removal of another one makes goes too
  expect(withoutTags("[[calm]x] ok")).toBe("ok");
  expect(withoutTags("")).toBe("");
});

test("splitNotes: Hold N paragraphs are the holds' notes, every other paragraph is the whole slide's", () => {
  const n = splitNotes("Hold 1: Good morning.\nSecond line.\n\nHold 2 (agenda): The hour.\n\nDo not say: the price.\n\nhold 2: More for two.\n\nHold 0: not a hold");
  expect([...n.holds.entries()]).toEqual([
    [1, { text: "Good morning.\nSecond line." }],
    [2, { label: "agenda", text: "The hour.\n\nMore for two." }],
  ]);
  expect(n.general).toEqual(["Do not say: the price.", "Hold 0: not a hold"]);
  expect(splitNotes(undefined)).toEqual({ holds: new Map(), general: [] });
  expect(splitNotes("  \n\nJust words.\r\n\r\nMore words.  \n")).toEqual({ holds: new Map(), general: ["Just words.", "More words."] });
});

test("notesWarnings: a Hold N past the slide's holds, and a hold with no paragraph once the notes are split", () => {
  expect(notesWarnings("a", "Hold 1: x\n\nHold 3: y\n\nHold 4: z", 3)).toEqual([
    "a: notes have Hold 4, but the slide has 3 holds",
    "a: notes have no Hold 2 paragraph",
  ]);
  expect(notesWarnings("a", "Hold 1: x\n\nDo not say: y", 1)).toEqual([]);
  expect(notesWarnings("a", "Not split by hold at all.", 5)).toEqual([]);
  expect(notesWarnings("a", undefined, 2)).toEqual([]);
});

test("presenter shows the current notes and the next slide's title", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  present(deck, data);
  expect(document.getElementById("deck-presenter")).not.toBeNull();
  expect(txt(".p-num")).toBe("1 / 3");
  expect(txt(".p-title")).toBe("Opening");
  expect(txt(".p-hold-text")).toBe("Hold 1 of 2");
  expect(txt(".p-now .p-label")).toBe("Now · Hold 1");
  expect(txt(".p-now .p-text")).toBe("Good morning. Say your name first.");
  expect(document.querySelector("#deck-presenter .p-now .p-para")!.textContent).toBe("Good morning.\nSay your name first.");
  expect(txt(".p-next .p-label")).toBe("Next · Hold 2 · agenda");
  expect(txt(".p-next .p-text")).toBe("Here is the hour.");
  // the whole slide's paragraphs, at every hold; "Do not say" stands out
  expect([...document.querySelectorAll("#deck-presenter .p-general .p-para")].map((p) => p.textContent)).toEqual([
    "Do not say: the price.", "If asked \"Is it ready?\": Yes, it is in use.",
  ]);
  expect(document.querySelector("#deck-presenter .p-general .p-para")!.className).toContain("is-dont");
  expect(txt(".p-general .p-lead")).toBe("Do not say:");
  expect(txt(".p-nextslide-text")).toBe("2 / 3 · The plan");
  expect(txt(".is-clock .p-time-v")).toBe("09:05");
  // the appendix by the numbers to type
  expect(txt(".p-index .p-label")).toBe("Appendix: type the number, then Enter");
  expect([...document.querySelectorAll("#deck-presenter .p-index-row")].map((r) => `${r.children[0]!.textContent} ${r.children[1]!.textContent}`)).toEqual(["4 Spare figures"]);
});

test("update() follows the deck position", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, { open: [1, 2], plan: [1, 2, 3] }));
  const v = present(deck, data);
  await deck.goto(0, 1);
  v.update();
  expect(txt(".p-now .p-label")).toBe("Now · Hold 2 · agenda");
  expect(txt(".p-now .p-text")).toBe("Here is the hour.");
  // the last hold: next is the next slide's first hold; its notes are not split, so all of them
  expect(txt(".p-next .p-label")).toBe("Next · slide 2 / 3 · Hold 1");
  expect(paras(".p-next .p-text")).toEqual(["One text for the whole slide.", "A second paragraph of it."]);
  await deck.goto("plan", 1);
  v.update();
  expect(txt(".p-num")).toBe("2 / 3");
  expect(txt(".p-hold-text")).toBe("Hold 2 of 3");
  expect([...document.querySelectorAll("#deck-presenter .p-pip")].map((p) => p.className)).toEqual(["p-pip is-done", "p-pip is-now", "p-pip"]);
  // notes not split by hold are "now" at every hold, and there is no separate whole-slide box
  expect(paras(".p-now .p-text")).toEqual(["One text for the whole slide.", "A second paragraph of it."]);
  expect(txt(".p-next .p-text")).toBe("(the same notes)");
  expect(shown(".p-general")).toBe(false);
  // an appendix slide: numbered on from the main slides, the index row marked
  await deck.goto("spare");
  v.update();
  expect(txt(".p-num")).toBe("Appendix 4");
  expect(txt(".p-now .p-text")).toBe("(no notes)");
  expect(document.querySelector("#deck-presenter .p-index-row")!.className).toContain("is-current");
});

test("elapsed time starts at the first next press", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, { open: [1, 2], plan: [1, 2, 3] }));
  const v = present(deck, data);
  clock = 30_000;                                         // waiting for the room: no time counts yet
  v.update();
  expect(txt(".is-elapsed .p-time-v")).toBe("00:00");
  expect(deck.talk().started).toBeNull();
  press(deck, "next");                                     // the talk starts
  await flush();
  expect(deck.talk().started).toBe(30_000);
  clock = 30_000 + 75_000;
  v.update();
  expect(txt(".is-elapsed .p-time-v")).toBe("01:15");
  // this slide (budget 1 min) is over its budget: 1:15 of 1:00
  expect(txt(".is-slide .p-time-v")).toBe("01:15 / 01:00");
  expect(document.querySelector("#deck-presenter .is-slide")!.className).toContain("is-over");
  // the plan: slide 1 ends at 1:00, so 0:15 behind
  expect(txt(".is-plan .p-time-v")).toBe("00:15 behind");
  // the next slide starts its own clock; reached at 1:21, inside its planned 1:00 to 3:00: on plan
  clock += 5_000;
  press(deck, "next");                                     // hold 2 of "open" (no slide change)
  await flush();
  clock += 1_000;
  press(deck, "next");                                     // to "plan"
  await flush();
  clock += 20_000;
  v.update();
  expect(deck.state().slide).toBe(1);
  expect(txt(".is-slide .p-time-v")).toBe("00:20 / 02:00");
  expect(txt(".is-plan .p-time-v")).toBe("on plan");
  // the first press stays the start: closing and reopening the presenter does not reset it
  v.detach("");
  present(deck, data);
  expect(txt(".is-elapsed .p-time-v")).toBe("01:41");
});

test("the time on a slide, the plan and the helpers it is made of", () => {
  expect(clockText(0)).toBe("00:00");
  expect(clockText(59_999)).toBe("00:59");
  expect(clockText(3_725_000)).toBe("62:05");
  const data = talk();
  expect(planDelta(data, 0, null)).toBeNull();
  expect(planDelta(data, 1, 30_000)).toBe(-30_000);        // reached "plan" 30 s before its planned start (1:00)
  expect(planDelta(data, 1, 90_000)).toBe(0);
  expect(planDelta(data, 1, 200_000)).toBe(20_000);        // past its planned end (3:00)
  expect(planDelta(data, 2, 200_000)).toBe(20_000);        // no budget: its window is a point at 3:00
  expect(planDelta(data, 3, 200_000)).toBeNull();          // the appendix is not in the plan
  expect(planDelta(deckData([{ id: "a" }, { id: "b" }]), 1, 5_000)).toBeNull();   // no budgets at all
  expect([0, 1, 2, 3].map((i) => nextSlideIndex(data, i))).toEqual([1, 2, -1, -1]);
});

test("the last slide shows 'end of deck' as next", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, {}));
  const v = present(deck, data);
  await deck.goto("close");
  v.update();
  expect(txt(".p-nextslide-text")).toBe("End of deck");
  expect(txt(".p-next .p-text")).toBe("End of deck");
  await deck.goto("spare");                                // the last appendix slide too
  v.update();
  expect(txt(".p-nextslide-text")).toBe("End of deck");
});

test("a typed slide number shows where Enter goes, blank and overview show as flags", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, {}));
  const v = present(deck, data);
  expect(shown(".p-goto")).toBe(false);
  deck.dispatch({ type: "digit", d: "4", at: clock });
  v.update();
  expect(shown(".p-goto")).toBe(true);
  expect(txt(".p-goto-num")).toBe("Go to 4, then Enter");
  expect(txt(".p-goto-what")).toBe("Appendix 4 · Spare figures");
  deck.dispatch({ type: "digit", d: "4", at: clock });
  v.update();
  expect(txt(".p-goto-what")).toBe("no slide 44");
  clock += 2_001;                                          // the typed number expires
  v.update();
  expect(shown(".p-goto")).toBe(false);
  expect(shown(".p-flag.is-blank")).toBe(false);
  press(deck, "blank");
  v.update();
  expect(shown(".p-flag.is-blank")).toBe(true);
  press(deck, "blank");
  press(deck, "overview");
  v.update();
  expect(shown(".p-flag.is-blank")).toBe(false);
  expect(shown(".p-flag.is-overview")).toBe(true);
});

test("keys typed in the presenter document reach onKey", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, {}));
  const got: string[] = [];
  const stale = present(deck, data, window, (e) => got.push(`stale ${e.key}`));
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  expect(got).toEqual(["stale ArrowRight"]);
  // a second render into the same document (a reload of the deck window): only the new one forwards
  present(deck, data, window, (e) => got.push(`new ${e.key}`));
  expect(document.querySelectorAll("#deck-presenter").length).toBe(1);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true }));
  expect(got).toEqual(["stale ArrowRight", "new b"]);
  // after detach (the deck window goes away) nothing is forwarded and the popup says why
  views[1]!.detach("The deck window was reloaded.");
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  expect(got).toEqual(["stale ArrowRight", "new b"]);
  expect(shown(".p-gone")).toBe(true);
  expect(txt(".p-gone")).toBe("The deck window was reloaded.");
  expect(stale.closed()).toBe(false);                      // the earlier view was never stopped, only silenced
});

test("the focus banner shows only when neither window has focus", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, {}));
  const pop = new HappyWindow();
  try {
    present(deck, data, pop as unknown as Window);
    const doc = pop.document as unknown as Document;
    const banner = () => shown(".p-focus", doc);
    const fire = (w: Window | HappyWindow, type: string) => {
      const own = w as unknown as Window & { Event: typeof Event };
      own.dispatchEvent(new own.Event(type));
    };
    expect(banner()).toBe(false);
    fire(pop, "blur");                                     // the presenter loses focus, the deck window still has it
    await sleep(200);
    expect(banner()).toBe(false);
    fire(window, "blur");                                  // and the deck window too (the call app has the keyboard)
    expect(banner()).toBe(false);                          // not at once: focus may be moving between the two
    await sleep(200);
    expect(banner()).toBe(true);
    expect(txt(".p-focus", doc)).toBe("Keys are not reaching the deck: click this window");
    fire(pop, "focus");
    expect(banner()).toBe(false);
    // a hand-over from the presenter to the deck window never shows it
    fire(pop, "blur");
    fire(window, "focus");
    await sleep(200);
    expect(banner()).toBe(false);
    // a click or a key in a window counts as its focus (its focus event may have come before the listeners)
    fire(window, "blur");
    await sleep(200);
    expect(banner()).toBe(true);
    (pop.document.body as unknown as HTMLElement).dispatchEvent(new (pop as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent("mousedown", { bubbles: true }));
    expect(banner()).toBe(false);
    fire(pop, "blur");
    await sleep(200);
    expect(banner()).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "x" }));
    expect(banner()).toBe(false);
    // the deck window never shows any of it
    expect(document.getElementById("deck-presenter")).toBeNull();
  } finally {
    await pop.happyDOM.close();
  }
});

test("notes in a second language: L's choice fills every notes box, tags never reach the page, its stage and cue lines are dimmed", async () => {
  const data = bilingual();
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const v = present(deck, data);
  const root = () => document.getElementById("deck-presenter")!.textContent!;
  // the first language: as before, but for the chip (and a tag is left out)
  expect(txt(".p-flag.is-lang")).toBe("English notes (L)");
  expect(shown(".p-flag.is-lang")).toBe(true);
  expect(nodes(".p-now .p-para")).toEqual(["Good morning.\nSay your name first."]);
  expect(document.querySelector("#deck-presenter .p-now .p-text")!.hasAttribute("lang")).toBe(false);
  expect(document.documentElement.dataset.notesLang).toBeUndefined();

  v.cycleLang();
  expect(document.documentElement.dataset.notesLang).toBe("th");
  expect(txt(".p-flag.is-lang")).toBe("Thai notes (L)");
  expect(txt(".p-now .p-label")).toBe("Now · Hold 1");
  const now = document.querySelector<HTMLElement>("#deck-presenter .p-now .p-text")!;
  expect([now.lang, now.className]).toEqual(["th", "p-text is-alt"]);
  expect(nodes(".p-now .p-para")).toEqual(["สวัสดีตอนเช้า ขอแนะนำตัวก่อน", "<p-mark is-stage>(พูดชื่อให้ชัด)"]);
  expect(txt(".p-next .p-label")).toBe("Next · Hold 2 · agenda");
  expect(nodes(".p-next .p-para")).toEqual(["นี่คือหนึ่งชั่วโมงของเรา", "<p-mark is-cue>(▸ The hour)", "เริ่มกันเลย"]);
  // the whole slide: "ห้ามพูด" in red as "Do not say", the lead of "ถ้าถูกถาม …:" in bold
  expect(paras(".p-general")).toEqual(["ห้ามพูด: ราคา", "ถ้าถูกถาม \"พร้อมใช้ไหม\": พร้อมแล้ว ใช้งานอยู่"]);
  expect([...document.querySelectorAll("#deck-presenter .p-general .p-para")].map((p) => p.className)).toEqual(["p-para is-dont", "p-para"]);
  expect([...document.querySelectorAll("#deck-presenter .p-general .p-lead")].map((p) => p.textContent)).toEqual(["ห้ามพูด:", "ถ้าถูกถาม \"พร้อมใช้ไหม\":"]);
  expect(document.querySelector<HTMLElement>("#deck-presenter .p-general-text")!.lang).toBe("th");
  expect(root()).not.toMatch(/\[[a-z]/);

  // the next slide's first hold, a slide with no notes in it (the first language's, marked), the last slide
  await deck.goto(0, 1);
  v.update();
  expect(txt(".p-next .p-label")).toBe("Next · slide 2 / 3 · Hold 1 (English)");
  expect(paras(".p-next .p-text")).toEqual(["One text for the whole slide.", "A second paragraph of it."]);
  expect([nodes(".p-now .p-para"), txt(".p-now .p-label")]).toEqual([["นี่คือหนึ่งชั่วโมงของเรา", "<p-mark is-cue>(▸ The hour)", "เริ่มกันเลย"], "Now · Hold 2 · agenda"]);
  await deck.goto("plan");
  v.update();
  expect(txt(".p-now .p-label")).toBe("Now · Hold 1 (English)");
  expect(paras(".p-now .p-text")).toEqual(["One text for the whole slide.", "A second paragraph of it."]);
  expect(document.querySelector("#deck-presenter .p-now .p-text")!.outerHTML).toStartWith('<div class="p-text">');
  expect(txt(".p-next .p-label")).toBe("Next · slide 3 / 3 · Hold 1");
  expect(nodes(".p-next .p-para")).toEqual(["ขอบคุณครับ"]);
  await deck.goto("close");
  v.update();
  expect(nodes(".p-now .p-para")).toEqual(["ขอบคุณครับ"]);
  expect(root()).not.toMatch(/\[[a-z]/);

  // back to the first language: its stage line stays plain text, its tag is left out
  v.cycleLang();
  expect(document.documentElement.dataset.notesLang).toBe("en");
  expect(txt(".p-flag.is-lang")).toBe("English notes (L)");
  expect(nodes(".p-now .p-para")).toEqual(["Thank you.\n(Wait for the room.)"]);
  expect(document.querySelector<HTMLElement>("#deck-presenter .p-now .p-text")!.className).toBe("p-text");
  expect(root()).not.toMatch(/\[[a-z]/);
});

test("a [tag] never reaches the page: in a stage or cue line, before \"Do not say\" or a lead, in either language", async () => {
  const data = bilingual();
  data.slides[0]!.notesAlt = {
    th: [
      "Hold 1: [calm] สวัสดีตอนเช้า\n(พูดชื่อ [calm] ให้ชัด)",
      "Hold 2 (agenda): นี่คือหนึ่งชั่วโมงของเรา\n  (▸ [plain] The hour)\n[calm]\nเริ่มกันเลย",
      "[plain] ห้ามพูด: ราคา",
      "ถ้าถูกถาม [calm] \"พร้อมใช้ไหม\": [plain] พร้อมแล้ว",
    ].join("\n\n"),
  };
  // notes not split by hold that open with a cue line: the line is dimmed whole, and its colon makes no lead
  data.slides[1]!.notesAlt = { th: "(▸ Pump 2: 71 °C)\n[calm] ส่งข้อความถึงคนดูแล" };
  // the first language: a tag only in a stage line (which stays plain text there), and one before "Do not say"
  data.slides[2]!.notes = "Hold 1: Thank you.\n(Wait [calm] for the room.)\n\n[plain] Do not say: the price.";
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const v = present(deck, data);
  const root = () => document.getElementById("deck-presenter")!.textContent!;

  v.cycleLang();
  expect(nodes(".p-now .p-para")).toEqual(["สวัสดีตอนเช้า", "<p-mark is-stage>(พูดชื่อ ให้ชัด)"]);
  expect(nodes(".p-next .p-para")).toEqual(["นี่คือหนึ่งชั่วโมงของเรา", "<p-mark is-cue>(▸ The hour)", "เริ่มกันเลย"]);
  expect(generalParts()).toEqual([
    ["p-para is-dont", "<p-lead>ห้ามพูด:", " ราคา"],
    ["p-para", "<p-lead>ถ้าถูกถาม \"พร้อมใช้ไหม\":", " พร้อมแล้ว"],
  ]);
  expect(root()).not.toMatch(/\[[a-z]/);
  await deck.goto("plan");
  v.update();
  expect(nodes(".p-now .p-para")).toEqual(["<p-mark is-cue>(▸ Pump 2: 71 °C)", "ส่งข้อความถึงคนดูแล"]);
  expect(document.querySelector("#deck-presenter .p-lead")).toBeNull();
  expect(root()).not.toMatch(/\[[a-z]/);

  await deck.goto("close");
  v.update();
  v.cycleLang();
  expect(txt(".p-flag.is-lang")).toBe("English notes (L)");
  expect(nodes(".p-now .p-para")).toEqual(["Thank you.\n(Wait for the room.)"]);
  expect(generalParts()).toEqual([["p-para is-dont", "<p-lead>Do not say:", " the price."]]);
  expect(root()).not.toMatch(/\[[a-z]/);
});

test("the notes language is kept on the popup's document: a render into it again shows the same one", async () => {
  const data = bilingual();
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const v = present(deck, data);
  v.cycleLang();
  v.detach("");
  present(deck, data);
  expect(txt(".p-flag.is-lang")).toBe("Thai notes (L)");
  expect(nodes(".p-now .p-para")).toEqual(["สวัสดีตอนเช้า ขอแนะนำตัวก่อน", "<p-mark is-stage>(พูดชื่อให้ชัด)"]);
  // one this deck does not have (another deck's) is the first language
  views.splice(0).forEach((w) => w.detach(""));
  document.documentElement.dataset.notesLang = "fr";
  present(deck, data);
  expect(txt(".p-flag.is-lang")).toBe("English notes (L)");
  expect(nodes(".p-now .p-para")).toEqual(["Good morning.\nSay your name first."]);
});

test("a deck without notes in a second language has no language chip, and cycleLang does nothing", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const v = present(deck, data);
  const before = document.getElementById("deck-presenter")!.innerHTML;
  expect(document.querySelector("#deck-presenter .p-flag.is-lang")).toBeNull();
  v.cycleLang();
  expect(document.getElementById("deck-presenter")!.innerHTML).toBe(before);
  expect(document.documentElement.dataset.notesLang).toBeUndefined();
  expect(document.querySelector("#deck-presenter [lang]")).toBeNull();
});

test("a deck without notes in a second language shows its notes as written: a [tag] stays, and a lead is read before it", async () => {
  const data = talk();
  data.slides[0]!.notes = "Hold 1: [calm] Good morning.\n(Pause [calm] here)\n\n[plain] Do not say: the price.\n\n(▸ Cue: one) then more";
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  present(deck, data);
  expect(nodes(".p-now .p-para")).toEqual(["[calm] Good morning.\n(Pause [calm] here)"]);
  expect(generalParts()).toEqual([
    ["p-para", "<p-lead>[plain] Do not say:", " the price."],
    ["p-para", "<p-lead>(▸ Cue:", " one) then more"],
  ]);
});

test("a narrated deck in one language hides its tags all the same, and has no language chip", async () => {
  const data = talk();
  data.narration = { lang: "en", sent: {} };
  data.slides[0]!.notes = "Hold 1: [calm] Good morning.\n[warm] Say your name first.\n(Pause [calm] here)\n\nHold 2 (agenda): [plain] Here is the hour.\n\n[plain] Do not say: the price.";
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const v = present(deck, data);
  const root = () => document.getElementById("deck-presenter")!.textContent!;
  expect(nodes(".p-now .p-para")).toEqual(["Good morning.\nSay your name first.\n(Pause here)"]);
  expect(nodes(".p-next .p-para")).toEqual(["Here is the hour."]);
  expect(generalParts()).toEqual([["p-para is-dont", "<p-lead>Do not say:", " the price."]]);
  expect(root()).not.toMatch(/\[[a-z]/);
  // one language: no chip, L does nothing, nothing is marked as another language
  expect(document.querySelector("#deck-presenter .p-flag.is-lang")).toBeNull();
  const before = document.getElementById("deck-presenter")!.innerHTML;
  v.cycleLang();
  expect(document.getElementById("deck-presenter")!.innerHTML).toBe(before);
  expect(document.documentElement.dataset.notesLang).toBeUndefined();
  expect(document.querySelector("#deck-presenter [lang]")).toBeNull();
});

test("overview lists main slides then the appendix and jumps on Enter", async () => {
  const data = talk();
  let ov: Overview | undefined;
  const deck = await start(data, fakes(data, { open: [1, 2] }), {
    overview: (h) => (ov = createOverview(host.querySelector<HTMLElement>("#stage")!, data, h)),
  });
  const box = host.querySelector<HTMLElement>("#stage > .deck-overview")!;
  expect(box.style.display).toBe("none");
  await deck.goto(0, 1);
  press(deck, "overview");
  expect(box.style.display).toBe("block");
  const rows = [...box.querySelectorAll<HTMLElement>(".deck-ov-row")];
  expect(rows.map((r) => `${r.querySelector(".deck-ov-num")!.textContent} ${r.querySelector(".deck-ov-name")!.textContent}`)).toEqual([
    "1 Opening", "2 The plan", "3 Thank you", "4 Spare figures",
  ]);
  // the appendix heading comes after the main slides and starts a column of its own
  expect([...box.querySelectorAll(".deck-ov-list > *")].map((e) => e.textContent?.replace(/\s+/g, " ").trim())).toEqual([
    "1Opening", "2The plan", "3Thank you", "Appendix", "4Spare figures",
  ]);
  expect(Number(rows[3]!.style.gridColumn)).toBeGreaterThan(Number(rows[2]!.style.gridColumn));
  expect(rows.map((r) => r.className)).toEqual(["deck-ov-row is-current is-selected", "deck-ov-row", "deck-ov-row", "deck-ov-row"]);
  // moves while open; other keys are left to the deck (which ignores them while the list is up)
  expect(ov!.key("ArrowDown")).toBe(true);
  expect(ov!.key("x")).toBe(false);
  expect(rows[1]!.className).toContain("is-selected");
  expect(ov!.key("End")).toBe(true);
  expect(rows[3]!.className).toContain("is-selected");
  ov!.key("Enter");
  await flush();
  expect(deck.state()).toEqual({ slide: 3, hold: 0, playing: false, id: "spare", paused: false });
  expect(box.style.display).toBe("none");
  expect(ov!.key("ArrowUp")).toBe(false);                  // closed: no keys of its own
  // Backspace returns to where the jump came from
  deck.dispatch({ type: "back", at: clock });
  await flush();
  expect(deck.state()).toMatchObject({ slide: 0, hold: 1 });
  // Enter on the current slide's own row closes the list and keeps the hold; Escape closes it too
  press(deck, "overview");
  ov!.key("Enter");
  await flush();
  expect(box.style.display).toBe("none");
  expect(deck.state()).toMatchObject({ slide: 0, hold: 1 });
  press(deck, "overview");
  ov!.key("Escape");
  expect(box.style.display).toBe("none");
  // a click on a row goes there
  press(deck, "overview");
  rows[2]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flush();
  expect(deck.state()).toMatchObject({ slide: 2, hold: 0 });
});

test("overviewGrid: column by column, the appendix from the top of a new column under its heading", () => {
  const g = overviewGrid(5, 3, 2);
  expect(g.cells).toEqual([
    { col: 0, row: 0 }, { col: 0, row: 1 }, { col: 1, row: 0 }, { col: 1, row: 1 }, { col: 2, row: 0 },
    { col: 3, row: 1 }, { col: 4, row: 0 }, { col: 4, row: 1 },
  ]);
  expect(g.heading).toEqual({ col: 3, row: 0 });
  expect(g.cols).toBe(5);
  expect(overviewGrid(3, 0, 16)).toEqual({ cells: [{ col: 0, row: 0 }, { col: 0, row: 1 }, { col: 0, row: 2 }], heading: null, cols: 1 });
  // a deck of 30 main and 24 appendix slides on the stage's 16 rows: 2 + 2 columns
  expect(overviewGrid(30, 24, 16).cols).toBe(4);
});

test("the built-in overview is on by default, and false turns it off", async () => {
  const data = talk();
  await start(data, fakes(data, {}));
  expect(host.querySelectorAll("#stage > .deck-overview").length).toBe(1);
  document.body.innerHTML = "";
  host = document.body.appendChild(document.createElement("div"));
  await start(data, fakes(data, {}), { overview: false });
  expect(host.querySelector(".deck-overview")).toBeNull();
});

test("a deck's panel: a slot of its own after the typed number, made with the popup's document; removed or closed, its disposer runs and the slot goes", async () => {
  const data = talk();
  const deck = await start(data, fakes(data, { open: [1, 2] }));
  const pop = new HappyWindow();
  const win = pop as unknown as Window;
  const doc = win.document;
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ")); };
  try {
    const v = present(deck, data, win);
    const side = () => [...doc.querySelector("#deck-presenter .p-side")!.children].map((e) => e.className);
    // without a panel, the side panel as it always was
    expect(side()).toEqual(["p-goto", "p-general", "p-index"]);
    const log: string[] = [];
    const panel = (name: string): PresenterPanel => (slot, ctx) => {
      log.push(`${name} ${ctx.doc === doc && ctx.win === win && slot.ownerDocument === doc}`);
      slot.append(ctx.doc.createElement("input"));
      return () => { log.push(`${name} off`); };
    };
    const offA = v.panel(panel("a"));
    v.panel(panel("b"));
    v.panel(() => { throw new Error("panel failed on purpose"); });
    v.panel(() => () => { throw new Error("disposer failed on purpose"); });
    expect(side()).toEqual(["p-goto", "p-slot", "p-slot", "p-slot", "p-slot", "p-general", "p-index"]);
    expect(log).toEqual(["a true", "b true"]);
    expect(errors).toEqual(["deck: presenter panel: panel failed on purpose"]);
    // the rest of the popup is drawn and follows the deck
    expect(txt(".p-now .p-text", doc)).toBe("Good morning. Say your name first.");
    await deck.goto(0, 1);
    v.update();
    expect(txt(".p-now .p-label", doc)).toBe("Now · Hold 2 · agenda");
    expect(log).toEqual(["a true", "b true"]);
    // a removal disposes that panel only, once
    offA();
    offA();
    expect(log).toEqual(["a true", "b true", "a off"]);
    expect(side()).toEqual(["p-goto", "p-slot", "p-slot", "p-slot", "p-general", "p-index"]);
    // closed: every disposer runs (one that throws is reported) and the slots go
    v.close();
    expect(log).toEqual(["a true", "b true", "a off", "b off"]);
    expect(errors).toEqual(["deck: presenter panel: panel failed on purpose", "deck: presenter panel: disposer failed on purpose"]);
    expect(side()).toEqual(["p-goto", "p-general", "p-index"]);
    // a stopped presenter draws nothing
    v.panel(panel("late"))();
    expect(log).toHaveLength(4);
    expect(side()).toEqual(["p-goto", "p-general", "p-index"]);
  } finally {
    console.error = realError;
    await pop.happyDOM.close();
  }
});

// Last two: these decks keep their window listeners for the rest of the file (inert once their host is gone).
test("P opens the presenter; its keys drive the deck on the deck's clock, but not from a text field; P again brings it to the front", async () => {
  const data = talk();
  const pop = new HappyWindow();
  const opened: string[] = [];
  let focused = 0;
  const realOpen = window.open;
  (pop as unknown as { focus(): void }).focus = () => { focused++; };
  window.open = ((url?: string | URL, name?: string, features?: string) => {
    opened.push(`${url}|${name}|${features}`);
    return pop as unknown as Window;
  }) as unknown as typeof window.open;
  try {
    const deck = await start(data, fakes(data, { open: [1, 2] }), { keys: true });
    /** A keydown made by the target's own window (the presenter's events come from the popup). */
    const key = (target: EventTarget, k: string, o: KeyboardEventInit = {}) => {
      const own = (target === window ? window : pop) as unknown as { KeyboardEvent: typeof KeyboardEvent };
      const e = new own.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
      target.dispatchEvent(e);
      return e;
    };
    expect(key(window, "p").defaultPrevented).toBe(true);
    expect(opened).toEqual(["|deck-presenter|popup,width=1280,height=820"]);
    const doc = pop.document as unknown as Document;
    expect(doc.getElementById("deck-presenter")).not.toBeNull();
    expect(doc.title).toBe("Presenter (do not share): Test deck");
    expect(focused).toBe(1);
    // a key in the presenter: the deck moves, stamped with the deck's clock
    clock = 5_000;
    expect(key(doc.body, "ArrowRight").defaultPrevented).toBe(true);
    await flush();
    expect(deck.state()).toMatchObject({ slide: 0, hold: 1 });
    expect(deck.talk().started).toBe(5_000);
    expect(txt(".p-now .p-label", doc)).toBe("Now · Hold 2 · agenda");
    // keys typed into a text field in the presenter stay there: with a Thai layout its letters sit on b, o, k and digits
    const field = doc.body.appendChild(doc.createElement("input"));
    const was = { state: deck.state(), talk: deck.talk() };
    for (const [k, code] of [["b", "KeyB"], ["1", "Digit1"], [" ", "Space"], ["Enter", "Enter"], ["ิ", "KeyB"], ["น", "KeyO"], ["ๅ", "Digit1"]]) {
      expect(key(field, k!, { code }).defaultPrevented).toBe(false);
    }
    await flush();
    expect(deck.state()).toEqual(was.state);
    expect(deck.talk()).toEqual(was.talk);
    expect(key(field, "F5").defaultPrevented).toBe(true);
    expect(key(field, "r", { ctrlKey: true }).defaultPrevented).toBe(true);
    // a key of an IME composition is the composition's; the presenter's body still drives the deck
    expect(key(doc.body, "b", { isComposing: true }).defaultPrevented).toBe(false);
    expect(deck.talk().blank).toBe(false);
    expect(key(doc.body, "b").defaultPrevented).toBe(true);
    expect(deck.talk().blank).toBe(true);
    key(doc.body, "b");
    field.remove();
    // L does nothing in a deck without notes in a second language: no chip, nothing prevented
    const page = doc.getElementById("deck-presenter")!.innerHTML;
    expect(key(doc.body, "l", { code: "KeyL" }).defaultPrevented).toBe(false);
    expect(key(window, "l", { code: "KeyL" }).defaultPrevented).toBe(false);
    expect(doc.getElementById("deck-presenter")!.innerHTML).toBe(page);
    expect(doc.querySelector("#deck-presenter .p-flag.is-lang")).toBeNull();
    // reload keys are blocked in the presenter too; P there does nothing
    expect(key(doc.body, "F5").defaultPrevented).toBe(true);
    expect(key(doc.body, "p").defaultPrevented).toBe(true);
    expect(opened.length).toBe(1);
    // P in the deck window again: no second popup, the same one comes to the front
    key(window, "p");
    expect(opened.length).toBe(1);
    expect(focused).toBe(2);
    // a held digit in the presenter types once
    key(doc.body, "3", { code: "Digit3" });
    key(doc.body, "3", { code: "Digit3", repeat: true });
    expect(deck.talk().typed).toBe("3");
    clock += 100;
    key(doc.body, "Enter");
    await flush();
    expect(deck.state()).toMatchObject({ slide: 2, hold: 0 });
    // the deck window going away leaves a note in the presenter
    window.dispatchEvent(new Event("pagehide"));
    expect(shown(".p-gone", doc)).toBe(true);
    key(doc.body, "ArrowLeft");
    await flush();
    expect(deck.state()).toMatchObject({ slide: 2, hold: 0 });
  } finally {
    window.open = realOpen;
    await pop.happyDOM.close();
  }
});

test("L switches the presenter's notes language from either window, after a deck's own claims and never from a text field", async () => {
  const data = bilingual();
  const pop = new HappyWindow();
  const realOpen = window.open;
  window.open = (() => pop as unknown as Window) as unknown as typeof window.open;
  try {
    const deck = await start(data, fakes(data, { open: [1, 2] }), { keys: true });
    const key = (target: EventTarget, k: string, o: KeyboardEventInit = {}) => {
      const own = (target === window ? window : pop) as unknown as { KeyboardEvent: typeof KeyboardEvent };
      const e = new own.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
      target.dispatchEvent(e);
      return e;
    };
    const doc = pop.document as unknown as Document;
    const now = () => txt(".p-now .p-text", doc);
    // with no presenter open, L is still the deck's: taken, and nothing to switch
    expect(key(window, "l", { code: "KeyL" }).defaultPrevented).toBe(true);
    key(window, "p");
    expect(now()).toBe("Good morning. Say your name first.");
    // in the popup, by its layout-proof letter (a Thai layout types "ส" on KeyL)
    expect(key(doc.body, "ส", { code: "KeyL" }).defaultPrevented).toBe(true);
    expect(now()).toBe("สวัสดีตอนเช้า ขอแนะนำตัวก่อน(พูดชื่อให้ชัด)");
    expect(txt(".p-flag.is-lang", doc)).toBe("Thai notes (L)");
    expect(doc.getElementById("deck-presenter")!.textContent).not.toMatch(/\[[a-z]/);
    // a held key switches once
    key(doc.body, "l", { code: "KeyL", repeat: true });
    expect(txt(".p-flag.is-lang", doc)).toBe("Thai notes (L)");
    // in the deck window: back to the first language
    expect(key(window, "l", { code: "KeyL" }).defaultPrevented).toBe(true);
    expect(now()).toBe("Good morning. Say your name first.");
    // typed into a text field in the popup, it is the field's
    const field = doc.body.appendChild(doc.createElement("input"));
    expect(key(field, "l", { code: "KeyL" }).defaultPrevented).toBe(false);
    expect(txt(".p-flag.is-lang", doc)).toBe("English notes (L)");
    field.remove();
    // a deck's own claim on L comes first
    const off = deck.keys((k) => k === "l");
    expect(key(doc.body, "l", { code: "KeyL" }).defaultPrevented).toBe(true);
    expect(txt(".p-flag.is-lang", doc)).toBe("English notes (L)");
    off();
    key(doc.body, "l", { code: "KeyL" });
    expect(txt(".p-flag.is-lang", doc)).toBe("Thai notes (L)");
    // the deck did not move for any of it
    expect(deck.state()).toMatchObject({ slide: 0, hold: 0 });
    expect(deck.talk()).toMatchObject({ started: null, blank: false, overview: false });
  } finally {
    window.open = realOpen;
    await pop.happyDOM.close();
  }
});

// This one too keeps its deck's window listeners.
test("a deck's panels are drawn on every render of the popup, never on a key or a settle: a field keeps its focus and text; closed or gone, they are disposed first", async () => {
  const data = talk();
  const pop = new HappyWindow();
  const pop2 = new HappyWindow();
  let opens = pop;
  const realOpen = window.open;
  window.open = (() => opens as unknown as Window) as unknown as typeof window.open;
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ")); };
  try {
    const deck = await start(data, fakes(data, { open: [1, 2] }), { keys: true });
    const key = (target: EventTarget, k: string, o: KeyboardEventInit = {}) => {
      const own = (target === window ? window : pop) as unknown as { KeyboardEvent: typeof KeyboardEvent };
      const e = new own.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
      target.dispatchEvent(e);
      return e;
    };
    const which = (w: Window) => (w === (pop as unknown as Window) ? "pop" : w === (pop2 as unknown as Window) ? "pop2" : "?");
    const log: string[] = [];
    let field: HTMLInputElement | undefined;
    // one that throws comes first: the rest of the popup is still drawn
    deck.presenterPanel(() => { throw new Error("panel failed on purpose"); });
    const offField = deck.presenterPanel((slot, { doc, win }) => {
      log.push(`draw ${which(win)}`);
      field = slot.appendChild(doc.createElement("input"));
      return () => { log.push(`dispose ${which(win)}`); };
    });
    expect(log).toEqual([]);                                 // no popup yet
    key(window, "p");
    const doc = pop.document as unknown as Document;
    const slots = () => [...doc.querySelectorAll<HTMLElement>("#deck-presenter .p-side > .p-slot")];
    expect(log).toEqual(["draw pop"]);
    expect(errors).toEqual(["deck: presenter panel: panel failed on purpose"]);
    expect(slots()).toHaveLength(2);
    expect(field!.parentElement).toBe(slots()[1]!);
    expect(txt(".p-now .p-text", doc)).toBe("Good morning. Say your name first.");

    // two letters typed into the field (b blanks the screen and 1 types a slide number anywhere else), then the deck
    // settles twice, from the API and from a key in the deck window: the presenter follows, the field is left alone
    field!.focus();
    for (const [k, code] of [["b", "KeyB"], ["1", "Digit1"]] as const) {
      expect(key(field!, k, { code }).defaultPrevented).toBe(false);
      field!.value += k;
    }
    await deck.goto(0, 1);
    expect(txt(".p-now .p-label", doc)).toBe("Now · Hold 2 · agenda");
    key(window, "End");
    await flush();
    expect(deck.state()).toMatchObject({ slide: 2, hold: 0, playing: false });
    expect(txt(".p-num", doc)).toBe("3 / 3");
    expect(doc.activeElement).toBe(field!);
    expect(field!.isConnected && field!.value).toBe("b1");
    expect(deck.talk()).toMatchObject({ blank: false, typed: "" });
    expect(log).toEqual(["draw pop"]);

    // one added while the popup is open is drawn at once, after the others; its removal disposes it, once
    const offLate = deck.presenterPanel((slot) => {
      log.push("late");
      slot.dataset.late = "";
      return () => { log.push("late off"); };
    });
    expect(log).toEqual(["draw pop", "late"]);
    expect(slots().map((s) => s.hasAttribute("data-late"))).toEqual([false, false, true]);
    offLate();
    offLate();
    expect(log).toEqual(["draw pop", "late", "late off"]);
    expect(slots()).toHaveLength(2);

    // the deck window goes away (reload): disposed, and the slots with them; P draws them again
    window.dispatchEvent(new Event("pagehide"));
    expect(log).toEqual(["draw pop", "late", "late off", "dispose pop"]);
    expect(slots()).toHaveLength(0);
    key(window, "p");
    expect(log.slice(3)).toEqual(["dispose pop", "draw pop"]);
    expect(slots()).toHaveLength(2);

    // the popup closed by hand and P at once (before its next tick): the old popup's panels are disposed before the
    // new one's are drawn
    Object.defineProperty(pop, "closed", { value: true, configurable: true });
    opens = pop2;
    key(window, "p");
    expect(log.slice(4)).toEqual(["draw pop", "dispose pop", "draw pop2"]);
    // a removal takes it off the open popup, and it is not drawn again
    offField();
    expect(log.slice(6)).toEqual(["draw pop2", "dispose pop2"]);
    window.dispatchEvent(new Event("pagehide"));
    key(window, "p");
    expect(log).toHaveLength(8);
    expect(errors).toHaveLength(4);                          // the throwing panel, once per render
    window.dispatchEvent(new Event("pagehide"));
  } finally {
    window.open = realOpen;
    console.error = realError;
    await pop.happyDOM.close();
    await pop2.happyDOM.close();
  }
});

// This one too keeps its deck's window listeners.
test("a checkbox or a button input in a panel takes no typing: a deck key from one is the deck's, a text field beside them keeps its keys", async () => {
  const data = talk();
  const pop = new HappyWindow();
  const realOpen = window.open;
  window.open = (() => pop as unknown as Window) as unknown as typeof window.open;
  try {
    const deck = await start(data, fakes(data, { open: [1, 2] }), { keys: true });
    const key = (target: EventTarget, k: string, o: KeyboardEventInit = {}) => {
      const own = (target === window ? window : pop) as unknown as { KeyboardEvent: typeof KeyboardEvent };
      const e = new own.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
      target.dispatchEvent(e);
      return e;
    };
    const inputs: Record<string, HTMLInputElement> = {};
    deck.presenterPanel((slot, { doc }) => {
      for (const type of ["checkbox", "button", "text"]) {
        const i = slot.appendChild(doc.createElement("input"));
        i.type = type;
        inputs[type] = i;
      }
    });
    const moves: string[] = [];
    deck.on((e) => { if (e.type === "move") moves.push(e.source); });
    key(window, "p");
    const { checkbox: box, button, text: field } = inputs;
    // with a control focused (clicked), the deck's keys still drive the deck and are taken (Space never ticks the box)
    clock = 1_000;
    expect(key(box!, "ArrowRight").defaultPrevented).toBe(true);
    await flush();
    expect(deck.state()).toMatchObject({ slide: 0, hold: 1 });
    clock = 2_000;
    expect(key(box!, " ", { code: "Space" }).defaultPrevented).toBe(true);
    clock = 3_000;
    expect(key(button!, " ", { code: "Space" }).defaultPrevented).toBe(true);
    expect(key(button!, "End").defaultPrevented).toBe(true);
    await flush();
    expect(moves).toEqual(["key", "key", "key", "key"]);
    expect(deck.state()).toMatchObject({ slide: 2, hold: 0 });
    expect(key(button!, "b", { code: "KeyB" }).defaultPrevented).toBe(true);
    expect(deck.talk().blank).toBe(true);
    expect(key(box!, "ิ", { code: "KeyB" }).defaultPrevented).toBe(true);
    expect(deck.talk().blank).toBe(false);
    // the text field beside them keeps its keys
    for (const [k, code] of [["b", "KeyB"], [" ", "Space"], ["ArrowLeft", "ArrowLeft"], ["1", "Digit1"]] as const) {
      expect(key(field!, k, { code }).defaultPrevented).toBe(false);
    }
    await flush();
    expect(moves).toHaveLength(4);
    expect(deck.state()).toMatchObject({ slide: 2, hold: 0 });
    expect(deck.talk()).toMatchObject({ blank: false, typed: "" });
    window.dispatchEvent(new Event("pagehide"));
  } finally {
    window.open = realOpen;
    await pop.happyDOM.close();
  }
});
