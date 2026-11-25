// Tests for the control room (core/src/deck/narration/runtime/panel.ts). The popup is a separate happy-dom window,
// so any element the panel built from the test window's global document instead of the ctx it receives would end up
// in the wrong place and fail the queries below. popupHost() stands in for core's presenter: each time the popup is
// opened the panel gets a fresh section, the previous drawing is torn down first, and keydowns in the popup (except in
// text inputs) go to the deck's key claims.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window as HappyWindow } from "happy-dom";
import { CUT_MARK, mountPanel, STYLE_ID, type PanelData } from "../../src/deck/narration/runtime/panel.ts";
import { createModes, LOCKED, staleNote, type Status } from "../../src/deck/narration/runtime/modes.ts";
import { createMaster, createNarration, type Master } from "../../src/deck/narration/runtime/player.ts";
import { editable, keyName } from "../../src/deck/runtime/keys.ts";
import type { PresenterPanel } from "../../src/deck/runtime/presenter.ts";
import { FakeAudio, fakeClock, fakeDeck, manifestOf, type FakeDeck } from "./narration/fakes.ts";

/** Main slides of the narrated fixture (core/test/fixtures/deck/narrated) with their hold counts. */
const SLIDES = [{ id: "welcome", holds: 1 }, { id: "rota", holds: 3 }, { id: "booking", holds: 2 }, { id: "thanks", holds: 1 }];
/** Languages as in the fixture: slides in English, the narration script in Thai notes. */
const DATA: PanelData = { lang: "en", notesLangs: ["th"], narration: { lang: "th", sent: {} } };

let pop: HappyWindow;
let doc: Document;
/** how many timers anything started on the popup window */
let timers: number;
beforeEach(() => {
  pop = new HappyWindow({ url: "http://127.0.0.1:4173/" });
  doc = pop.document as unknown as Document;
  timers = 0;
  const w = pop as unknown as Record<string, unknown>;
  for (const k of ["setTimeout", "setInterval", "requestAnimationFrame"]) {
    const real = w[k] as (...a: unknown[]) => unknown;
    w[k] = (...a: unknown[]) => { timers++; return real.apply(pop, a); };
  }
});
afterEach(async () => {
  await pop.happyDOM.close();
});

/** A stand-in for core's presenter around deck `d`: open() shows the popup (as P does), close() takes it away. */
function popupHost(d: FakeDeck = fakeDeck(SLIDES)) {
  const root = doc.body.appendChild(doc.createElement("div"));
  root.id = "deck-presenter";
  const side = root.appendChild(doc.createElement("aside"));
  side.className = "p-side";
  const fns: PresenterPanel[] = [];
  let drawn: { fn: PresenterPanel; slot: HTMLElement; off?: () => void }[] = [];
  let open = false;
  const draw = (fn: PresenterPanel) => {
    const slot = side.appendChild(doc.createElement("section"));
    slot.className = "p-slot";
    const off = fn(slot, { doc, win: pop as unknown as Window });
    drawn.push({ fn, slot, ...(typeof off === "function" ? { off } : {}) });
  };
  const undraw = (x: (typeof drawn)[number]) => {
    x.off?.();
    x.slot.remove();
  };
  doc.addEventListener("keydown", (e: Event) => {
    const k = e as KeyboardEvent;
    if (k.isComposing || editable(k.target)) return;
    if (d.press(keyName(k), { repeat: k.repeat, fromPresenter: true })) k.preventDefault();
  });
  return {
    presenterPanel(fn: PresenterPanel) {
      fns.push(fn);
      if (open) draw(fn);
      return () => {
        const i = fns.indexOf(fn);
        if (i >= 0) fns.splice(i, 1);
        const x = drawn.find((y) => y.fn === fn);
        if (x) {
          drawn = drawn.filter((y) => y !== x);
          undraw(x);
        }
      };
    },
    on: d.on,
    state: d.state,
    deck: d,
    open() {
      open = true;
      for (const fn of fns) draw(fn);
    },
    close() {
      open = false;
      for (const x of drawn.splice(0)) undraw(x);
    },
    get panels() { return fns.length; },
  };
}

/** A hand-driven stand-in for the modes: put() merges into the status and notifies every listener. */
function stubModes(init: Partial<Status> = {}) {
  let s: Status = { mode: "MANUAL", previous: "MANUAL", speaking: null, cutAt: null, note: "", stale: [], ...init };
  const fns: ((s: Status) => void)[] = [];
  return {
    status: () => s,
    on(fn: (s: Status) => void) {
      fns.push(fn);
      return () => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1); };
    },
    put(p: Partial<Status>) {
      s = { ...s, ...p };
      for (const fn of [...fns]) fn(s);
    },
    get listeners() { return fns.length; },
  };
}

/** A real volume wrapped to report how many listeners it currently has. */
function countedMaster(): Master & { listeners: number } {
  const real = createMaster(null);
  let n = 0;
  return {
    value: real.value, set: real.set,
    on(fn) {
      n++;
      const off = real.on(fn);
      let live = true;
      return () => { if (live) { live = false; n--; off(); } };
    },
    get listeners() { return n; },
  };
}

const $ = <E extends Element = HTMLElement>(sel: string) => doc.querySelector<E>(`#deck-presenter .p-slot ${sel}`);
const $$ = (sel: string) => [...doc.querySelectorAll<HTMLElement>(`#deck-presenter .p-slot ${sel}`)];
const text = (sel: string) => ($(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
/** True when `sel` exists and no ancestor (itself included) has the hidden attribute. */
const visible = (sel: string) => {
  const e = $(sel);
  if (!e) return false;
  for (let x: HTMLElement | null = e; x; x = x.parentElement) if (x.hidden) return false;
  return true;
};
/** The chips as "<MODE> <key>", the active one suffixed " *". */
const chips = () => $$(".pp-chip").map((c) => `${c.textContent!.replace(/\s+/g, " ").trim()}${c.classList.contains("is-on") ? " *" : ""}`);
/** The rows as "<state>: <text>", state being past, now or next, plus " cut" on the row holding the marker. */
const lines = () => $$(".pp-line").map((l) => `${l.classList.contains("is-now") ? "now" : l.classList.contains("is-past") ? "past" : "next"}${l.querySelector(".pp-cut") ? " cut" : ""}: ${l.querySelector(".pp-text")!.textContent}`);
const key = (target: EventTarget, k: string, o: Record<string, unknown> = {}) => {
  const e = new pop.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  (target as unknown as { dispatchEvent(e: unknown): boolean }).dispatchEvent(e);
};
/** Identity check: the very same element objects, in order (so nothing was recreated). */
const same = (a: HTMLElement[], b: HTMLElement[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Status data for clip `key` with `n` made-up Thai sentences, sentence `sentence` active. */
const said = (key: string, sentence: number, n = 5) => ({ key, sentence, sentences: Array.from({ length: n }, (_, i) => `ประโยคที่ ${i + 1}`) });
/**
 * happy-dom computes no layout, so this assigns geometry by hand: row heights in px, stacked from 0, rounded to
 * integers the way Chrome reports them, and the list's visible height. A row with n text lines measures
 * 6 + 35.2 n px (22 px type at line height 1.6 plus 3 px padding top and bottom); the list is 260 px when full.
 */
const tall = (n: number) => 6 + 35.2 * n;
function layout(heights: number[], box = 260): HTMLElement {
  const list = $<HTMLElement>(".pp-lines")!;
  let y = 0;
  $$(".pp-line").forEach((l, i) => {
    const px = Math.round(heights[i]!);
    Object.defineProperty(l, "offsetTop", { value: y, configurable: true });
    Object.defineProperty(l, "offsetHeight", { value: px, configurable: true });
    y += px;
  });
  Object.defineProperty(list, "clientHeight", { value: box, configurable: true });
  Object.defineProperty(list, "scrollHeight", { value: Math.max(box, y), configurable: true });
  return list;
}
/** Sends deck `d` the events of a jump to `slide`/`hold` (0-based) followed by its settle. */
function moveTo(d: FakeDeck, slide: number, hold: number): void {
  d.events({ type: "move", from: { slide: d.pos.slide, hold: d.pos.hold }, to: { slide, hold }, action: "jump", source: "key" });
  d.events({ type: "settled", pos: { slide, hold } });
}

test("a chip per mode, each showing its key; only the active mode's chip is highlighted", () => {
  const h = popupHost();
  const m = stubModes();
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  expect(chips()).toEqual(["MANUAL x *", "NARRATE n", "AUTO a"]);
  m.put({ mode: "NARRATE" });
  expect(chips()).toEqual(["MANUAL x", "NARRATE n *", "AUTO a"]);
  m.put({ mode: "AUTO" });
  expect(chips()).toEqual(["MANUAL x", "NARRATE n", "AUTO a *"]);
  m.put({ mode: "MANUAL", previous: "AUTO" });
  expect(chips()).toEqual(["MANUAL x *", "NARRATE n", "AUTO a"]);
});

test("the message line mirrors status().note and is hidden when the note is empty", () => {
  const h = popupHost();
  const m = stubModes();
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  expect(visible(".pp-note")).toBe(false);
  m.put({ note: LOCKED });
  expect(visible(".pp-note")).toBe(true);
  expect(text(".pp-note")).toBe(LOCKED);
  m.put({ note: "no clip for rota/3" });
  expect(text(".pp-note")).toBe("no clip for rota/3");
  m.put({ note: "" });
  expect(visible(".pp-note")).toBe(false);
});

test("the stale warning lists the current hold's outdated clips for as long as status().stale has any", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  expect(visible(".pp-stale")).toBe(false);
  m.put({ stale: ["booking/2/1", "booking/2/2"], note: staleNote("booking/2") });
  expect(visible(".pp-stale")).toBe(true);
  // the clips may be older or newer than the build: the warning says only that their words differ
  expect(text(".pp-stale")).toBe("Stale booking/2/1, booking/2/2: voiced from other words than this build's script, not played");
  expect(text(".pp-stale-k")).toBe("Stale");
  expect(visible(".pp-note")).toBe(true);
  // the modes may clear their note while the hold is unchanged; the warning does not depend on it
  m.put({ note: "" });
  expect(visible(".pp-stale")).toBe(true);
  m.put({ stale: [] });
  expect(visible(".pp-stale")).toBe(false);
});

test("slider and volume stay in step both ways, and an unrelated status update does not reset a drag", () => {
  const h = popupHost();
  const m = stubModes();
  const master = countedMaster();
  mountPanel(h, { modes: m, master }, DATA);
  h.open();
  const range = $<HTMLInputElement>("input.pp-vol-range")!;
  expect(range.type).toBe("range");
  expect([range.min, range.max, range.value, text(".pp-vol-num")]).toEqual(["0", "100", "50", "50"]);
  range.value = "64";
  range.dispatchEvent(new pop.Event("input", { bubbles: true }) as unknown as Event);
  expect(master.value()).toBe(0.64);
  expect(text(".pp-vol-num")).toBe("64");
  master.set(0.25);
  expect([range.value, text(".pp-vol-num")]).toEqual(["25", "25"]);
  // the thumb has moved to 41 but no input event has fired yet: a mode change must not snap it back
  range.value = "41";
  m.put({ mode: "NARRATE", note: "something" });
  expect(range.value).toBe("41");
});

test("rows for the clip being spoken: highlight moves with the sentence, rows are reused within a clip, the active row is scrolled into view", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  expect(visible(".pp-said")).toBe(false);
  m.put({ speaking: said("rota/1", 0) });
  expect(visible(".pp-said")).toBe(true);
  expect(text(".pp-said .p-label")).toBe("Speaking · 1/5");
  expect(lines()).toEqual(["now: ประโยคที่ 1", "next: ประโยคที่ 2", "next: ประโยคที่ 3", "next: ประโยคที่ 4", "next: ประโยคที่ 5"]);
  // Thai script in an English deck: rows marked as Thai and set in the second-language face (.is-alt)
  const list = $<HTMLElement>(".pp-lines")!;
  expect([list.lang, list.classList.contains("is-alt")]).toEqual(["th", true]);
  const before = $$(".pp-line");

  // geometry: five 100 px rows, a 250 px list, scrolled to the top
  layout([100, 100, 100, 100, 100], 250);
  const fades = () => ["is-above", "is-below"].filter((c) => list.classList.contains(c));
  m.put({ speaking: said("rota/1", 1) });
  expect(same($$(".pp-line"), before)).toBe(true);
  expect(lines()).toEqual(["past: ประโยคที่ 1", "now: ประโยคที่ 2", "next: ประโยคที่ 3", "next: ประโยคที่ 4", "next: ประโยคที่ 5"]);
  expect(list.scrollTop).toBe(0); // row 2 is readable where it is
  expect(fades()).toEqual(["is-below"]); // rows hidden below: bottom mask only
  // row 4 spans 300-400 px; the list scrolls so row 3 starts at its top edge
  m.put({ speaking: said("rota/1", 3) });
  expect(list.scrollTop).toBe(200);
  expect(fades()).toEqual(["is-above", "is-below"]);
  // row 5: the scroll is clamped at its maximum, 500 - 250
  m.put({ speaking: said("rota/1", 4) });
  expect(list.scrollTop).toBe(250);
  expect(fades()).toEqual(["is-above"]);
  m.put({ note: "a note" });
  expect(same($$(".pp-line"), before)).toBe(true);

  // a different clip replaces the rows; when it ends the rows remain, all marked past
  m.put({ speaking: said("rota/2", 0, 2) });
  expect(lines()).toEqual(["now: ประโยคที่ 1", "next: ประโยคที่ 2"]);
  m.put({ speaking: null });
  expect(text(".pp-said .p-label")).toBe("Spoken");
  expect(lines()).toEqual(["past: ประโยคที่ 1", "past: ประโยคที่ 2"]);
  // back in MANUAL without a cut, the rows go away
  m.put({ mode: "MANUAL", previous: "NARRATE" });
  expect(visible(".pp-said")).toBe(false);
});

test("rows take the script's language; the second-language face is used only when it differs from the deck's", () => {
  const langOf = (data: PanelData) => {
    const h = popupHost();
    const m = stubModes({ mode: "NARRATE" });
    const off = mountPanel(h, { modes: m, master: countedMaster() }, data);
    h.open();
    m.put({ speaking: said("welcome/1", 0, 1) });
    const list = $<HTMLElement>(".pp-lines")!;
    const out = [list.lang, list.className];
    off();
    h.close();
    return out;
  };
  expect(langOf(DATA)).toEqual(["th", "pp-lines is-alt"]);
  // a Thai deck narrated from its own notes: same language, so the panel's normal face
  expect(langOf({ lang: "th", narration: { lang: "th", sent: {} } })).toEqual(["th", "pp-lines"]);
  expect(langOf({ lang: "en", notesLangs: ["th"], narration: { lang: "en", sent: {} } })).toEqual(["en", "pp-lines"]);
  // without narration data the deck's language is used
  expect(langOf({ lang: "en" })).toEqual(["en", "pp-lines"]);
});

test("after x the interrupted row carries the marker, and it disappears once narration resumes", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  m.put({ speaking: said("welcome/1", 2) });
  const before = $$(".pp-line");
  m.put({ speaking: null });
  m.put({ mode: "MANUAL", previous: "NARRATE", cutAt: said("welcome/1", 2) });
  expect(text(".pp-said .p-label")).toBe("Cut at 3/5");
  expect(lines()).toEqual(["past: ประโยคที่ 1", "past: ประโยคที่ 2", "now cut: ประโยคที่ 3", "next: ประโยคที่ 4", "next: ประโยคที่ 5"]);
  expect(text(".pp-cut")).toBe(CUT_MARK);
  expect(same($$(".pp-line"), before)).toBe(true);
  m.put({ mode: "NARRATE", cutAt: null, speaking: said("welcome/1", 2) });
  expect(lines()).toEqual(["past: ประโยคที่ 1", "past: ประโยคที่ 2", "now: ประโยคที่ 3", "next: ประโยคที่ 4", "next: ประโยคที่ 5"]);
  expect($$(".pp-cut")).toHaveLength(0);
});

test("the cut marker follows its hold: hidden while the deck shows any other hold, restored with its scroll on return", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  moveTo(h.deck, 1, 0);
  m.put({ speaking: said("rota/1", 0) });
  const list = layout([2, 2, 2, 2, 2].map(tall));
  for (const s of [1, 2, 3]) m.put({ speaking: said("rota/1", s) });
  m.put({ mode: "MANUAL", previous: "NARRATE", cutAt: said("rota/1", 3) });
  m.put({ speaking: null });
  expect(text(".pp-said .p-label")).toBe("Cut at 4/5");
  const built = $$(".pp-line");
  const at = list.scrollTop;
  expect(at).toBeGreaterThan(0);
  // to the first slide, then to rota's second hold: neither is where the cut happened
  moveTo(h.deck, 0, 0);
  expect(visible(".pp-said")).toBe(false);
  list.scrollTop = 0; // what Chrome does to a hidden element's scroll offset
  moveTo(h.deck, 1, 1);
  expect(visible(".pp-said")).toBe(false);
  moveTo(h.deck, 1, 0);
  expect(visible(".pp-said")).toBe(true);
  expect(lines()[3]).toBe("now cut: ประโยคที่ 4");
  expect(same($$(".pp-line"), built)).toBe(true);
  expect(list.scrollTop).toBe(at);
  // a cue block key ("booking/2/1") counts as booking's second hold
  m.put({ cutAt: said("booking/2/1", 0, 2) });
  expect(visible(".pp-said")).toBe(false);
  moveTo(h.deck, 2, 1);
  expect(text(".pp-said .p-label")).toBe("Cut at 1/2");
});

test("scrolling keeps the active row out of both masks, including when the cut marker makes it taller", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  // rows of two text lines (76.4 px each): row 3 ends at 229.2 px, inside the 260 px list yet within the 36 px bottom
  // mask, so the list scrolls until row 2 sits at the top edge
  m.put({ speaking: said("rota/1", 0) });
  let list = layout([2, 2, 2, 2, 2].map(tall));
  m.put({ speaking: said("rota/1", 1) });
  expect(list.scrollTop).toBe(0);
  m.put({ speaking: said("rota/1", 2) });
  expect(list.scrollTop).toBe(Math.floor(tall(2)));

  // rows of four text lines (146.8 px): row 2 and row 1 cannot both be in view, and row 2 must not start inside the
  // 24 px top mask, so the top edge lands on a line boundary inside row 1
  m.put({ speaking: said("rota/2", 0, 3) });
  list = layout([4, 4, 4].map(tall));
  m.put({ speaking: said("rota/2", 1, 3) });
  expect(list.scrollTop).toBe(Math.floor(3 + 2 * 35.2));
  const clear = (i: number) => {
    const l = $$(".pp-line")[i]!;
    const y = list.scrollTop;
    const max = list.scrollHeight - list.clientHeight;
    return l.offsetTop >= y + (y > 1 ? 24 : 0) && l.offsetTop + l.offsetHeight <= y + list.clientHeight - (y < max - 1 ? 36 : 0);
  };
  expect(clear(1)).toBe(true);

  // x during playback: the status still reports the sentence while the audio fades, then the marker (22.5 px) is
  // inserted into a three-line row; without a second scroll that row would reach into the bottom mask
  m.put({ speaking: said("welcome/1", 0) });
  list = layout([3, 3, 3, 3, 3].map(tall));
  m.put({ speaking: said("welcome/1", 1) });
  expect(list.scrollTop).toBe(0);
  m.put({ mode: "MANUAL", previous: "NARRATE", cutAt: said("welcome/1", 1) });
  list = layout([tall(3), tall(3) + 22.5, tall(3), tall(3), tall(3)]);
  m.put({ speaking: null });
  expect(lines()[1]).toBe("now cut: ประโยคที่ 2");
  expect(clear(1)).toBe(true);
  expect(list.scrollTop).toBe(Math.floor(3 + 35.2));

  // a row taller than the space between the masks: shown whole, with each mask shrunk to the gap on its side. A
  // six-line row fits under the last line of the row above; a seven-line row is placed at its own top
  const fades = () => ["is-above", "is-below"].filter((c) => list.classList.contains(c))
    .map((c) => `${c} ${list.style.getPropertyValue(c === "is-above" ? "--pp-fade-top" : "--pp-fade-bottom")}`);
  m.put({ mode: "NARRATE", cutAt: null, speaking: said("rota/2", 0, 3) });
  list = layout([2, 6, 2].map(tall));
  m.put({ speaking: said("rota/2", 1, 3) });
  expect(list.scrollTop).toBe(38);
  expect(fades()).toEqual(["is-above 24px", "is-below 5px"]);
  m.put({ speaking: said("rota/3", 0, 3) });
  list = layout([2, 7, 2].map(tall));
  m.put({ speaking: said("rota/3", 1, 3) });
  expect(list.scrollTop).toBe(76);
  expect(fades()).toEqual(["is-above 0px", "is-below 8px"]);
  // a normal-height row again: masks back to full size
  m.put({ speaking: said("rota/3", 2, 3) });
  expect(fades()).toEqual(["is-above 24px"]);
});

test("the key reference lists the narration keys; the notes-language key appears only when the deck has a second notes language", () => {
  const legendOf = (data: PanelData) => {
    const h = popupHost();
    const off = mountPanel(h, { modes: stubModes(), master: countedMaster() }, data);
    h.open();
    const legend = text(".pp-legend");
    off();
    h.close();
    return legend;
  };
  const two = legendOf(DATA);
  for (const k of ["n narrate mode", "a auto mode", "x / Esc stop and take over", "r resume where cut", "l switch notes language", "k pause or play the clip", "n / a pressed again: this hold from its start"]) {
    expect(two).toContain(k);
  }
  const one = legendOf({ lang: "en", narration: { lang: "en", sent: {} } });
  expect(one).toContain("r resume where cut");
  expect(one).not.toContain("notes language");
});

test("narrow popup: the mode chips, message line and stale warning are in the bottom dock, nothing else is", () => {
  const h = popupHost();
  mountPanel(h, { modes: stubModes({ mode: "NARRATE", note: "a note", stale: ["rota/2"] }), master: countedMaster() }, DATA);
  h.open();
  const dock = $(".pp-dock")!;
  expect([".pp-modes", ".pp-note", ".pp-stale"].map((s) => dock.contains($(s)))).toEqual([true, true, true]);
  expect([".pp-vol", ".pp-said", ".pp-legend"].map((s) => dock.contains($(s)))).toEqual([false, false, false]);
  // media queries are not evaluated by happy-dom, so the CSS text is checked here; the layout was checked by eye in
  // a headless Chrome screenshot
  const css = doc.getElementById(STYLE_ID)!.textContent!;
  const narrow = css.slice(css.indexOf("@media (max-width: 900px)"));
  expect(narrow).toMatch(/\.pp-dock \{[^}]*position: fixed; left: 0; right: 0; bottom: 0;/);
  expect(narrow).toMatch(/\.pp-dock \.pp-chip:not\(\.is-on\) \{ display: none; \}/);
  expect(narrow).toMatch(/\.p-body:has\(\.pp-dock\) \{ padding-bottom: calc\(30vh \+ 20px\); \}/);
  // in a wide popup the wrapper does not create a box
  expect(css).toMatch(/\.pp-dock \{ display: contents; \}/);
});

test("narrow popup: a message line that only repeats the stale warning is marked, and the dock leaves it out", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  mountPanel(h, { modes: m, master: countedMaster() }, DATA);
  h.open();
  const note = $(".pp-note")!;
  m.put({ stale: ["rota/2"], note: staleNote("rota/2") });
  expect(note.classList.contains("is-stale")).toBe(true);
  // the wide popup still shows both: the class only matters inside the narrow rules
  expect(visible(".pp-note")).toBe(true);
  // another note beside the warning is its own news, and so is a stale note once the warning has gone
  m.put({ note: "back to NARRATE: a key moved the deck" });
  expect(note.classList.contains("is-stale")).toBe(false);
  m.put({ stale: [], note: staleNote("rota/2") });
  expect(note.classList.contains("is-stale")).toBe(false);
  const css = doc.getElementById(STYLE_ID)!.textContent!;
  const at = css.indexOf("@media (max-width: 900px)");
  expect(css.slice(at)).toMatch(/\.pp-dock \.pp-note\.is-stale \{ display: none; \}/);
  expect(css.slice(0, at)).not.toContain("is-stale");
});

test("the key reference: every item stays on one line but the long last one, which may wrap in a narrow side panel", () => {
  const h = popupHost();
  mountPanel(h, { modes: stubModes(), master: countedMaster() }, DATA);
  h.open();
  const items = $$(".pp-leg");
  expect(items.map((i) => i.classList.contains("is-long"))).toEqual([...items.slice(1).map(() => false), true]);
  expect(items.at(-1)!.textContent).toContain("pressed again: this hold from its start");
  const css = doc.getElementById(STYLE_ID)!.textContent!;
  expect(css).toMatch(/\.pp-leg \{[^}]*white-space: nowrap;/);
  expect(css).toMatch(/\.pp-leg\.is-long \{[^}]*min-width: 0;[^}]*white-space: normal;/);
});

test("closing and reopening the popup redraws the same mode, rows and volume, with a single style element", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  const master = countedMaster();
  master.set(0.35);
  mountPanel(h, { modes: m, master }, DATA);
  h.open();
  m.put({ speaking: said("rota/1", 1), note: "a note", stale: [] });
  const snap = () => ({
    chips: chips(), note: visible(".pp-note") ? text(".pp-note") : null, lines: lines(), head: text(".pp-said .p-label"),
    vol: $<HTMLInputElement>("input.pp-vol-range")!.value,
  });
  const first = snap();
  h.close();
  expect(doc.querySelector(".p-slot")).toBeNull();
  expect(doc.getElementById(STYLE_ID)).toBeNull();
  h.open();
  expect(snap()).toEqual(first);
  expect(first).toMatchObject({ vol: "35", note: "a note", head: "Speaking · 2/5" });
  // the finished clip is also restored after a reopen
  m.put({ speaking: null });
  h.close();
  h.open();
  expect(text(".pp-said .p-label")).toBe("Spoken");
  expect(lines()).toHaveLength(5);
  expect(doc.querySelectorAll(`style#${STYLE_ID}`)).toHaveLength(1);
});

test("teardown: closing drops every listener, the panel sets no timer and claims no key, and its remover unregisters it", () => {
  const h = popupHost();
  const m = stubModes({ mode: "NARRATE" });
  const master = countedMaster();
  const off = mountPanel(h, { modes: m, master }, DATA);
  expect(h.deck.claims).toBe(0);
  h.open();
  expect([m.listeners, master.listeners, h.deck.listeners]).toEqual([1, 1, 1]);
  const range = $<HTMLInputElement>("input.pp-vol-range")!;
  h.close();
  expect([m.listeners, master.listeners, h.deck.listeners]).toEqual([0, 0, 0]);
  // input on the slider of a closed drawing changes nothing
  range.value = "90";
  range.dispatchEvent(new pop.Event("input", { bubbles: true }) as unknown as Event);
  expect(master.value()).toBe(0.5);

  h.open();
  expect([m.listeners, master.listeners, h.deck.listeners]).toEqual([1, 1, 1]);
  off();
  expect([h.panels, h.deck.claims, m.listeners, master.listeners, h.deck.listeners]).toEqual([0, 0, 0, 0, 0]);
  expect(doc.querySelector(".p-slot")).toBeNull();
  h.open();
  expect(doc.querySelector(".p-slot")).toBeNull();
  expect(timers).toBe(0);
});

/** Real modes and player on the fake clock and fake audio for deck `d`; `sent` may alter the script hashes given to the player. */
function realNarration(d: FakeDeck, clips: Parameters<typeof manifestOf>[0], sent: (s: Record<string, string>) => Record<string, string> = (s) => s) {
  const clock = fakeClock();
  FakeAudio.all = [];
  FakeAudio.refuse = null;
  const made = manifestOf(clips);
  const n = createNarration({
    load: () => Promise.resolve(made.manifest), base: "/voice/", audio: () => new FakeAudio(clock, made.lengths), timers: clock,
    master: createMaster(null), sent: sent(made.sent),
  });
  const m = createModes({ h: d, slides: d.slides.map((s) => ({ id: s.id, layout: "bullets", appendix: s.appendix, params: {} })), narration: n, timers: clock });
  return { clock, n, m };
}

test("end to end with real modes: a second n plays rota/1, rows track playback, x leaves the marker, r continues from it", async () => {
  const d = fakeDeck([{ id: "rota", holds: 3 }]);
  const { clock, n, m } = realNarration(d, { "rota/1": { len: 5, sentences: 5 }, "rota/2": { len: 1 } });
  const h = popupHost(d);
  mountPanel(h, { modes: m, master: createMaster(null) }, DATA);
  h.open();
  d.press("n");
  await clock.advance(10);
  expect(chips()).toEqual(["MANUAL x", "NARRATE n *", "AUTO a"]);
  // switching to NARRATE leaves the hold already on screen to the presenter
  expect(visible(".pp-said")).toBe(false);
  // a second n, pressed in the popup, plays the current hold
  key(doc.body, "n", { code: "KeyN" });
  await clock.advance(100);
  expect(lines()).toEqual(["now: rota/1 s0", "next: rota/1 s1", "next: rota/1 s2", "next: rota/1 s3", "next: rota/1 s4"]);
  const built = $$(".pp-line");
  await clock.advance(1100);
  expect(lines()[1]).toBe("now: rota/1 s1");
  expect(same($$(".pp-line"), built)).toBe(true);
  // x pressed in the popup: audio fades out, the marker goes on the row that was playing
  key(doc.body, "x", { code: "KeyX" });
  await clock.advance(200);
  expect(m.mode()).toBe("MANUAL");
  expect(chips()[0]).toBe("MANUAL x *");
  expect(lines()).toEqual(["past: rota/1 s0", "now cut: rota/1 s1", "next: rota/1 s2", "next: rota/1 s3", "next: rota/1 s4"]);
  expect(same($$(".pp-line"), built)).toBe(true);
  // on hold 2 the marker is hidden; back on hold 1 it returns, and r picks up from that sentence
  moveTo(d, 0, 1);
  await clock.advance(100);
  expect(m.status().cutAt?.key).toBe("rota/1");
  expect(visible(".pp-said")).toBe(false);
  moveTo(d, 0, 0);
  await clock.advance(100);
  expect(lines()[1]).toBe("now cut: rota/1 s1");
  key(doc.body, "r", { code: "KeyR" });
  await clock.advance(600);
  expect(m.mode()).toBe("NARRATE");
  expect(lines()[1]).toBe("now: rota/1 s1");
  expect($$(".pp-cut")).toHaveLength(0);
  m.dispose();
  n.dispose();
});

test("end to end with real modes: a clip voiced from older words plays nothing, and the panel shows the warning", async () => {
  const d = fakeDeck([{ id: "rota", holds: 3 }]);
  // rota/2's words were edited after it was voiced, so its manifest hash no longer matches the script
  const { clock, n, m } = realNarration(d, { "rota/1": { len: 1 }, "rota/2": { len: 1 } }, (s) => ({ ...s, "rota/2": "another hash" }));
  const h = popupHost(d);
  mountPanel(h, { modes: m, master: createMaster(null) }, DATA);
  h.open();
  d.press("n");
  await clock.advance(10);
  const play = (hold: number) => {
    d.events({ type: "move", from: { slide: 0, hold: d.pos.hold }, to: { slide: 0, hold }, action: "play", source: "key" });
    d.events({ type: "play", to: { slide: 0, hold } });
  };
  play(1);
  await clock.advance(100);
  expect(FakeAudio.sounding()).toEqual([]);
  expect(visible(".pp-stale")).toBe(true);
  expect(text(".pp-stale")).toBe("Stale rota/2: voiced from other words than this build's script, not played");
  expect(text(".pp-note")).toBe("stale audio for rota/2: voiced from other words than this build's script");
  // hold 3 has no clip at all: the warning goes and the message line reports the missing clip
  d.events({ type: "settled", pos: { slide: 0, hold: 1 } });
  play(2);
  await clock.advance(100);
  expect(visible(".pp-stale")).toBe(false);
  expect(text(".pp-note")).toBe("no clip for rota/3");
  m.dispose();
  n.dispose();
});
