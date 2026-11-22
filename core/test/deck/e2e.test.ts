// The live deck in a real browser and in real time, over http and from file:// (the way it is presented): the basic
// fixture built once, one browser for the file, a fresh page per test (the rapid-press window must not leak).
// Times are measured inside the page, on the deck window's performance.now().
import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Browser, Page } from "puppeteer-core";
import { buildDeck, type DeckBuild } from "../../src/deck/build.ts";
import { launchBrowser, openDeck, type DeckMode, type OpenDeck } from "./e2e.ts";

const BASIC = resolve(import.meta.dir, "../fixtures/deck/basic/deck.yaml");
/** A first slide of one 2 s step that writes its timeline time into its root (data-t). */
const OPENING = resolve(import.meta.dir, "../fixtures/deck/opening/deck.yaml");
/** Per test: a page load, real-time steps and, for the idle cursor, 2 s of waiting. */
const T = 20_000;

/** In-page recorder: every keydown (capture phase, before the player) and the first frame the deck had settled after it. */
interface Rec {
  keys: { at: number; repeat: boolean }[];
  settledAt: number;
  /** Computed opacity of each watched selector, every frame from the first key until settled. */
  frames: string[][];
}
interface DeckState { slide: number; hold: number; playing: boolean; id: string }
type W = Window & {
  __deck: { state(): DeckState; goto(slide: number | string, hold?: number): Promise<void> };
  __rec: Rec;
  __stale?: KeyboardEvent;
};

let work: string;
let build: DeckBuild;
let opening: DeckBuild;
let browser: Browser;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-e2e-"));
  build = await buildDeck(BASIC, join(work, "basic"));
  opening = await buildDeck(OPENING, join(work, "opening"));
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
    expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: false, id: "title" });
    expect(await styles(page, '.seq[data-seq="title"]')).toEqual(["1 visible"]);
  }), T);

  test("opening with no hash plays the first slide's build", async () => {
    for (const suffix of ["", "#"]) {
      await withDeck(suffix, async ({ page }) => {
        // ready: the frame at time 0 is on screen and the first step is in flight
        expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: true, id: "clock" });
        expect(await clock(page)).toBeLessThan(1.5);
        if (suffix === "#") return;
        await notPlaying(page);
        expect(await clock(page)).toBe(2);                       // the first hold
        expect(await page.evaluate(() => location.hash)).toBe("#clock/1");
      }, opening);
    }
  }, T);

  test("opening with a hash settles at once", () => withDeck("#clock/1", async ({ page }) => {
    expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: false, id: "clock" });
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
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points" });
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
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points" });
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
      state: { slide: 1, hold: 0, playing: false, id: "points" }, items: ["1", "0", "0"],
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
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "compare" });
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
    expect(await state(d.page)).toEqual({ slide: 2, hold: 1, playing: false, id: "compare" });
    expect(await styles(d.page, ROWS)).toEqual(["1 visible", "1 visible"]);
  }), T);

  test("a hash outside the deck is clamped before the deck starts", () => withDeck("#points/99", async (d) => {
    expect(await state(d.page)).toEqual({ slide: 1, hold: 2, playing: false, id: "points" });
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
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points" });
  }), T);

  test("a held digit key types its digit once", () => withDeck("", async ({ page }) => {
    await record(page);
    for (let i = 0; i < 3; i++) await page.keyboard.down("3");
    await page.keyboard.up("3");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as unknown as W).__rec.keys.filter((k) => k.repeat).length)).toBe(2);
    // "3" is the third slide; "333" would be no slide at all
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "compare" });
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
    expect(sent.state).toEqual({ slide: 1, hold: 2, playing: true, id: "points" });
  }), T);

  test("the appendix is not reachable with ArrowRight but is with goto", () => withDeck("#end/1", async ({ page }) => {
    await page.keyboard.press("ArrowRight");
    await sleep(600);
    expect(await state(page)).toEqual({ slide: 4, hold: 0, playing: false, id: "end" });
    await page.evaluate(() => (window as unknown as W).__deck.goto("fig"));
    expect(await state(page)).toEqual({ slide: 5, hold: 0, playing: false, id: "fig" });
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
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points" });
    });
    await withDeck("?click=1#points/1", async ({ page }) => {
      await page.mouse.click(1500, 540); // right half: next
      await page.waitForFunction(() => !(window as unknown as W).__deck.state().playing, { polling: 20 });
      expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: false, id: "points" });
      await sleep(450);
      await page.mouse.click(300, 540); // left half: back
      expect(await state(page)).toEqual({ slide: 1, hold: 0, playing: false, id: "points" });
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
});
