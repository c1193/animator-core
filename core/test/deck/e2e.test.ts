// The live deck in a real browser and in real time, over http and from file:// (the way it is presented): the basic
// fixture built once, one browser for the file, a fresh page per test (the rapid-press window must not leak).
// Times are measured inside the page, on the deck window's performance.now().
import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Browser, Page, Target } from "puppeteer-core";
import { buildDeck, type DeckBuild } from "../../src/deck/build.ts";
import type { RuntimeProbe } from "../fixtures/deck/runtime/runtime.ts";
import { launchBrowser, openDeck, type DeckMode, type OpenDeck } from "./e2e.ts";

const BASIC = resolve(import.meta.dir, "../fixtures/deck/basic/deck.yaml");
/** A first slide of one 2 s step that writes its timeline time into its root (data-t). */
const OPENING = resolve(import.meta.dir, "../fixtures/deck/opening/deck.yaml");
/** Three one-hold slides and a module of the deck's own (meta.runtime) that puts a text field in a presenter panel. */
const RUNTIME = resolve(import.meta.dir, "../fixtures/deck/runtime/deck.yaml");
/** Per test: a page load, real-time steps and, for the idle cursor, 2 s of waiting. */
const T = 20_000;

/** In-page recorder: every keydown (capture phase, before the player) and the first frame the deck had settled after it. */
interface Rec {
  keys: { at: number; repeat: boolean }[];
  settledAt: number;
  /** Computed opacity of each watched selector, every frame from the first key until settled. */
  frames: string[][];
}
interface DeckState { slide: number; hold: number; playing: boolean; id: string; paused: boolean }
type W = Window & RuntimeProbe & {
  __deck: { state(): DeckState; goto(slide: number | string, hold?: number): Promise<void>; talk(): { blank: boolean; typed: string; overview: boolean } };
  __rec: Rec;
  __stale?: KeyboardEvent;
};

let work: string;
let build: DeckBuild;
let opening: DeckBuild;
let runtime: DeckBuild;
let browser: Browser;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-e2e-"));
  build = await buildDeck(BASIC, join(work, "basic"));
  opening = await buildDeck(OPENING, join(work, "opening"));
  runtime = await buildDeck(RUNTIME, join(work, "runtime"));
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  rmSync(work, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const state = (page: Page) => page.evaluate(() => (window as unknown as W).__deck.state());
const notPlaying = (page: Page) => page.waitForFunction(() => !(window as unknown as W).__deck.state().playing, { timeout: 5000, polling: 20 });
/** The opening fixture's slide clock: the time its first slide's timeline is at, from its root's data-t. */
const clock = (page: Page) => page.evaluate(() => Number((document.querySelector('.seq[data-seq="clock"] .world') as HTMLElement).dataset.t));

/** Starts the recorder (awaited: it must be in place before the key is sent). */
function record(page: Page, watch: string[] = []): Promise<void> {
  return page.evaluate((watch: string[]) => {
    const w = window as unknown as W;
    const rec: Rec = { keys: [], settledAt: 0, frames: [] };
    w.__rec = rec;
    window.addEventListener("keydown", (e) => { rec.keys.push({ at: performance.now(), repeat: e.repeat }); }, true);
    const tick = () => {
      if (rec.keys.length) {
        rec.frames.push(watch.map((s) => getComputedStyle(document.querySelector(s)!).opacity));
        if (!w.__deck.state().playing) {
          rec.settledAt = performance.now();
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, watch);
}

/** ms from the first recorded key to the first frame the deck had settled. */
async function settled(page: Page): Promise<number> {
  await page.waitForFunction(() => (window as unknown as W).__rec.settledAt > 0, { timeout: 5000, polling: 20 });
  return page.evaluate(() => {
    const r = (window as unknown as W).__rec;
    return r.settledAt - r.keys[0]!.at;
  });
}

/** Computed opacity and visibility of each match of `sel`. */
const styles = (page: Page, sel: string) => page.evaluate((sel: string) =>
  [...document.querySelectorAll(sel)].map((e) => { const s = getComputedStyle(e); return `${s.opacity} ${s.visibility}`; }), sel);

const ITEMS = '.seq[data-seq="points"] .l-item';
const ROWS = '.seq[data-seq="compare"] .l-tr';

/** The popups `page` opened that are still open. */
const popups = (page: Page): Target[] => browser.targets().filter((t) => t.type() === "page" && t.opener() === page.target());
/** Polls until `fn` is true (Chrome is shared with other jobs: no fixed sleeps for what can be waited on). */
async function until(fn: () => Promise<boolean> | boolean, what: string, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
interface Presenter { page: Page; target: Target; errors: string[] }
/** The page of popup target `t`, with its own error log (the deck page's errors are logged by openDeck). */
async function presenterOf(t: Target): Promise<Presenter> {
  const page = (await t.page())!;
  const errors: string[] = [];
  page.on("pageerror", (e: unknown) => errors.push(`page error: ${e instanceof Error ? e.message : String(e)}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console error: ${m.text()}`);
  });
  return { page, target: t, errors };
}
/** Presses P in the deck page and returns the presenter popup that comes up live (an earlier one re-used or a new one). */
async function pressP(page: Page): Promise<Presenter> {
  await page.bringToFront();
  await page.keyboard.press("p");
  let found: Target | undefined;
  await until(async () => {
    for (const t of popups(page)) {
      const p = await t.page();
      const live = await p?.evaluate(() => {
        const gone = document.querySelector<HTMLElement>("#deck-presenter .p-gone");
        return !!gone && gone.hidden;
      }).catch(() => false);
      if (live) {
        found = t;
        return true;
      }
    }
    return false;
  }, "a live presenter popup");
  return presenterOf(found!);
}
/** Text of the presenter's `sel`, white space collapsed. */
const ptext = (p: Presenter, sel: string) => p.page.evaluate((sel: string) =>
  (document.querySelector(`#deck-presenter ${sel}`)?.textContent ?? "").replace(/\s+/g, " ").trim(), sel);
async function closeAll(page: Page): Promise<void> {
  for (const t of popups(page)) await (await t.page())?.close().catch(() => undefined);
}

describe.each(["http", "file"] as DeckMode[])("%s", (mode) => {
  /** A fresh page on the deck (plus `suffix`); fails the test on any error the page reported, then closes it. */
  async function withDeck(suffix: string, fn: (d: OpenDeck) => Promise<void>, deck = build): Promise<void> {
    const d = await openDeck(deck, mode, { browser, suffix });
    try {
      await fn(d);
      expect(d.errors).toEqual([]);
    } finally {
      await d.close();
    }
  }

  test("opens on the first slide with the bundled fonts loaded", () => withDeck("", async ({ page }) => {
    const fonts = await page.evaluate(() => ({
      check: document.fonts.check('600 16px "Anuphan"'),
      loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")),
    }));
    expect(fonts.check).toBe(true);
    expect(fonts.loaded).toContain("Anuphan");
    expect(fonts.loaded).toContain("IBM Plex Sans Thai");
    await notPlaying(page);                                      // with no hash the title slide plays its build first
    expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: false, id: "title", paused: false });
    expect(await styles(page, '.seq[data-seq="title"]')).toEqual(["1 visible"]);
  }), T);

  test("opening with no hash plays the first slide's build", async () => {
    for (const suffix of ["", "#"]) {
      await withDeck(suffix, async ({ page }) => {
        // ready: the frame at time 0 is on screen and the first step is in flight
        expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: true, id: "clock", paused: false });
        expect(await clock(page)).toBeLessThan(1.5);
        if (suffix === "#") return;
        await notPlaying(page);
        expect(await clock(page)).toBe(2);                       // the first hold
        expect(await page.evaluate(() => location.hash)).toBe("#clock/1");
      }, opening);
    }
  }, T);

  test("opening with a hash settles at once", () => withDeck("#clock/1", async ({ page }) => {
    expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: false, id: "clock", paused: false });
    expect(await clock(page)).toBe(2);
  }, opening), T);

  test("ArrowRight plays in real time to the next hold and stops there", () => withDeck("#points/1", async ({ page }) => {
    expect(await styles(page, ITEMS)).toEqual(["1 visible", "0 hidden", "0 hidden"]);
    await record(page);
    await page.keyboard.press("ArrowRight");
    expect((await state(page)).playing).toBe(true);
    const ms = await settled(page);
    expect(ms).toBeGreaterThan(150);
    expect(ms).toBeLessThan(3000);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
    expect(await styles(page, ITEMS)).toEqual(["1 visible", "1 visible", "0 hidden"]);
    // the timeline stays on the hold: the third item does not start
    await sleep(400);
    expect(await styles(page, ITEMS)).toEqual(["1 visible", "1 visible", "0 hidden"]);
    expect(await page.evaluate(() => location.hash)).toBe("#points/2");
  }), T);

  test("a second press during play lands on the hold at once", () => withDeck("#points/1", async ({ page }) => {
    await record(page);
    await page.keyboard.press("ArrowRight");
    await sleep(60);
    await page.keyboard.press("ArrowRight");
    expect(await settled(page)).toBeLessThan(200);
    expect(await page.evaluate(() => (window as unknown as W).__rec.keys.length)).toBe(2);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
    expect(await styles(page, ITEMS)).toEqual(["1 visible", "1 visible", "0 hidden"]);
  }), T);

  test("ArrowLeft goes back instantly", () => withDeck("#points/2", async ({ page }) => {
    // a listener added after the player's sees the deck as the key left it, in the same task
    await page.evaluate((sel: string) => {
      addEventListener("keydown", () => {
        const w = window as unknown as W & { __after?: unknown };
        w.__after = { state: w.__deck.state(), items: [...document.querySelectorAll(sel)].map((e) => getComputedStyle(e).opacity) };
      });
    }, ITEMS);
    await page.keyboard.press("ArrowLeft");
    expect(await page.evaluate(() => (window as unknown as { __after: unknown }).__after)).toEqual({
      state: { slide: 1, hold: 0, playing: false, id: "points", paused: false }, items: ["1", "0", "0"],
    });
  }), T);

  test("the last hold leads to the next slide and the old slide is hidden", () => withDeck("#points/3", async ({ page }) => {
    const OLD = '.seq[data-seq="points"]';
    const NEW = '.seq[data-seq="compare"]';
    await record(page, [OLD, NEW]);
    // [old, new] computed opacity every 30 ms, from before the press until the deck has settled
    await page.evaluate((sels: string[]) => {
      const w = window as unknown as W & { __samples: number[][] };
      w.__samples = [];
      const id = setInterval(() => {
        w.__samples.push(sels.map((s) => Number(getComputedStyle(document.querySelector(s)!).opacity)));
        if (w.__rec.settledAt > 0) clearInterval(id);
      }, 30);
    }, [OLD, NEW]);
    await page.keyboard.press("ArrowRight");
    const ms = await settled(page);
    expect(ms).toBeGreaterThan(250); // at least the 0.25 s fade-out before the new slide starts
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "compare", paused: false });
    // the swap fade ran (the old slide was seen between opaque and gone) and completed
    const frames = await page.evaluate(() => (window as unknown as W).__rec.frames);
    expect(frames.some(([o]) => Number(o) > 0 && Number(o) < 1)).toBe(true);
    // the two slides' text is never on screen at once: the old one fades out, then the new one comes
    await sleep(60); // the sampler's last tick after the settle
    const samples = await page.evaluate(() => (window as unknown as { __samples: number[][] }).__samples);
    expect(samples.length).toBeGreaterThanOrEqual(10);
    expect(samples.filter(([o, n]) => o! > 0.05 && n! > 0.05)).toEqual([]);
    // the new slide's root does not fade in: hidden, then shown at once (its own build is the entrance)
    expect(samples.filter(([, n]) => n! !== 0 && n! !== 1)).toEqual([]);
    const firstNew = samples.findIndex(([, n]) => n! > 0.05);
    expect(firstNew).toBeGreaterThan(0);
    expect(samples.slice(0, firstNew).some(([o]) => o! > 0.05 && o! < 0.95)).toBe(true);
    expect(samples[samples.length - 1]).toEqual([0, 1]);
    expect(await styles(page, OLD)).toEqual(["0 hidden"]);
    expect(await styles(page, NEW)).toEqual(["1 visible"]);
    expect(await styles(page, ROWS)).toEqual(["1 visible", "0 hidden"]);
  }), T);

  test("reload restores the same slide and hold from the hash", () => withDeck("", async (d) => {
    await d.page.evaluate(() => (window as unknown as W).__deck.goto("compare", 1));
    expect(await d.page.evaluate(() => location.hash)).toBe("#compare/2");
    await d.page.reload({ waitUntil: "load" });
    await d.ready();
    expect(await state(d.page)).toEqual({ slide: 2, hold: 1, playing: false, id: "compare", paused: false });
    expect(await styles(d.page, ROWS)).toEqual(["1 visible", "1 visible"]);
  }), T);

  test("a hash outside the deck is clamped before the deck starts", () => withDeck("#points/99", async (d) => {
    expect(await state(d.page)).toEqual({ slide: 1, hold: 2, playing: false, id: "points", paused: false });
    expect(await d.page.evaluate(() => location.hash)).toBe("#points/3");
    for (const [hash, want] of [["#compare/0", "compare 0"], ["#compare/-4", "compare 0"], ["#nowhere/2", "title 0"]] as const) {
      await d.page.evaluate((h: string) => { location.hash = h; }, hash);
      await d.page.reload({ waitUntil: "load" });
      await d.ready();
      const s = await state(d.page);
      expect(`${s.id} ${s.hold}`).toBe(want);
    }
  }), T);

  test("a held key (keydown with repeat) does not run through the deck", () => withDeck("#points/1", async ({ page }) => {
    await record(page);
    for (let i = 0; i < 5; i++) await page.keyboard.down("ArrowRight");
    await page.keyboard.up("ArrowRight");
    await settled(page);
    await sleep(450); // past the rapid-press window: nothing else is coming
    const keys = await page.evaluate(() => (window as unknown as W).__rec.keys);
    expect(keys.map((k) => k.repeat)).toEqual([false, true, true, true, true]);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
  }), T);

  test("a held digit key types its digit once", () => withDeck("", async ({ page }) => {
    await record(page);
    for (let i = 0; i < 3; i++) await page.keyboard.down("3");
    await page.keyboard.up("3");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as unknown as W).__rec.keys.filter((k) => k.repeat).length)).toBe(2);
    // "3" is the third slide; "333" would be no slide at all
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "compare", paused: false });
  }), T);

  test("key presses are stamped with the deck window's clock, not the event's timeStamp", () => withDeck("#points/1", async ({ page }) => {
    await record(page);
    await page.keyboard.press("ArrowRight");
    // made now and sent 600 ms after the press: by its timeStamp it is a rapid second press, by the deck's clock it is not
    await page.evaluate(() => {
      (window as unknown as W).__stale = new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true });
    });
    await settled(page);
    await page.waitForFunction(() => performance.now() - (window as unknown as W).__rec.keys[0]!.at > 600, { polling: 20 });
    const sent = await page.evaluate(() => {
      const w = window as unknown as W;
      const age = performance.now() - w.__stale!.timeStamp;
      dispatchEvent(w.__stale!);
      return { age, state: w.__deck.state() };
    });
    expect(sent.age).toBeGreaterThan(400);
    // a fresh press: it plays (a rapid one would have jumped to the hold without animation)
    expect(sent.state).toEqual({ slide: 1, hold: 2, playing: true, id: "points", paused: false });
  }), T);

  test("the appendix is not reachable with ArrowRight but is with goto", () => withDeck("#end/1", async ({ page }) => {
    await page.keyboard.press("ArrowRight");
    await sleep(600);
    expect(await state(page)).toEqual({ slide: 4, hold: 0, playing: false, id: "end", paused: false });
    await page.evaluate(() => (window as unknown as W).__deck.goto("fig"));
    expect(await state(page)).toEqual({ slide: 5, hold: 0, playing: false, id: "fig", paused: false });
    expect(await styles(page, '.seq[data-seq="fig"]')).toEqual(["1 visible"]);
    expect(await styles(page, '.seq[data-seq="end"]')).toEqual(["0 hidden"]);
  }), T);

  test("a 1280×720 window shows the whole stage", () => withDeck("", async ({ page }) => {
    const stageBox = async (w: number, h: number) => {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
      return page.evaluate(() => {
        const r = document.getElementById("stage")!.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
    };
    /** The stage fills the window's width or height, keeps 16:9 and is centred (offsets are rounded to px). */
    const fits = async (w: number, h: number) => {
      const box = await stageBox(w, h);
      const scale = Math.min(w / 1920, h / 1080);
      expect(box.w).toBeCloseTo(1920 * scale, 3);
      expect(box.h).toBeCloseTo(1080 * scale, 3);
      expect(Math.abs(box.x - (w - box.w) / 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(box.y - (h - box.h) / 2)).toBeLessThanOrEqual(0.5);
      expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= w + 1e-6 && box.y + box.h <= h + 1e-6).toBe(true);
    };
    await fits(1280, 720);
    // windows that are not 16:9: letterbox and pillarbox
    await fits(1000, 800);
    await fits(1600, 700);
    // and back: every resize re-fits
    await fits(1920, 1080);
  }), T);

  test("no request leaves the folder", () => withDeck("#fig/1", async (d) => {
    await d.page.waitForNetworkIdle({ idleTime: 100, timeout: 5000 });
    const own = d.requests.filter((u) => !u.startsWith("data:"));
    expect(own.filter((u) => !u.startsWith(d.base))).toEqual([]);
    const names = own.map((u) => u.slice(d.base.length).replace(/#.*$/, ""));
    for (const f of ["index.html", "bundle.js", "fonts.css", "Anuphan-wght.ttf"]) expect(names).toContain(f);
    expect(names.some((n) => /^media\/[0-9a-f]{8}-pic\.png$/.test(n))).toBe(true);
  }), T);

  test("a click moves the deck only with ?click=1", async () => {
    await withDeck("#points/1", async ({ page }) => {
      await page.mouse.click(1500, 540);
      await sleep(600);
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points", paused: false });
    });
    await withDeck("?click=1#points/1", async ({ page }) => {
      await page.mouse.click(1500, 540); // right half: next
      await page.waitForFunction(() => !(window as unknown as W).__deck.state().playing, { polling: 20 });
      expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
      await sleep(450);
      await page.mouse.click(300, 540); // left half: back
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points", paused: false });
    });
  }, T);

  test("the cursor hides after 2 s without mouse movement", () => withDeck("", async ({ page }) => {
    const idle = () => page.evaluate(() => ({
      idle: document.documentElement.hasAttribute("data-idle"), cursor: getComputedStyle(document.body).cursor,
    }));
    // (no check of the state at load: Chrome may send a page opened under the pointer a mousemove of its own)
    await page.evaluate(() => {
      const w = window as unknown as { __moved: number; __hidden: number };
      addEventListener("mousemove", () => { w.__moved = performance.now(); }, true);
      new MutationObserver(() => {
        if (document.documentElement.hasAttribute("data-idle")) w.__hidden = performance.now();
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-idle"] });
    });
    await page.mouse.move(400, 300);
    const moved = await idle();
    expect(moved.idle).toBe(false);
    expect(moved.cursor).not.toBe("none");
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-idle"), { timeout: 4000, polling: 50 });
    const after = await page.evaluate(() => {
      const w = window as unknown as { __moved: number; __hidden: number };
      return w.__hidden - w.__moved;
    });
    expect(after).toBeGreaterThan(1900);
    expect(after).toBeLessThan(2600);
    expect(await idle()).toEqual({ idle: true, cursor: "none" });
  }), T);

  test("P opens a presenter popup that controls the deck", () => withDeck("#title/1", async ({ page }) => {
    try {
      const p = await pressP(page);
      expect(popups(page).length).toBe(1);
      expect(await p.page.evaluate(() => document.title)).toBe("Presenter (do not share): Fixture deck");
      expect(await ptext(p, ".p-num")).toBe("1 / 5");
      expect(await ptext(p, ".p-title")).toBe("A deck for tests");
      expect(await ptext(p, ".p-now .p-text")).toBe("Speaker notes for the title slide. They are shown in the presenter window only.");
      expect(await ptext(p, ".p-nextslide-text")).toBe("2 / 5 · Three points");
      // nothing of it in the shared deck window
      expect(await page.evaluate(() => document.querySelectorAll("#deck-presenter, .p-root").length)).toBe(0);
      // a key typed in the popup moves the deck, and the popup follows
      await p.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points", paused: false });
      await until(async () => (await ptext(p, ".p-num")) === "2 / 5", "the presenter on slide 2");
      expect(await ptext(p, ".p-hold-text")).toBe("Hold 1 of 3");
      await sleep(450);
      await p.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
      await until(async () => (await ptext(p, ".p-hold-text")) === "Hold 2 of 3", "the presenter on hold 2");
      expect(await ptext(p, ".is-elapsed .p-time-v")).toMatch(/^00:\d\d$/);
      expect(p.errors).toEqual([]);
    } finally {
      await closeAll(page);
    }
  }), T);

  test("presenter survives close and reopen", () => withDeck("#points/1", async ({ page }) => {
    try {
      const first = await pressP(page);
      await first.page.close();
      await until(() => popups(page).length === 0, "the popup to close");
      // P twice: one new popup (the second P brings it to the front)
      const again = await pressP(page);
      await page.keyboard.press("p");
      await sleep(300);
      expect(popups(page).length).toBe(1);
      expect(again.target).toBe(popups(page)[0]!);
      await again.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
      expect(again.errors).toEqual([]);
    } finally {
      await closeAll(page);
    }
  }), T);

  test("after a reload of the deck with the presenter open, P gives a working presenter again", () => withDeck("#points/1", async (d) => {
    const { page } = d;
    try {
      const old = await pressP(page);
      await d.page.reload({ waitUntil: "load" });
      await d.ready();
      // the old popup says the deck went away (its keys are dead)
      await until(() => old.page.evaluate(() => !document.querySelector<HTMLElement>("#deck-presenter .p-gone")!.hidden), "the reload notice");
      expect(await ptext(old, ".p-gone")).toBe("The deck window was reloaded or closed. Press P in the deck window to reconnect.");
      const p = await pressP(page);
      // over http the same popup is re-used; from file:// it belonged to the deck's earlier origin and is replaced
      if (mode === "http") expect(p.target).toBe(old.target);
      else expect(p.target).not.toBe(old.target);
      await until(() => popups(page).length === 1, "one popup");
      expect(await p.page.evaluate(() => document.querySelectorAll("#deck-presenter").length)).toBe(1);
      // one press moves exactly one hold (no listener of the earlier load is left to press again)
      await p.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      await sleep(450);
      expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
      await until(async () => (await ptext(p, ".p-hold-text")) === "Hold 2 of 3", "the presenter on hold 2");
      expect(p.errors).toEqual([]);
    } finally {
      await closeAll(page);
    }
  }), T);

  test("in a narrow presenter window the notes of the hold stay whole and in view", () => withDeck("#title/1", async ({ page }) => {
    try {
      const p = await pressP(page);
      // an appendix of 24 rows, as a real talk has: the side panel is then taller than the window. The index is drawn
      // once, at render, so the rows are added in place.
      await p.page.evaluate(() => {
        const list = document.querySelector("#deck-presenter .p-index-list")!;
        for (let i = 0; i < 23; i++) list.append(list.lastElementChild!.cloneNode(true));
      });
      const now = () => p.page.evaluate(() => {
        const box = document.querySelector("#deck-presenter .p-now")!.getBoundingClientRect();
        const text = document.querySelector<HTMLElement>("#deck-presenter .p-now .p-text")!;
        const r = text.getBoundingClientRect();
        return { inBox: r.top >= box.top && r.bottom <= box.bottom + 0.5, inWindow: r.bottom <= innerHeight, px: parseFloat(getComputedStyle(text).fontSize) };
      });
      // a laptop screen shared with the deck window at 125-150 % scaling, a narrow one, and the wide layout
      for (const [width, height] of [[640, 680], [760, 680], [860, 820], [1280, 820]] as const) {
        await p.page.setViewport({ width, height, deviceScaleFactor: 1 });
        expect({ width, ...(await now()) }).toEqual({ width, inBox: true, inWindow: true, px: 34 });
      }
      // narrow, the window scrolls as a whole: scrolled down, the next hold still starts at the top
      await p.page.setViewport({ width: 760, height: 680, deviceScaleFactor: 1 });
      const scrolled = () => p.page.evaluate(() => document.querySelector("#deck-presenter .p-body")!.scrollTop);
      await p.page.evaluate(() => {
        const body = document.querySelector("#deck-presenter .p-body")!;
        body.scrollTop = body.scrollHeight;
      });
      expect(await scrolled()).toBeGreaterThan(100);
      await p.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      await until(async () => (await ptext(p, ".p-num")) === "2 / 5", "the presenter on slide 2");
      expect(await scrolled()).toBe(0);
      expect(await now()).toEqual({ inBox: true, inWindow: true, px: 34 });
      // and a typed slide number shows in the window wherever it is scrolled to: on the window's bottom edge, a strip
      const typed = () => p.page.evaluate(() => {
        const box = document.querySelector("#deck-presenter .p-goto")!;
        const r = box.getBoundingClientRect();
        const side = document.querySelector("#deck-presenter .p-side")!.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          inWindow: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight, onTop: !!hit && box.contains(hit),
          strip: r.height < innerHeight / 3, inSide: r.top >= side.top - 0.5 && r.bottom <= side.bottom + 0.5,
        };
      });
      await p.page.evaluate(() => {
        const body = document.querySelector("#deck-presenter .p-body")!;
        body.scrollTop = body.scrollHeight;
      });
      await p.page.keyboard.press("4");
      await until(async () => (await ptext(p, ".p-goto-num")) === "Go to 4, then Enter", "the typed number");
      // (not inSide: the box is fixed to the window, and the side panel scrolls with the column)
      expect(await typed()).toMatchObject({ inWindow: true, onTop: true, strip: true });

      // wide (the popup's own 1280×820), the side panel scrolls on its own, here past its top: an appendix index
      // taller than the panel
      await p.page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 1 });
      const side = () => p.page.evaluate(() => document.querySelector("#deck-presenter .p-side")!.scrollTop);
      const toBottom = () => p.page.evaluate(() => {
        const s = document.querySelector("#deck-presenter .p-side")!;
        s.scrollTop = s.scrollHeight;
      });
      await sleep(450);
      await p.page.keyboard.press("ArrowRight");               // drops the typed 4; hold 2 of the same slide
      await notPlaying(page);
      await until(async () => (await ptext(p, ".p-hold-text")) === "Hold 2 of 3", "the presenter on hold 2");
      await toBottom();
      expect(await side()).toBeGreaterThan(100);
      // a typed number shows at the panel's top, wherever the panel is scrolled to
      await p.page.keyboard.press("3");
      await until(async () => (await ptext(p, ".p-goto-num")) === "Go to 3, then Enter", "the typed number");
      expect(await typed()).toEqual({ inWindow: true, onTop: true, strip: true, inSide: true });
      // a hold of the same slide leaves the panel where the presenter scrolled it (nothing in it changes from hold to
      // hold); the next slide puts it back at its top, at that slide's "Whole slide" box
      await sleep(450);
      await p.page.keyboard.press("ArrowRight");               // drops the 3; hold 3 of the same slide
      await notPlaying(page);
      await until(async () => (await ptext(p, ".p-hold-text")) === "Hold 3 of 3", "the presenter on hold 3");
      expect(await side()).toBeGreaterThan(100);
      await sleep(450);
      await p.page.keyboard.press("ArrowRight");
      await notPlaying(page);
      await until(async () => (await ptext(p, ".p-num")) === "3 / 5", "the presenter on slide 3");
      expect(await side()).toBe(0);
      expect(p.errors).toEqual([]);
    } finally {
      await closeAll(page);
    }
  }), T);

  test("a deck's own module attaches once; keys typed into a field in its presenter panel stay there through a settle, and are the deck's again once it loses focus", () => withDeck("#one/1", async ({ page }) => {
    try {
      await page.waitForFunction(() => !!(window as unknown as W).__attached, { timeout: 5000, polling: 20 });
      expect(await page.evaluate(() => (window as unknown as W).__attached)).toEqual([{ title: "Runtime fixture", slides: 3, started: true }]);
      const p = await pressP(page);
      // drawn once, into the popup's own document
      expect(await page.evaluate(() => (window as unknown as W).__panel)).toEqual({ draws: 1, disposals: 0, popup: true });
      const FIELD = "#deck-presenter .p-side > .p-slot > input.t-field";
      const field = () => p.page.evaluate((sel: string) => {
        const f = document.querySelector<HTMLInputElement>(sel);
        return { value: f?.value, focused: !!f && document.activeElement === f };
      }, FIELD);
      const talk = () => page.evaluate(() => (window as unknown as W).__deck.talk());
      // real key presses into the field, of keys that are the deck's anywhere else: b blanks, 1 types a slide number,
      // Space goes next, o opens the overview, Enter goes next or to the typed slide
      await p.page.click(FIELD);
      await p.page.keyboard.type("b1");
      // the deck settles meanwhile: the popup follows it, and the field keeps its focus and its letters
      await page.evaluate(() => (window as unknown as W).__deck.goto("two"));
      await until(async () => (await ptext(p, ".p-num")) === "2 / 3", "the presenter on slide 2");
      expect(await field()).toEqual({ value: "b1", focused: true });
      await p.page.keyboard.type(" o");
      await p.page.keyboard.press("Enter");
      await sleep(450);
      expect(await field()).toEqual({ value: "b1 o", focused: true });
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "two", paused: false });
      expect(await talk()).toMatchObject({ blank: false, typed: "", overview: false });
      expect(await page.evaluate(() => (window as unknown as W).__panel!.draws)).toBe(1);

      // out of the field, the same keys move the deck
      await p.page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await p.page.keyboard.press("b");
      await until(async () => (await talk()).blank, "the blank screen");
      await p.page.keyboard.press("b");
      await until(async () => !(await talk()).blank, "the screen back");
      await p.page.keyboard.press(" ");
      await until(async () => (await state(page)).id === "three", "the deck on slide 3");
      await notPlaying(page);
      await p.page.keyboard.press("o");
      await until(async () => (await talk()).overview, "the overview");
      await p.page.keyboard.press("o");
      await until(async () => !(await talk()).overview, "the overview closed");
      await p.page.keyboard.press("1");
      await p.page.keyboard.press("Enter");
      await until(async () => (await state(page)).id === "one", "the deck on slide 1");
      expect(await field()).toEqual({ value: "b1 o", focused: false });
      expect(p.errors).toEqual([]);
    } finally {
      await closeAll(page);
    }
  }, runtime), T);

  test("b blanks the stage and navigation is ignored until b again",() => withDeck("#points/1", async ({ page }) => {
    const blank = () => page.evaluate(() => getComputedStyle(document.querySelector(".deck-blank")!).display);
    expect(await blank()).toBe("none");
    await page.keyboard.press("b");
    expect(await blank()).toBe("block");
    for (const k of ["ArrowRight", "ArrowLeft", "End", "o"] as const) await page.keyboard.press(k);
    await sleep(450);
    expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points", paused: false });
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".deck-overview")!).display)).toBe("none");
    await page.keyboard.press("b");
    expect(await blank()).toBe("none");
    await page.keyboard.press("ArrowRight");
    await notPlaying(page);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
    await page.keyboard.press(".");                            // the other blank key
    expect(await blank()).toBe("block");
    await page.keyboard.press(".");
    expect(await blank()).toBe("none");
  }), T);

  test("o opens the overview; Enter on an appendix row jumps there; Backspace returns", () => withDeck("#points/2", async ({ page }) => {
    const ov = () => page.evaluate(() => {
      const box = document.querySelector<HTMLElement>("#stage > .deck-overview")!;
      return {
        display: getComputedStyle(box).display,
        rows: [...box.querySelectorAll(".deck-ov-row")].map((r) => `${r.querySelector(".deck-ov-num")!.textContent} ${r.querySelector(".deck-ov-name")!.textContent}`),
        heading: box.querySelector(".deck-ov-section")?.textContent,
        current: [...box.querySelectorAll(".deck-ov-row.is-current")].map((r) => (r as HTMLElement).dataset.slide),
        selected: [...box.querySelectorAll(".deck-ov-row.is-selected")].map((r) => (r as HTMLElement).dataset.slide),
      };
    });
    expect((await ov()).display).toBe("none");
    await page.keyboard.press("o");
    expect(await ov()).toEqual({
      display: "block",
      rows: ["1 A deck for tests", "2 Three points", "3 Before and after", "4 Two pulses", "5 Thank you", "6 A figure with two spots"],
      heading: "Appendix", current: ["points"], selected: ["points"],
    });
    // navigation keys move the choice, not the deck
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
    expect((await ov()).selected).toEqual(["fig"]);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
    await page.keyboard.press("Enter");
    await until(async () => (await state(page)).id === "fig", "the jump to the appendix");
    expect(await state(page)).toEqual({ slide: 5, hold: 0, playing: false, id: "fig", paused: false });
    expect((await ov()).display).toBe("none");
    expect(await styles(page, '.seq[data-seq="fig"]')).toEqual(["1 visible"]);
    await page.keyboard.press("Backspace");
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
    // Escape closes it without moving
    await page.keyboard.press("o");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Escape");
    expect((await ov()).display).toBe("none");
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points", paused: false });
  }), T);
});
