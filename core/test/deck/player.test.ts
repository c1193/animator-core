import { test, expect, beforeEach } from "bun:test";
import { Window as HappyWindow } from "happy-dom";
import { editable } from "../../src/deck/runtime/keys.ts";
import { formatHash, keyToNav, parseHash, startDeck, type DeckHandle, type DeckOptions } from "../../src/deck/runtime/player.ts";
import { FRAME } from "../../src/deck/runtime/motion.ts";
import type { DeckData, SlideModule } from "../../src/deck/runtime/types.ts";
import type { Box, Timeline } from "../../src/kit/util.ts";
import { deckData, fakeModule, manualDriverModule, stubFonts } from "./helpers.ts";

let host: HTMLElement;
let clock = 0;
beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
  stubFonts();
  history.replaceState(null, "", "#");
  clock = 0;
});

/** Keys and hash off unless a test turns them on (decks of earlier tests stay alive in the shared window). Presses 1 s apart. */
const start = (data: DeckData, modules: Record<string, SlideModule>, opts: DeckOptions = {}): Promise<DeckHandle> =>
  startDeck(host, data, modules, { keys: false, hash: false, now: () => (clock += 1000), ...opts });
const seq = (id: string) => host.querySelector(`.seq[data-seq="${id}"]`) as HTMLElement;
const t = (id: string) => (seq(id).querySelector(".world") as HTMLElement).dataset.t;
const visible = () => [...host.querySelectorAll<HTMLElement>(".seq")].filter((s) => s.style.visibility === "visible").map((s) => s.dataset.seq);
const mounted = () => [...host.querySelectorAll<HTMLElement>(".seq")].map((s) => s.dataset.seq).sort();
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

const ids = (...list: string[]) => deckData(list.map((id) => ({ id })));
const fakes = (holds: Record<string, number[]>) =>
  Object.fromEntries(Object.entries(holds).map(([id, h]) => [`scene:${id}`, fakeModule(h)]));

test("starts on the first slide's first hold with only that slide visible", async () => {
  const deck = await start(ids("a", "b", "c"), fakes({ a: [1, 2], b: [1], c: [1] }));
  await deck.ready;
  expect(deck.state()).toEqual({ slide: 0, hold: 0, playing: false, id: "a" });
  expect(visible()).toEqual(["a"]);
  expect(seq("a").style.opacity).toBe("1");
  expect(seq("b").style.visibility).toBe("hidden");
  expect(t("a")).toBe("1");
  expect(deck.slides).toEqual([
    { id: "a", holds: 2, appendix: false }, { id: "b", holds: 1, appendix: false }, { id: "c", holds: 1, appendix: false },
  ]);
  expect((window as unknown as { __deck?: DeckHandle }).__deck).toBe(deck);
  expect(document.documentElement.dataset.aspect).toBe("16:9");
});

test("goto settles the slide timeline at the hold time", async () => {
  const deck = await start(ids("a", "b"), fakes({ a: [0.5, 1, 2], b: [1] }));
  await deck.goto(0, 1);
  expect(t("a")).toBe("1");
  await deck.goto("a", 2);
  expect(t("a")).toBe("2");
  await deck.goto(0, 0);
  expect(t("a")).toBe("0.5");
  await deck.goto("b");
  expect(deck.state()).toEqual({ slide: 1, hold: 0, playing: false, id: "b" });
  expect(t("b")).toBe("1");
  await expect(deck.goto("nope")).rejects.toThrow(/no slide "nope"/);
});

test("next plays to the next hold and resolves when the driver settles", async () => {
  const m = manualDriverModule([1, 2]);
  const deck = await start(ids("a", "b"), { "scene:a": m.module, ...fakes({ b: [1] }) });
  expect(t("a")).toBe("1");
  let done = false;
  const p = deck.next().then(() => { done = true; });
  expect(await m.playing()).toBe(2);
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: true, id: "a" });
  await flush();
  expect(done).toBe(false);
  m.release();
  await p;
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: false, id: "a" });
  expect(t("a")).toBe("2");
});

test("a press during play calls driver.cancel and settles at the target", async () => {
  const m = manualDriverModule([1, 2]);
  const deck = await start(ids("a", "b"), { "scene:a": m.module, ...fakes({ b: [1] }) });
  const first = deck.next();
  await m.playing();
  await deck.next();
  expect(m.log.slice(-3)).toEqual(["playTo 2", "cancel", "settle 2"]);
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: false, id: "a" });
  expect(t("a")).toBe("2");
  await first;
  expect(deck.state().playing).toBe(false);
});

test("a finished step's late tail never ends the step that follows it", async () => {
  const m = manualDriverModule([1, 2, 3]);
  const deck = await start(ids("a"), { "scene:a": m.module });
  const first = deck.next();
  await m.playing();
  deck.dispatch({ type: "next", at: (clock += 1000) });      // finish: the first playTo resolves (later, in a microtask)
  deck.dispatch({ type: "next", at: (clock += 1000) });      // a new play, started before that microtask runs
  await first;
  await flush();
  expect(deck.state()).toEqual({ slide: 0, hold: 2, playing: true, id: "a" });
  expect(await m.playing()).toBe(3);
  m.release();
  await flush();
  expect(deck.state().playing).toBe(false);
});

test("hiding the window finishes the step in flight", async () => {
  const m = manualDriverModule([1, 2]);
  const deck = await start(ids("a"), { "scene:a": m.module });
  const p = deck.next();
  await m.playing();
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  try {
    document.dispatchEvent(new Event("visibilitychange"));
  } finally {
    delete (document as unknown as { visibilityState?: string }).visibilityState;
  }
  await p;
  await flush();
  expect(m.log.slice(-2)).toEqual(["cancel", "settle 2"]);
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: false, id: "a" });
  expect(t("a")).toBe("2");
});

test("changing slide shows the new slide at its first hold and hides the old one", async () => {
  const m = manualDriverModule([0.5, 1]);
  const deck = await start(ids("a", "b"), { ...fakes({ a: [1] }), "scene:b": m.module });
  const p = deck.next();
  expect(await m.playing()).toBe(0.5);
  expect(m.log).toEqual(["settle 0", "playTo 0.5"]);       // the incoming timeline starts at 0
  expect(visible()).toEqual(["b"]);                          // transition: cut
  m.release();
  await p;
  expect(deck.state()).toEqual({ slide: 1, hold: 0, playing: false, id: "b" });
  expect(t("b")).toBe("0.5");
  expect(seq("a").style.visibility).toBe("hidden");
  expect(seq("a").style.opacity).toBe("0");
});

test("swap fades the old slide out before the new one shows, and a press completes both at once", async () => {
  const m = manualDriverModule([0.5, 1]);
  const data = deckData([{ id: "a" }, { id: "b", transition: "swap" }]);
  const deck = await start(data, { ...fakes({ a: [1] }), "scene:b": m.module });
  const p = deck.next();
  await flush();
  expect(visible()).toEqual(["a"]);                          // the old slide fades out alone: never two slides on screen
  expect(seq("b").style.opacity).toBe("0");
  expect(m.log).toEqual(["settle 0"]);                       // the incoming timeline waits for MOTION.swapOut
  await deck.next();                                         // finish
  expect(visible()).toEqual(["b"]);
  expect(seq("a").style.opacity).toBe("0");
  expect(seq("b").style.opacity).toBe("1");
  expect(t("b")).toBe("0.5");
  expect(deck.state()).toEqual({ slide: 1, hold: 0, playing: false, id: "b" });
  await p;
  expect(m.log).not.toContain("playTo 0.5");                 // the step was finished before its delay ran out
});

test("swap shows the new slide, alone, once the old one has faded out, and starts its timeline then", async () => {
  const m = manualDriverModule([0.5, 1]);
  const data = deckData([{ id: "a" }, { id: "b", transition: "swap" }]);
  const deck = await start(data, { ...fakes({ a: [1] }), "scene:b": m.module });
  const p = deck.next();
  expect(await m.playing()).toBe(0.5);                       // the gsap ticker ran MOTION.swapOut in real time
  expect(visible()).toEqual(["b"]);
  expect(seq("a").style.opacity).toBe("0");
  expect(seq("b").style.opacity).toBe("1");                  // at once, no fade-in: its own build is the entrance
  m.release();
  await p;
  expect(visible()).toEqual(["b"]);
  expect(seq("b").style.opacity).toBe("1");
  expect(deck.state()).toEqual({ slide: 1, hold: 0, playing: false, id: "b" });
});

test("with no hash the first slide plays its build from time 0; a press during it lands on the hold", async () => {
  history.replaceState(null, "", location.pathname);
  const m = manualDriverModule([1, 2]);
  const deck = await start(ids("a", "b"), { "scene:a": m.module, ...fakes({ b: [1] }) }, { hash: true });
  // started: the frame at time 0 is on screen and the step to the first hold is in flight
  expect(deck.state()).toEqual({ slide: 0, hold: 0, playing: true, id: "a" });
  expect(visible()).toEqual(["a"]);
  expect(m.log[0]).toBe("settle 0");
  expect(await m.playing()).toBe(1);
  m.release();
  await flush();
  expect(deck.state()).toEqual({ slide: 0, hold: 0, playing: false, id: "a" });
  expect(t("a")).toBe("1");
  expect(location.hash).toBe("#a/1");
  expect(mounted()).toEqual(["a", "b"]);

  // again, and a press while the first build plays finishes it
  history.replaceState(null, "", "#");
  document.body.innerHTML = "";
  host = document.body.appendChild(document.createElement("div"));
  const again = await start(ids("a", "b"), { "scene:a": m.module, ...fakes({ b: [1] }) }, { hash: true });
  expect(await m.playing()).toBe(1);
  await again.next();
  expect(m.log.slice(-2)).toEqual(["cancel", "settle 1"]);
  expect(again.state()).toEqual({ slide: 0, hold: 0, playing: false, id: "a" });
  expect(t("a")).toBe("1");
});

test("with a hash the deck settles there at once", async () => {
  history.replaceState(null, "", "#a/1");
  const m = manualDriverModule([1, 2]);
  const deck = await start(ids("a", "b"), { "scene:a": m.module, ...fakes({ b: [1] }) }, { hash: true });
  expect(deck.state()).toEqual({ slide: 0, hold: 0, playing: false, id: "a" });
  expect(m.log).toEqual(["settle 1"]);
  expect(t("a")).toBe("1");
});

test("prev lands on the previous slide's last hold", async () => {
  const deck = await start(ids("a", "b"), fakes({ a: [0.5, 1, 2], b: [1] }));
  await deck.goto("b");
  await deck.prev();
  expect(deck.state()).toEqual({ slide: 0, hold: 2, playing: false, id: "a" });
  expect(t("a")).toBe("2");
  expect(visible()).toEqual(["a"]);
});

test("enter and leave are called once per change of current slide, dispose on unmount", async () => {
  const log: string[] = [];
  const spy = (name: string): SlideModule => ({
    mount(_root, ctx) {
      log.push(`${name} mount`);
      const tl = ctx.gsap.timeline({ paused: true });
      tl.to({}, { duration: 1 });
      return { tl, enter: () => log.push(`${name} enter`), leave: () => log.push(`${name} leave`), dispose: () => log.push(`${name} dispose`) };
    },
  });
  const names = ["a", "b", "c", "d"];
  const deck = await start(ids(...names), Object.fromEntries(names.map((n) => [`scene:${n}`, spy(n)])));
  // the probe mounts and disposes every slide once, then the live window is a (current) and b (next)
  expect(log).toEqual([
    "a mount", "a dispose", "b mount", "b dispose", "c mount", "c dispose", "d mount", "d dispose",
    "a mount", "a enter", "b mount",
  ]);
  log.length = 0;
  await deck.goto("c");
  // c is mounted on demand first (a failed mount leaves a current), then a leaves and c enters; the window is trimmed after the frame settles
  expect(log).toEqual(["c mount", "a leave", "c enter", "a dispose", "d mount"]);
  log.length = 0;
  await deck.goto("c");                                      // same slide: no change of current
  expect(log).toEqual([]);
  await deck.prev();
  expect(log).toEqual(["c leave", "b enter", "d dispose", "a mount"]);
});

test("only the previous, current and next slides are mounted", async () => {
  const deck = await start(ids("a", "b", "c", "d", "e", "f"), fakes({ a: [1], b: [1], c: [1], d: [1], e: [1], f: [1] }));
  expect(mounted()).toEqual(["a", "b"]);
  await deck.goto(3);
  expect(mounted()).toEqual(["c", "d", "e"]);
  await deck.goto("f");
  expect(mounted()).toEqual(["e", "f"]);
});

test("a module that returns a bare timeline gets one hold at its end", async () => {
  const bare: SlideModule = {
    mount(root, ctx) {
      const tl = ctx.gsap.timeline({ paused: true });
      tl.to(root, { opacity: 0.5, duration: 1.5 });
      return tl;
    },
  };
  const deck = await start(ids("a"), { "scene:a": bare });
  expect(deck.slides[0]!.holds).toBe(1);
  expect((seq("a").querySelector(".world") as HTMLElement).style.opacity).toBe("0.5");   // settled at 1.5 s
});

test("holds are sorted, deduplicated and clamped to the timeline", async () => {
  const odd: SlideModule = {
    mount(root, ctx) {
      const tl = (fakeModule([1]).mount(root, ctx) as { tl: Timeline }).tl;
      return { tl, holds: [2, 0.5, 0.5, 9] };
    },
  };
  const empty: SlideModule = { mount: (_root, ctx) => ({ tl: ctx.gsap.timeline({ paused: true }) }) };
  const deck = await start(ids("a", "z"), { "scene:a": odd, "scene:z": empty });
  expect(deck.slides.map((s) => s.holds)).toEqual([2, 1]);  // [0.5, 1] and, for a 0 s timeline, [0]
  expect(t("a")).toBe("0.5");
  await deck.goto(0, 1);
  expect(t("a")).toBe("1");
});

const SL = [{ id: "a", holds: 2 }, { id: "b", holds: 3 }];
test("hash clamps to a valid position", () => {
  expect(parseHash("#gone/7", SL)).toEqual({ slide: 0, hold: 0 });
  expect(parseHash("#b/99", SL)).toEqual({ slide: 1, hold: SL[1]!.holds - 1 });
  expect(parseHash("#b/0", SL)).toEqual({ slide: 1, hold: 0 });
  expect(parseHash("", SL)).toEqual({ slide: 0, hold: 0 });
  expect(parseHash("#b", SL)).toEqual({ slide: 1, hold: 0 });
  expect(parseHash("#b/x", SL)).toEqual({ slide: 1, hold: 0 });
  expect(formatHash("b", 1)).toBe("#b/2");
  expect(parseHash(formatHash("b", 2), SL)).toEqual({ slide: 1, hold: 2 });
});

test("the hash follows every settle and uses replaceState", async () => {
  const m = manualDriverModule([0.5, 1]);
  history.replaceState(null, "", "#b/1");
  const length = history.length;
  const deck = await start(ids("a", "b"), { ...fakes({ a: [1, 2] }), "scene:b": m.module }, { hash: true });
  expect(deck.state()).toMatchObject({ slide: 1, hold: 0 });  // read once at start
  expect(t("b")).toBe("0.5");
  const p = deck.next();
  await m.playing();
  m.release();
  await p;
  expect(location.hash).toBe("#b/2");
  await deck.goto("a", 1);
  expect(location.hash).toBe("#a/2");
  await deck.prev();
  expect(location.hash).toBe("#a/1");
  expect(history.length).toBe(length);
});

test("the hash is neither read nor written with hash: false", async () => {
  history.replaceState(null, "", "#b/1");
  const deck = await start(ids("a", "b"), fakes({ a: [1, 2], b: [1] }));
  expect(deck.state().slide).toBe(0);
  expect(location.hash).toBe("#b/1");     // the start settle on a/1 does not write "#a/1"
  await deck.goto("a", 1);
  expect(deck.state()).toMatchObject({ slide: 0, hold: 1 });
  expect(location.hash).toBe("#b/1");     // nor does a later settle ("#a/2")
});

test("a mount error names the slide", async () => {
  const boom: SlideModule = { mount: () => { throw new Error("bad params"); } };
  await expect(start(ids("a", "b"), { ...fakes({ a: [1] }), "scene:b": boom })).rejects.toThrow(/slide "b".*bad params/);
  await expect(start(ids("a", "b"), fakes({ a: [1] }))).rejects.toThrow(/slide "b"/);    // no module for it
  const notTl = { mount: () => ({}) } as unknown as SlideModule;
  await expect(start(ids("a"), { "scene:a": notTl })).rejects.toThrow(/slide "a".*timeline/);
  // a far slide's page frame fails at start, not when the talk reaches it
  const far = deckData([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d", chrome: true, title: "ไม่ได้ตัดคำ" }]);
  await expect(start(far, fakes({ a: [1], b: [1], c: [1], d: [1] }))).rejects.toThrow(/slide "d".*not pre-segmented/);
});

test("layout slides use the module of their layout, and ctx.content follows chrome", async () => {
  const seen: { id: string; content: unknown }[] = [];
  const probe: SlideModule = {
    mount(root, ctx) {
      seen.push({ id: root.closest(".seq")?.getAttribute("data-seq") ?? "(probe)", content: ctx.content });
      return ctx.gsap.timeline({ paused: true });
    },
  };
  const data = deckData([
    { id: "a", layout: "statement", chrome: true, title: "Hello there" },
    { id: "b", layout: "statement", chrome: false },
  ]);
  await start(data, { statement: probe });
  const live = seen.filter((s) => s.id !== "(probe)");
  expect(live.map((s) => s.id)).toEqual(["a", "b"]);
  expect(live[0]!.content).toEqual({ x: 96, y: 288, w: 1728, h: 672 });     // FRAME.content
  expect(live[1]!.content).toEqual({ x: 96, y: 54, w: 1728, h: 972 });      // the safe area
  const chrome = seq("a").firstElementChild as HTMLElement;
  expect(chrome.className).toBe("deck-chrome");
  expect(chrome.nextElementSibling!.className).toBe("world");
  expect(chrome.querySelector(".deck-title")!.textContent).toBe("Hello there");
  expect(chrome.querySelector(".deck-page")!.textContent).toBe("1 / 2");
  expect(seq("b").querySelector(".deck-chrome")).toBeNull();
});

test("a slide with a footnote has a shorter content box", async () => {
  const seen: { id: string; content: Box }[] = [];
  const probe: SlideModule = {
    mount(root, ctx) {
      seen.push({ id: root.closest(".seq")?.getAttribute("data-seq") ?? "(probe)", content: ctx.content });
      return ctx.gsap.timeline({ paused: true });
    },
  };
  const data = deckData([
    { id: "a", layout: "statement", chrome: true, title: "With a note", footnote: "Source: an invented survey" },
    { id: "b", layout: "statement", chrome: true, title: "Without one" },
  ]);
  await start(data, { statement: probe });
  const [probeA, probeB, a, b] = seen;
  expect(seen.map((s) => s.id)).toEqual(["(probe)", "(probe)", "a", "b"]);
  // the content box ends above the footnote's own row, which ends above the footer
  expect(a!.content).toEqual({ ...FRAME.content, h: a!.content.h });
  expect(a!.content.h).toBeLessThan(FRAME.content.h);
  expect(a!.content.y + a!.content.h).toBeLessThanOrEqual(FRAME.footnote.y);
  expect(FRAME.footnote.y + FRAME.footnote.h).toBeLessThanOrEqual(FRAME.footer.y);
  expect(probeA!.content).toEqual(a!.content);                 // the probe mount (hold count) sees the same box
  expect(b!.content).toEqual(FRAME.content);
  expect(probeB!.content).toEqual(FRAME.content);
  const note = seq("a").querySelector(".deck-chrome > .deck-footnote") as HTMLElement;
  expect(note.textContent).toBe("Source: an invented survey");
  const f = FRAME.footnote;
  expect([note.style.left, note.style.top, note.style.width, note.style.height]).toEqual([`${f.x}px`, `${f.y}px`, `${f.w}px`, `${f.h}px`]);
  expect(seq("b").querySelector(".deck-footnote")).toBeNull();
});

test("ctx.slide carries the slide's id, title and tag", async () => {
  const seen: unknown[] = [];
  const probe: SlideModule = {
    mount(_root, ctx) {
      seen.push(ctx.slide);
      return ctx.gsap.timeline({ paused: true });
    },
  };
  const data = deckData([
    { id: "a", layout: "title", title: "Deck title", tag: "Part one" },
    { id: "b", layout: "title" },
  ]);
  data.segments = { "Deck title": ["Deck", " ", "title"], "Part one": ["Part", " ", "one"] };
  await start(data, { title: probe });
  expect(seen[0]).toEqual({ id: "a", title: "Deck title", tag: "Part one" });
  expect(seen[1]).toEqual({ id: "b" });
});

test("keys map to navigation events", () => {
  const k = (key: string, o: { shiftKey?: boolean; repeat?: boolean } = {}) => keyToNav({ key, code: "", shiftKey: false, repeat: false, ...o }, 5);
  expect(k("ArrowRight")).toEqual({ type: "next", at: 5, repeat: false });
  expect(k(" ")?.type).toBe("next");
  expect(k("PageDown")?.type).toBe("next");
  expect(k("Enter")?.type).toBe("enter");
  expect(k("ArrowLeft")?.type).toBe("prev");
  expect(k("PageUp")?.type).toBe("prev");
  expect(k("ArrowRight", { shiftKey: true })?.type).toBe("nextSlide");
  expect(k("ArrowLeft", { shiftKey: true })?.type).toBe("prevSlide");
  expect(k("Home")?.type).toBe("home");
  expect(k("End")?.type).toBe("end");
  expect(k("Backspace")?.type).toBe("back");
  expect(k("o")?.type).toBe("overview");
  expect(k("B")?.type).toBe("blank");
  expect(k(".")?.type).toBe("blank");
  expect(k("k")?.type).toBe("pause");
  expect(k("7")).toEqual({ type: "digit", d: "7", at: 5 });
  expect(k("7", { repeat: true })).toBeNull();
  expect(k("ArrowRight", { repeat: true })).toEqual({ type: "next", at: 5, repeat: true });
  expect(k("x")).toBeNull();
});

test("letter and digit keys work with a Thai keyboard layout active", () => {
  // Kedmanee: KeyB types "ิ", KeyO "น", KeyK "า", Period "ใ", Digit1 "ๅ", Digit2 "/" (ASCII, still not a digit)
  const k = (key: string, code: string) => keyToNav({ key, code, shiftKey: false, repeat: false }, 5);
  expect(k("ิ", "KeyB")?.type).toBe("blank");
  expect(k("น", "KeyO")?.type).toBe("overview");
  expect(k("า", "KeyK")?.type).toBe("pause");
  expect(k("ใ", "Period")?.type).toBe("blank");
  expect(k("ๅ", "Digit1")).toEqual({ type: "digit", d: "1", at: 5 });
  expect(k("/", "Digit2")).toEqual({ type: "digit", d: "2", at: 5 });
  expect(k("ร", "KeyI")).toBeNull();
  // a Latin layout keeps its labels (e.key wins when it is a Latin letter)
  expect(k("b", "KeyN")?.type).toBe("blank");
  // numpad digits follow e.key (NumLock off: Numpad1 is End)
  expect(k("3", "Numpad3")).toEqual({ type: "digit", d: "3", at: 5 });
  expect(k("End", "Numpad1")?.type).toBe("end");
});

test("editable: inside an input, a textarea, a select or a contenteditable, in this window or another", async () => {
  const pop = new HappyWindow();
  try {
    const add = (doc: Document, tag: string) => doc.body.appendChild(doc.createElement(tag));
    expect(editable(null)).toBe(false);
    expect(editable(window)).toBe(false);
    expect(editable(document)).toBe(false);
    expect(editable(document.body)).toBe(false);
    for (const tag of ["input", "textarea", "select"]) expect(editable(add(document, tag))).toBe(true);
    const rich = add(document, "div");
    const inner = rich.appendChild(document.createElement("b"));
    expect(editable(inner)).toBe(false);
    rich.setAttribute("contenteditable", "");
    expect(editable(inner)).toBe(true);
    rich.setAttribute("contenteditable", "false");
    expect(editable(inner)).toBe(false);
    // the presenter popup's elements belong to another window
    const other = pop.document as unknown as Document;
    expect(editable(add(other, "input"))).toBe(true);
    expect(editable(other.body)).toBe(false);
  } finally {
    await pop.happyDOM.close();
  }
});

// Last: this deck keeps its window listeners for the rest of the file.
test("window keys drive the deck; reload keys are blocked; o without an overview does nothing; a text field keeps its keys", async () => {
  const deck = await start(ids("a", "b", "c"), fakes({ a: [1], b: [1, 2], c: [1] }), { keys: true, overview: false });
  const press = (key: string, o: KeyboardEventInit = {}, target: EventTarget = window) => {
    const e = new KeyboardEvent("keydown", { key, cancelable: true, ...o });
    target.dispatchEvent(e);
    return e;
  };
  expect(press("o").defaultPrevented).toBe(false);
  expect(press("End").defaultPrevented).toBe(true);
  await flush();
  expect(deck.state()).toEqual({ slide: 2, hold: 0, playing: false, id: "c" });
  press("ArrowLeft", { shiftKey: true });
  await flush();
  expect(deck.state()).toMatchObject({ slide: 1, hold: 1 });
  expect(press("F5").defaultPrevented).toBe(true);
  expect(press("r", { ctrlKey: true }).defaultPrevented).toBe(true);
  expect(press("r", { metaKey: true }).defaultPrevented).toBe(true);
  expect(press("l", { ctrlKey: true }).defaultPrevented).toBe(false);
  const back = new MouseEvent("mouseup", { button: 3, cancelable: true });
  window.dispatchEvent(back);
  expect(back.defaultPrevented).toBe(true);
  press("b");
  expect((host.querySelector(".deck-blank") as HTMLElement).style.display).toBe("block");
  press("b");
  expect((host.querySelector(".deck-blank") as HTMLElement).style.display).toBe("none");
  press("ิ", { code: "KeyB" });                               // the same key with a Thai layout active
  expect((host.querySelector(".deck-blank") as HTMLElement).style.display).toBe("block");
  press("b");
  expect(press("พ", { code: "KeyR", ctrlKey: true }).defaultPrevented).toBe(true);
  // keys typed into a text field stay there, with a Thai layout too; reload keys are still blocked from it
  const blank = () => (host.querySelector(".deck-blank") as HTMLElement).style.display;
  const field = document.body.appendChild(document.createElement("input"));
  const typed = (key: string, o: KeyboardEventInit = {}) => press(key, { bubbles: true, ...o }, field);
  const was = { state: deck.state(), talk: deck.talk() };
  for (const [key, code] of [["b", "KeyB"], ["1", "Digit1"], [" ", "Space"], ["Enter", "Enter"], ["ArrowLeft", "ArrowLeft"], ["ิ", "KeyB"], ["ๅ", "Digit1"]]) {
    expect(typed(key!, { code }).defaultPrevented).toBe(false);
  }
  await flush();
  expect(deck.state()).toEqual(was.state);
  expect(deck.talk()).toEqual(was.talk);
  expect(blank()).toBe("none");
  expect(typed("F5").defaultPrevented).toBe(true);
  expect(typed("r", { ctrlKey: true }).defaultPrevented).toBe(true);
  // a key of an IME composition is the composition's
  expect(press("b", { isComposing: true }).defaultPrevented).toBe(false);
  expect(blank()).toBe("none");
  // the window itself still drives the deck
  expect(press("ArrowLeft").defaultPrevented).toBe(true);
  await flush();
  expect(deck.state()).toMatchObject({ slide: 1, hold: 0 });
});
