// The presenter window, the overview and the notes split by hold (happy-dom). The presenter is rendered into a
// window's document; most tests pass the test window itself, the focus test a second happy-dom window.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Window as HappyWindow } from "happy-dom";
import { notesWarnings, splitNotes } from "../../src/deck/runtime/notes.ts";
import { createOverview, overviewGrid, type Overview } from "../../src/deck/runtime/overview.ts";
import { startDeck, type DeckHandle, type DeckOptions } from "../../src/deck/runtime/player.ts";
import { clockText, nextSlideIndex, planDelta, renderPresenter, type PresenterView } from "../../src/deck/runtime/presenter.ts";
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

// Last: this deck keeps its window listeners for the rest of the file.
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
