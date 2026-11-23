// Live deck player: mounts slides on the stage, runs the navigation reducer's actions through each slide's
// driver, and owns the slide-change fades. Browser code: it may use timers, listeners and the gsap ticker
// (slide modules may not). What a key does is decided in nav.ts; this file only carries it out. Keys come from the
// deck window and from the presenter window (P), into one handler, stamped with one clock.
import { gsap, type Box, type Timeline } from "../../kit/util.ts";
import { createCamera } from "../../runtime/camera.ts";
import { FONT_FACES } from "../../runtime/compose.ts";
import { SAFE_AREA } from "../../runtime/safe-area.ts";
import { artSplit, mountArt } from "./art.ts";
import { deckAudit, type DeckIssue } from "./audit.ts";
import { renderChrome } from "./chrome.ts";
import { gsapDriver } from "./driver.ts";
import { restBox } from "./layouts/shared.ts";
import { FRAME, MOTION, REST } from "./motion.ts";
import { clampPos, DIGITS_MS, initialState, reduce, type NavDeck, type NavEvent, type NavState, type Pos } from "./nav.ts";
import { createOverview } from "./overview.ts";
import { openPresenter, type PresenterView } from "./presenter.ts";
import { createStage, type Stage } from "./stage.ts";
import { createDeckText } from "./text.ts";
import type { DeckData, Driver, SlideCtx, SlideModule, SlideResult } from "./types.ts";

/** What the presenter window shows besides the position. Times are on the deck clock (DeckHandle.now, ms). */
export interface DeckTalk {
  /** the first next press (→, Space, PgDn, Enter) that the deck took; null before it */
  started: number | null;
  /** when the slide on screen became the current one; null while it is still the slide the deck opened on */
  slideSince: number | null;
  /** the slide number being typed (digits not yet expired), or "" */
  typed: string;
  blank: boolean;
  overview: boolean;
}
export interface DeckHandle {
  /** Resolves when the first frame is on screen (opened with no hash: the first slide at time 0, its build starting). */
  ready: Promise<void>;
  slides: { id: string; holds: number; appendix: boolean }[];
  state(): { slide: number; hold: number; playing: boolean; id: string };
  /** Resolves when that frame is on screen. */
  goto(slide: number | string, hold?: number): Promise<void>;
  /** Resolves when the step has settled. */
  next(): Promise<void>;
  prev(): Promise<void>;
  dispatch(e: NavEvent): void;
  /** The deck audit of the frame on screen (the current slide at its hold; DeckIssue.hold is 1-based). */
  audit(): DeckIssue[];
  /** The deck clock (DeckOptions.now): key presses are stamped with it. */
  now(): number;
  talk(): DeckTalk;
}
export interface DeckOptions {
  /** ms clock for key presses (default performance.now) */
  now?: () => number;
  /**
   * read the position from location.hash at start and write it after every settle (default true). With no hash to
   * read, the first slide plays its build from time 0 instead of settling at its first hold.
   */
  hash?: boolean;
  /** listen to keys on window (default true) */
  keys?: boolean;
  /**
   * The list O opens (default: the built-in one, overview.ts, on the stage); false for none. While it is open its
   * key() sees each key first (the player's key name) and returns true for the keys it used.
   */
  overview?: ((h: DeckHandle) => { toggle(on: boolean): void; key?(key: string): boolean }) | false;
}

/** Hold times closer than this are one hold. */
const EPS = 1e-6;
/** The cursor hides after this long without movement. */
const IDLE_MS = 2000;

/** "#<id>/<hold+1>": the hold is 1-based in the URL. */
export function formatHash(id: string, hold: number): string {
  return `#${id}/${hold + 1}`;
}

/** Position from a URL hash. An unknown or missing slide is the first one; the hold is 1-based and clamped. */
export function parseHash(hash: string, slides: { id: string; holds: number }[]): Pos {
  const raw = hash.replace(/^#/, "");
  const cut = raw.indexOf("/");
  const id = cut < 0 ? raw : raw.slice(0, cut);
  const slide = id ? slides.findIndex((s) => s.id === id) : -1;
  if (slide < 0) return { slide: 0, hold: 0 };
  const n = Number.parseInt(cut < 0 ? "" : raw.slice(cut + 1), 10);
  const deck: NavDeck = { slides: slides.map((s) => ({ holds: s.holds, appendix: false })) };
  return clampPos(deck, { slide, hold: Number.isNaN(n) ? 0 : n - 1 });
}

type KeyType = Exclude<NavEvent["type"], "digit" | "goto" | "settled">;
const KEYS: Record<string, KeyType> = {
  " ": "next", PageDown: "next", Enter: "enter", PageUp: "prev", Home: "home", End: "end", Backspace: "back",
  o: "overview", b: "blank", ".": "blank", k: "pause",
};

/**
 * A key's name for the deck: e.key for named keys and Latin characters (lower case); with a non-Latin layout
 * active (Thai types "ิ" on B) the physical key from e.code. The digit row is always its digit: Thai Kedmanee
 * types "/" on 2, AZERTY "é".
 */
function keyName(e: Pick<KeyboardEvent, "key" | "code">): string {
  const row = /^Digit([0-9])$/.exec(e.code ?? "");
  if (row) return row[1]!;
  if (e.key.length !== 1) return e.key;
  if (/^[\x20-\x7e]$/.test(e.key)) return e.key.toLowerCase();
  const letter = /^Key([A-Z])$/.exec(e.code ?? "");
  return letter ? letter[1]!.toLowerCase() : e.code === "Period" ? "." : e.key;
}

/** The navigation event of a key (no modifiers but Shift), or null. Shared by the deck window and the presenter. */
export function keyToNav(e: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "repeat">, at: number): NavEvent | null {
  const key = keyName(e);
  const type: KeyType | undefined = key === "ArrowRight" ? (e.shiftKey ? "nextSlide" : "next")
    : key === "ArrowLeft" ? (e.shiftKey ? "prevSlide" : "prev")
    : KEYS[key];
  if (type) return { type, at, repeat: e.repeat };
  if (/^[0-9]$/.test(key) && !e.repeat) return { type: "digit", d: key, at };
  return null;
}

/** Sorted, deduplicated, clamped to [0, duration], ending at the timeline's end. A 0 s timeline has [0]. */
function normaliseHolds(tl: Timeline, holds: number[] | undefined): number[] {
  const d = tl.duration();
  const sorted = (holds ?? []).filter(Number.isFinite).map((h) => Math.min(d, Math.max(0, h))).sort((a, b) => a - b);
  const out: number[] = [];
  for (const h of sorted) if (out.length === 0 || h - out[out.length - 1]! > EPS) out.push(h);
  if (out.length === 0 || d - out[out.length - 1]! > EPS) out.push(d);
  return out;
}

/**
 * The deck face (core/tokens/deck.css): every weight the layouts and the kit's parts set it in. They must be loaded
 * before the first mount, because layouts measure themselves when they mount (fit steps, the table's step-down,
 * the tiers of a timeline's flags).
 */
export const DECK_FACES = ['400 16px "Kanit"', '500 16px "Kanit"', '600 16px "Kanit"', '700 16px "Kanit"'];

async function fontsLoaded(doc: Document): Promise<void> {
  const fonts = doc.fonts as FontFaceSet | undefined;
  if (!fonts) throw new Error("document.fonts unavailable: cannot guarantee the bundled fonts are loaded");
  await Promise.all([...FONT_FACES, ...DECK_FACES].map((f) => fonts.load(f)));
  await fonts.ready;
}

interface Mounted { index: number; root: HTMLElement; tl: Timeline; holds: number[]; result: SlideResult; driver: Driver }
type WakeLock = { request(type: "screen"): Promise<{ released: boolean }> };

export async function startDeck(host: HTMLElement, data: DeckData, modules: Record<string, SlideModule>, opts: DeckOptions = {}): Promise<DeckHandle> {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const now = opts.now ?? (() => win.performance.now());
  const text = createDeckText(data.segments);
  const mainCount = data.slides.filter((s) => !s.appendix).length;
  const safe = SAFE_AREA[data.aspect];
  const safeBox: Box = { x: safe.left, y: safe.top, w: data.size.w - safe.left - safe.right, h: data.size.h - safe.top - safe.bottom };

  const slides: DeckHandle["slides"] = [];
  let navDeck: NavDeck = { slides };
  let nav: NavState = initialState();
  let started = false;
  let stage: Stage;
  let overview: { toggle(on: boolean): void; key?(key: string): boolean } | undefined;
  let presenter: PresenterView | null = null;
  /** The talk's clock: the first next press, and when the current slide became current (DeckTalk). */
  let startedAt: number | null = null;
  let slideSince: number | null = null;
  const mounted = new Map<number, Mounted>();
  let cur = -1;
  /** Bumped by every play/jump/finish: an await that comes back to a different epoch has been superseded. */
  let epoch = 0;
  /** The driver whose playTo is in flight. */
  let inFlight: Driver | null = null;
  /** The slide-change fade in flight; end() shows the incoming slide and resolves its promise. */
  let swap: { tl: Timeline; end(): void } | null = null;

  const report = (e: unknown) => console.error("deck:", e);

  /** Runs `fn`, prefixing any error with the slide's id. */
  function named<T>(i: number, fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      throw new Error(`slide "${data.slides[i]!.id}": ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  }

  /** Mounts slide `i`'s module into `world` and normalises what it returns. */
  function mountModule(i: number, world: HTMLElement): { tl: Timeline; holds: number[]; result: SlideResult } {
    const slide = data.slides[i]!;
    return named(i, () => {
      const key = slide.layout === "scene" ? `scene:${slide.id}` : slide.layout;
      const mod = modules[key];
      if (!mod) throw new Error(`no module "${key}"`);
      const ctx: SlideCtx = {
        size: { ...data.size }, aspect: data.aspect, safe: { ...safe },
        content: !slide.chrome ? { ...safeBox } : slide.footnote ? { ...FRAME.contentNoted } : { ...FRAME.content },
        text, camera: createCamera(world, data.size), gsap, params: slide.params,
        slide: { id: slide.id, title: slide.title, tag: slide.tag }, brand: data.brand,
      };
      // an art column: the art is mounted first, in its part of the content box; the layout gets the rest and the
      // art's timeline, which it places in its first step
      let artDispose: (() => void) | undefined;
      if (slide.art) {
        const split = artSplit(ctx.content, slide.art);
        const art = mountArt(world, slide.art, split.art, { ...ctx, content: { ...split.art }, params: {} }, modules[`art:${slide.id}`]);
        ctx.content = split.text;
        ctx.art = { tl: art.tl, box: split.art };
        artDispose = art.dispose;
      }
      const out = mod.mount(world, ctx);
      // a layout that flows from the top and is shorter than its box comes to rest a little above the middle
      if ((REST.layouts as readonly string[]).includes(slide.layout)) {
        const box = world.querySelector<HTMLElement>(":scope > .deck-layout");
        if (box) restBox(box);
      }
      let result: SlideResult | undefined = out && typeof (out as Timeline).duration === "function" ? { tl: out as Timeline } : out as SlideResult;
      if (!result?.tl || typeof result.tl.duration !== "function") throw new Error("mount must return a paused timeline or { tl, holds }");
      if (artDispose) {
        const own = result;
        result = { ...own, dispose: () => { artDispose!(); own.dispose?.(); } };
      }
      return { tl: result.tl, holds: normaliseHolds(result.tl, result.holds), result };
    });
  }

  /** Slide `i`'s page frame (main slides are numbered: they come first). */
  const chromeFor = (i: number): HTMLElement => {
    const slide = data.slides[i]!;
    return named(i, () => renderChrome(slide, data.brand, text, slide.appendix ? null : { n: i + 1, of: mainCount }));
  };

  function mountLive(i: number): Mounted {
    const slide = data.slides[i]!;
    const { root, world } = stage.addSlide(slide.id);
    try {
      if (slide.chrome) root.insertBefore(chromeFor(i), world);
      const m = mountModule(i, world);
      const entry: Mounted = { index: i, root, ...m, driver: m.result.driver ?? gsapDriver(m.tl) };
      mounted.set(i, entry);
      return entry;
    } catch (e) {
      stage.removeSlide(slide.id);
      throw e;
    }
  }

  function unmount(i: number): void {
    const m = mounted.get(i);
    if (!m) return;
    mounted.delete(i);
    m.result.dispose?.();
    m.tl.kill();
    stage.removeSlide(data.slides[i]!.id);
  }

  /** Makes slide `i` current (mounting it on demand): leave() on the old one, then enter() on the new one. */
  function setCurrent(i: number): Mounted {
    const m = mounted.get(i) ?? mountLive(i);
    if (i !== cur) {
      mounted.get(cur)?.result.leave?.();
      cur = i;
      m.result.enter?.();
    }
    return m;
  }

  function showOnly(i: number): void {
    for (const m of mounted.values()) {
      const on = m.index === i;
      m.root.style.visibility = on ? "visible" : "hidden";
      m.root.style.opacity = on ? "1" : "0";
    }
  }

  const holdTime = (m: Mounted, hold: number) => m.holds[Math.min(Math.max(0, hold), m.holds.length - 1)]!;

  /** Cancels the playTo in flight and completes the swap fade at once. */
  function stopFlight(): void {
    const d = inFlight;
    inFlight = null;
    d?.cancel();
    const s = swap;
    swap = null;
    if (s) {
      s.tl.kill();
      s.end();
    }
  }

  /**
   * swap, in sequence so that two slides' text is never on screen at once: `out` fades 1 → 0 over MOTION.swapOut
   * while `inn` stays hidden; then `out` is hidden and `inn` (the current slide) shown at once, page frame and all:
   * no fade-in, its own build is its entrance. The promise resolves then (the caller starts its timeline).
   */
  function startSwap(out: Mounted, inn: Mounted): Promise<void> {
    let go!: () => void;
    const shown = new Promise<void>((r) => { go = r; });
    out.root.style.visibility = "visible";
    out.root.style.opacity = "1";
    inn.root.style.visibility = "hidden";
    inn.root.style.opacity = "0";
    const end = () => {
      showOnly(cur);
      go();
    };
    const tl = gsap.timeline({
      onComplete: () => {
        if (swap?.tl !== tl) return;
        swap = null;
        end();
      },
    });
    tl.to(out.root, { opacity: 0, duration: MOTION.swapOut, ease: "none" }, 0);
    swap = { tl, end };
    return shown;
  }

  /** After a step settles: keep the previous and next slides mounted (and only them), then record the position. */
  function settledAt(to: Pos): void {
    for (const i of [...mounted.keys()]) if (Math.abs(i - to.slide) > 1) unmount(i);
    for (const i of [to.slide - 1, to.slide + 1]) if (i >= 0 && i < data.slides.length && !mounted.has(i)) mountLive(i);
    if (opts.hash !== false) win.history.replaceState(win.history.state, "", formatHash(data.slides[to.slide]!.id, to.hold));
    notify();
  }

  /** The presenter window follows the deck: after every key and every settle. */
  function notify(): void {
    if (!presenter) return;
    if (presenter.closed()) {
      presenter = null;
      return;
    }
    try {
      presenter.update();
    } catch (e) {
      report(e);
    }
  }

  /** P in the deck window: opens the presenter window, or brings it to the front when it is open. */
  function showPresenter(): void {
    if (presenter && !presenter.closed()) {
      presenter.focus();
      return;
    }
    presenter = openPresenter(data, handle, (e) => onKey(e, true));
    if (!presenter) console.warn("deck: the presenter window was blocked: allow pop-ups for this page, then press P again");
  }

  /** No animation: the frame of `to` at once (also how a step in flight is finished). */
  function jumpTo(to: Pos): Promise<void> {
    const my = ++epoch;
    stopFlight();
    const m = setCurrent(to.slide);
    const shown = m.driver.settle(holdTime(m, to.hold));
    showOnly(to.slide);
    return shown.then(() => {
      if (my === epoch) settledAt(to);
    });
  }

  /** Animates to `to`: within the slide, or into the next slide from its time 0 (after the swap fade). */
  async function play(to: Pos): Promise<void> {
    const my = ++epoch;
    stopFlight();
    if (to.slide !== cur) {
      const out = mounted.get(cur);
      const m = setCurrent(to.slide);
      await m.driver.settle(0);
      if (my !== epoch) return;
      if (data.slides[to.slide]!.transition === "swap" && out) {
        await startSwap(out, m);
        if (my !== epoch) return;
      } else {
        showOnly(to.slide);
      }
    }
    const m = mounted.get(cur)!;
    inFlight = m.driver;
    await m.driver.playTo(holdTime(m, to.hold));
    if (my !== epoch) return;
    inFlight = null;
    nav = reduce(nav, { type: "settled" }, navDeck).state;
    settledAt(to);
  }

  /** Reduces one event and carries out its action. Resolves when the resulting frame has settled. */
  function run(e: NavEvent): Promise<void> {
    try {
      // without an overview the reducer would open one and then swallow every key
      if (e.type === "overview" && !overview) return Promise.resolve();
      const before = nav;
      const { state, action } = reduce(nav, e, navDeck);
      nav = state;
      // the talk starts at the first next press the deck took (one that the blank screen or the overview swallowed is not one)
      if (startedAt === null && state.lastNextAt !== before.lastNextAt) startedAt = state.lastNextAt;
      if (state.pos.slide !== before.pos.slide && "at" in e) slideSince = e.at;
      if (state.blank !== before.blank) stage.setBlank(state.blank);
      if (state.overview !== before.overview) overview?.toggle(state.overview);
      const done = action.type === "play" ? play(action.to)
        : action.type === "finish" || action.type === "jump" ? jumpTo(action.to)
        : Promise.resolve();
      if (action.type === "pause") inFlight?.togglePause?.();
      notify();
      return done;
    } catch (err) {
      return Promise.reject(err);
    }
  }

  /** The window was hidden: the step in flight lands on its target. */
  function finishInFlight(): void {
    if (!started || !nav.playing) return;
    const to = nav.pos;
    nav = reduce(nav, { type: "settled" }, navDeck).state;
    try {
      jumpTo(to).catch(report);
    } catch (e) {
      report(e);
    }
  }

  let lock: { released: boolean } | null = null;
  let asking = false;
  /** Screen Wake Lock, asked for on a key press (it needs a user gesture) whenever none is held. */
  function wake(): void {
    const wl = (win.navigator as Navigator & { wakeLock?: WakeLock }).wakeLock;
    if (!wl || asking || (lock && !lock.released)) return;
    asking = true;
    try {
      wl.request("screen").then((l) => { lock = l; }, () => {}).finally(() => { asking = false; });
    } catch {
      asking = false;
    }
  }

  function toggleFullscreen(): void {
    const p = doc.fullscreenElement ? doc.exitFullscreen?.() : doc.documentElement.requestFullscreen?.();
    p?.catch(() => {});
  }

  /**
   * One handler for the keys of both windows: the deck window's (`fromPresenter` false) and the presenter's, which
   * forwards its raw events here. Every press is stamped with this window's clock, never with the event's timeStamp.
   */
  function onKey(e: KeyboardEvent, fromPresenter = false): void {
    if (!host.isConnected) return;
    wake();
    const key = keyName(e);
    // a reload of the presenter popup would leave it blank, a reload of the deck window ends the talk
    if (key === "F5" || ((e.ctrlKey || e.metaKey) && key === "r")) {
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (key === "f") {
      e.preventDefault();
      // fullscreen needs a gesture in the deck window itself
      if (!e.repeat && !fromPresenter) toggleFullscreen();
      return;
    }
    if (key === "p") {
      e.preventDefault();
      if (!e.repeat && !fromPresenter) showPresenter();
      return;
    }
    if (nav.overview && !nav.blank && !e.repeat && overview?.key?.(key)) {
      e.preventDefault();
      return;
    }
    const ev = keyToNav(e, now());
    if (!ev || (ev.type === "overview" && !overview)) return;
    e.preventDefault();
    handle.dispatch(ev);
  }

  function listen(): void {
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "hidden") finishInFlight();
    });
    // the deck window reloads or closes: the presenter popup stays, says so and drops this page's listeners
    win.addEventListener("pagehide", () => {
      presenter?.detach("The deck window was reloaded or closed. Press P in the deck window to reconnect.");
      presenter = null;
    });
    // back/forward mouse buttons would leave the page
    win.addEventListener("mouseup", (e) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    });
    // the cursor hides until the mouse moves, and again IDLE_MS after it stops (styles.css: html[data-idle])
    const html = doc.documentElement;
    html.dataset.idle = "";
    let idle: ReturnType<typeof setTimeout> | undefined;
    win.addEventListener("mousemove", () => {
      delete html.dataset.idle;
      clearTimeout(idle);
      idle = setTimeout(() => { html.dataset.idle = ""; }, IDLE_MS);
    });
    // a click only navigates with ?click=1: clicking back into the window must not move the deck
    if (new URLSearchParams(win.location.search).get("click") === "1") {
      win.addEventListener("click", (e) => {
        if (host.isConnected) handle.dispatch({ type: e.clientX >= win.innerWidth / 2 ? "next" : "prev", at: now() });
      });
    }
    if (opts.keys !== false) win.addEventListener("keydown", onKey);
  }

  async function boot(): Promise<void> {
    gsap.ticker.lagSmoothing(0);
    doc.documentElement.dataset.aspect = data.aspect;
    await fontsLoaded(doc);
    if (data.slides.length === 0) throw new Error("the deck has no slides");
    // probe: every slide mounted once, off-stage in a detached root, to count its holds; then thrown away.
    // Its page frame is rendered too, so a bad title or tag fails here rather than mid-talk.
    for (let i = 0; i < data.slides.length; i++) {
      const s = data.slides[i]!;
      const root = doc.createElement("div");
      const world = root.appendChild(doc.createElement("div"));
      if (s.chrome) chromeFor(i);
      const m = mountModule(i, world);
      slides.push({ id: s.id, holds: m.holds.length, appendix: s.appendix });
      m.result.dispose?.();
      m.tl.kill();
    }
    navDeck = { slides };
    stage = createStage(host, data.size);
    overview = opts.overview === false ? undefined : opts.overview ? opts.overview(handle) : createOverview(stage.el, data, handle);
    const pos = opts.hash !== false ? parseHash(win.location.hash, slides) : { slide: 0, hold: 0 };
    // opened with no hash: the first slide plays its build to its first hold; a hash (a link, a reload) settles at once
    const opening = opts.hash !== false && win.location.hash.replace(/^#/, "") === "";
    if (!opening) {
      nav = initialState(pos);
      await jumpTo(pos);
      started = true;
      listen();
      return;
    }
    nav = { ...initialState(pos), playing: { from: pos } };
    const m = setCurrent(pos.slide);
    await m.driver.settle(0);
    showOnly(pos.slide);
    started = true;
    listen();
    // the build starts on the next GSAP tick: a timeline started now would count the mount's busy time as played
    // (lagSmoothing(0)) and skip that much of it. A key pressed first supersedes it (a new epoch).
    const my = epoch;
    gsap.ticker.add(() => {
      if (my === epoch) play(pos).catch(report);
    }, true);
  }

  const handle: DeckHandle = {
    ready: Promise.resolve(),
    slides,
    state: () => ({ slide: nav.pos.slide, hold: nav.pos.hold, playing: nav.playing !== null, id: data.slides[nav.pos.slide]?.id ?? "" }),
    async goto(slide, hold = 0) {
      await handle.ready;
      const i = typeof slide === "string" ? data.slides.findIndex((s) => s.id === slide) : slide;
      if (i < 0 && typeof slide === "string") throw new Error(`goto: no slide "${slide}"`);
      return run({ type: "goto", pos: { slide: i, hold }, at: now() });
    },
    async next() {
      await handle.ready;
      return run({ type: "next", at: now() });
    },
    async prev() {
      await handle.ready;
      return run({ type: "prev", at: now() });
    },
    dispatch(e) {
      if (started) run(e).catch(report);
    },
    audit() {
      if (!started) throw new Error("audit: the deck has not started");
      return deckAudit(stage.el, data.slides[nav.pos.slide]!.id, nav.pos.hold + 1);
    },
    now: () => now(),
    talk() {
      const typed = nav.digits !== "" && now() - nav.digitsAt <= DIGITS_MS ? nav.digits : "";
      return { started: startedAt, slideSince, typed, blank: nav.blank, overview: nav.overview };
    },
  };
  handle.ready = boot();
  // handled here so a failed start is not also an unhandled rejection; awaiting ready still rejects
  handle.ready.catch(() => {});
  (win as unknown as { __deck?: DeckHandle }).__deck = handle;
  await handle.ready;
  return handle;
}
