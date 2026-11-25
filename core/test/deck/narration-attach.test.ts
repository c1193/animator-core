// Tests for core/src/deck/narration/runtime/index.ts, the module the build attaches, run against a stub window. They
// cover request behaviour (none until n or a; none ever on file://; a failed manifest fetch only produces a note and
// no console error), the volume being stored in that window's localStorage, and the rule that a clip plays only when
// its hash matches the built script. The last tests guard against browser globals in the runtime files: core's
// happy-dom preload defines `document`, `window` and `localStorage` for every test, so such a mistake would otherwise
// go unnoticed.
import { afterEach, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { attach, createPresenter, type Presenter } from "../../src/deck/narration/runtime/index.ts";
import { NEEDS_SERVER, NO_CLIPS } from "../../src/deck/narration/runtime/modes.ts";
import { VOLUME_KEY } from "../../src/deck/narration/runtime/player.ts";
import type { DeckHandle } from "../../src/deck/runtime/player.ts";
import type { DeckData, Mark, VideoRef } from "../../src/deck/runtime/types.ts";
import { fakeDeck, manifestOf } from "./narration/fakes.ts";

const RUNTIME = resolve(import.meta.dir, "../../src/deck/narration/runtime");

/** A deck's data as the build makes it: welcome (1 hold), rota (3 holds), booking (a video slide, 2 holds). */
const video: VideoRef = { url: "media/booking.mp4", w: 1920, h: 1080, duration: 6, fps: 30, source: { w: 1920, h: 1080 } };
const marks: Mark[] = [
  { t: 0.5 / 30, hold: true },
  { t: 30.5 / 30, spot: { x: 400, y: 440, w: 560, h: 260 }, caption: "Pick a free slot" },
  { t: 105.5 / 30, spot: { x: 960, y: 440, w: 560, h: 260 }, caption: "The board shows it at once" },
  { t: 179.5 / 30, hold: true },
];
function deckData(sent: Record<string, string> = {}): DeckData {
  return {
    title: "Garden water", size: { w: 1920, h: 1080 }, aspect: "16:9", lang: "en", notesLangs: ["th"], segments: {},
    narration: { lang: "th", sent },
    slides: [
      { id: "welcome", layout: "statement", transition: "swap", chrome: true, appendix: false, params: {} },
      { id: "rota", layout: "bullets", transition: "swap", chrome: true, appendix: false, params: {} },
      { id: "booking", layout: "video", transition: "swap", chrome: true, appendix: false, params: { video, marks } },
    ],
  };
}
const HOLDS = [{ id: "welcome", holds: 1 }, { id: "rota", holds: 3 }, { id: "booking", holds: 2 }];

/** A deck window with what the runtime uses of one: its address, clock, timers, fetch, Audio and maybe a localStorage. */
function fakeWindow(href: string, fetch: (url: string) => Promise<Response>, storage?: Record<string, string>) {
  const asked: string[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const win = {
    location: new URL(href),
    performance,
    setTimeout: (fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      timers.add(id);
      return id;
    },
    clearTimeout, setInterval, clearInterval,
    fetch: (url: string) => {
      asked.push(url);
      return fetch(url);
    },
    Audio: class {},
    ...(storage ? {
      localStorage: {
        getItem: (k: string) => (Object.hasOwn(storage, k) ? storage[k]! : null),
        setItem: (k: string, v: string) => { storage[k] = v; },
      },
    } : {}),
  } as unknown as Window;
  return { win, asked, clear: () => timers.forEach((t) => clearTimeout(t)) };
}

/** fakeDeck plus a presenterPanel() that only counts registrations (nothing is drawn). */
function attachDeck() {
  const d = fakeDeck(HOLDS);
  const count = { panels: 0 };
  const deck = Object.assign(d, {
    presenterPanel: () => {
      count.panels++;
      return () => { count.panels--; };
    },
  });
  return { d: deck, count };
}

const settle = () => new Promise((r) => setTimeout(r, 5));
let dispose: (() => void)[] = [];
afterEach(() => {
  for (const f of dispose.splice(0)) f();
});

test("createPresenter sends nothing on its own; pressing n requests voice/manifest.json relative to the page, one time", async () => {
  const d = fakeDeck(HOLDS);
  const { win, asked } = fakeWindow("http://127.0.0.1:4173/index.html#rota/2", () => Promise.resolve(new Response("{}", { status: 404 })));
  const p = createPresenter(d, deckData(), win);
  dispose.push(() => p.modes.dispose());
  await settle();
  expect(asked).toEqual([]);
  expect(d.press("n")).toBe(true);
  await settle();
  expect(asked).toEqual(["http://127.0.0.1:4173/voice/manifest.json"]);
  expect(p.modes.mode()).toBe("MANUAL");
  // served, but no clips there (a deck never narrated): the note names the command that makes them
  expect(p.modes.status().note).toBe(NO_CLIPS);
});

test("on a file:// page: no fetch at all, n and a just show the note, x / Escape / r are not claimed, the console stays quiet", async () => {
  const err = spyOn(console, "error");
  try {
    const d = fakeDeck(HOLDS);
    const { win, asked } = fakeWindow("file:///talks/garden/out/deck/index.html", () => Promise.reject(new TypeError("Failed to fetch")));
    const p = createPresenter(d, deckData(), win);
    dispose.push(() => p.modes.dispose());
    for (const k of ["n", "a"]) {
      expect(d.press(k)).toBe(true);
      await settle();
      expect(p.modes.mode()).toBe("MANUAL");
      expect(p.modes.status().note).toBe(NEEDS_SERVER);
    }
    for (const k of ["x", "Escape", "r"]) expect(d.press(k)).toBe(false);
    expect(asked).toEqual([]);
    expect(err).not.toHaveBeenCalled();
  } finally {
    err.mockRestore();
  }
});

test("when fetching voice/ fails (nothing serves it), a changes no mode, shows the served page's note, and nothing is logged", async () => {
  const err = spyOn(console, "error");
  try {
    const d = fakeDeck(HOLDS);
    const { win } = fakeWindow("http://127.0.0.1:9/index.html", () => Promise.reject(new TypeError("Failed to fetch")));
    const p = createPresenter(d, deckData(), win);
    dispose.push(() => p.modes.dispose());
    d.press("a");
    await settle();
    expect(p.modes.mode()).toBe("MANUAL");
    expect(p.modes.status().note).toBe(NO_CLIPS);
    expect(d.calls).toEqual([]);
    expect(err).not.toHaveBeenCalled();
  } finally {
    err.mockRestore();
  }
});

test("only clips voiced from the script as built play: an entry whose hash differs, or that has none, is stale", async () => {
  const made = manifestOf({ "welcome/1": { len: 1 }, "rota/1": { len: 1 }, "rota/2": { len: 1 } });
  const { sent: _gone, ...noHash } = made.manifest["rota/2"]!;
  const manifest = { ...made.manifest, "rota/1": { ...made.manifest["rota/1"]!, sent: "an older text" }, "rota/2": noHash };
  const d = fakeDeck(HOLDS);
  const { win, asked } = fakeWindow("http://127.0.0.1:4173/", () => Promise.resolve(Response.json(manifest)));
  const p = createPresenter(d, deckData(made.sent), win);
  dispose.push(() => p.modes.dispose());
  d.press("n");
  await settle();
  expect(asked).toHaveLength(1);
  expect(p.modes.mode()).toBe("NARRATE");
  expect(p.narration.keys()).toEqual(["welcome/1"]);
  expect(p.narration.stale()).toEqual(["rota/1", "rota/2"]);
});

test("cues() gives a video slide's caption timings; lostCues() lists cue blocks that match no caption", async () => {
  const made = manifestOf({ "booking/2/0": { len: 1 }, "booking/2/1": { len: 1, cue: "Pick a free slot" }, "booking/2/2": { len: 1, cue: "Not a caption here" } });
  const d = fakeDeck(HOLDS);
  const { win } = fakeWindow("http://127.0.0.1:4173/", () => Promise.resolve(Response.json(made.manifest)));
  const p = createPresenter(d, deckData(made.sent), win);
  dispose.push(() => p.modes.dispose());
  expect(Object.keys(p.cues("booking"))).toEqual(["Pick a free slot", "The board shows it at once"]);
  const pick = p.cues("booking")["Pick a free slot"]!;
  expect(pick.arrive).toBeGreaterThan(1);
  expect(pick.late).toBeGreaterThan(pick.arrive);
  expect(p.cues("welcome")).toEqual({});
  expect(p.lostCues()).toEqual([]); // nothing loaded yet
  d.press("n");
  await settle();
  expect(p.lostCues()).toEqual(["booking/2/2: Not a caption here"]);
});

test("attach: the volume kept in the window's own storage, __presenter on the window, the panel registered; its removal takes all of it", async () => {
  const storage: Record<string, string> = { [VOLUME_KEY]: "0.3" };
  const { d, count } = attachDeck();
  const { win, asked, clear } = fakeWindow("http://127.0.0.1:4173/#welcome/1", () => Promise.resolve(new Response("{}", { status: 404 })), storage);
  dispose.push(clear);
  const off = attach(d as unknown as DeckHandle, deckData(), win);
  const w = win as unknown as { __presenter?: Presenter };
  const p = w.__presenter!;
  expect(Object.keys(p).sort()).toEqual(["cues", "lostCues", "master", "modes", "narration", "trace"]);
  expect(p.master.value()).toBe(0.3);
  p.master.set(0.8);
  expect(storage[VOLUME_KEY]).toBe("0.8");
  expect(count.panels).toBe(1);
  expect([d.listeners, d.claims]).toEqual([1, 1]);
  await settle();
  expect(asked).toEqual([]);
  // the modes log what they do
  d.press("n");
  await settle();
  expect(p.trace.some((e) => e.what === "note")).toBe(true);
  off();
  expect(w.__presenter).toBeUndefined();
  expect([count.panels, d.listeners, d.claims]).toEqual([0, 0, 0]);
});

test("a window with no storage, or one that refuses it, still attaches, with the volume at its default", () => {
  for (const refuse of [false, true]) {
    const { d } = attachDeck();
    const { win } = fakeWindow("file:///talks/garden/index.html", () => Promise.reject(new TypeError("Failed to fetch")));
    if (refuse) Object.defineProperty(win, "localStorage", { get: () => { throw new Error("access denied"); } });
    const off = attach(d as unknown as DeckHandle, deckData(), win);
    expect((win as unknown as { __presenter: Presenter }).__presenter.master.value()).toBe(0.5);
    off();
  }
});

// ---- no browser globals in the runtime ----------------------------------------------------------------------------

/** Browser globals the runtime must reach only through a window or document it was given. */
const GLOBALS = [
  "window", "document", "localStorage", "sessionStorage", "location", "navigator", "history", "fetch", "performance",
  "setTimeout", "setInterval", "clearTimeout", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame",
  "globalThis", "self", "Audio", "AudioContext", "getComputedStyle", "matchMedia",
  "HTMLElement", "Element", "Node", "Event", "KeyboardEvent", "MouseEvent",
];
/**
 * The globals that `source` reads. Bun's transpiler replaces a defined name only where it refers to the global: not a
 * property (`win.document`), an object key, a local of that name, a string or a type, so what is left marked is a
 * real read of the global.
 */
function globalsRead(source: string): string[] {
  const define = Object.fromEntries(GLOBALS.map((g) => [g, JSON.stringify(`@@global ${g}@@`)]));
  const out = new Bun.Transpiler({ loader: "ts", define }).transformSync(source);
  return [...out.matchAll(/@@global (\w+)@@/g)].map((m) => m[1]!);
}

test("the guard finds a global read and nothing else: not a property, a key, a local, a string or a type", () => {
  const sample = `
    interface T { setTimeout(fn: () => void, ms: number): number; store: Pick<Window, "localStorage"> }
    export function ok(win: Window, doc: Document): unknown {
      const timers = { setTimeout: (fn: () => void, ms: number) => win.setTimeout(fn, ms), window: 1 };
      const document = doc;
      document.createElement("div");
      return [timers, "window and document", \`\${win.document.title}\`, win.localStorage, { window: win }];
    }
    export function slips(w = window) { localStorage.getItem("k"); return [w, document.body, new KeyboardEvent("keydown"), { performance }]; }
  `;
  expect(globalsRead(sample).sort()).toEqual(["KeyboardEvent", "document", "localStorage", "performance", "window"]);
});

test("no file of the narration runtime reads a browser global: it uses the window and document it is given", () => {
  const files = readdirSync(RUNTIME).filter((f) => f.endsWith(".ts")).sort();
  expect(files).toEqual(["index.ts", "modes.ts", "panel.ts", "player.ts"]);
  const reads = files.flatMap((f) => globalsRead(readFileSync(join(RUNTIME, f), "utf8")).map((g) => `${f}: ${g}`));
  expect(reads).toEqual([]);
});
