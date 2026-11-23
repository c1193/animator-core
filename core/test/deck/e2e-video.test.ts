// Video slides end to end, by reading the frame on screen. The video fixture (a `plain` video slide between two
// statements, one more in the appendix, then a `bleed` one with an intro card and a caption at the top) is copied
// into a temporary folder with an 8 s numbered clip beside it (every
// frame shows its own index as a barcode, helpers-video.ts), built once and opened over http and from file:// in the
// HyperFrames Chrome. A test screenshots the clip's box and reads which frame of the source is on screen: at a hold it
// must be the hold's own frame, exactly, however the step ended (played to, pressed through, gone back to, jumped to,
// reloaded). Durations are measured inside the page.
import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Browser, Page } from "puppeteer-core";
import { buildDeck, type DeckBuild } from "../../src/deck/build.ts";
import { checkDeck } from "../../src/deck/check.ts";
import { loadDeck } from "../../src/deck/spec.ts";
import type { Mark } from "../../src/deck/runtime/types.ts";
import { launchBrowser, openDeck, type DeckMode, type OpenDeck } from "./e2e.ts";
import { decodePng, makeNumberedClip, readFrameIndex } from "./helpers-video.ts";

const FIXTURE = resolve(import.meta.dir, "../fixtures/deck/video/deck.yaml");
/** The `card` slide's intro icon, copied beside the fixture as case.svg. */
const ICON = resolve(import.meta.dir, "../fixtures/deck/gallery/assets/icons/clipboard.svg");
const CARD = '.seq[data-seq="card"]';
const PAPER = [0xfb, 0xf7, 0xee];
/** Per test: a page load and up to about 9 s of clip played in real time. */
const T = 30_000;
/** The demo slide's holds as frames of the clip: its two hold marks, then the clip's last frame (8 s × 30 − 1). */
const HOLDS = [61, 152, 239];
const centre = (k: number) => (k + 0.5) / 30;
const CLIP = '.seq[data-seq="demo"] .deck-video';
const VIDEO = `${CLIP} > video`;

interface DeckState { slide: number; hold: number; playing: boolean; id: string; paused: boolean }
type W = Window & {
  __deck: {
    slides: { id: string; holds: number }[];
    state(): DeckState;
    next(): Promise<void>;
    prev(): Promise<void>;
    goto(slide: number | string, hold?: number): Promise<void>;
  };
  __seeks: number;
};
type Box = { x: number; y: number; w: number; h: number };

let work: string;
let deckPath: string;
let build: DeckBuild;
let browser: Browser;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-e2e-video-"));
  deckPath = join(work, "deck", "deck.yaml");
  mkdirSync(dirname(deckPath));
  copyFileSync(FIXTURE, deckPath);
  copyFileSync(ICON, join(work, "deck", "case.svg"));
  await makeNumberedClip(join(work, "deck", "clip.mp4"), { seconds: 8 });
  build = await buildDeck(deckPath, join(work, "out"));
  browser = await launchBrowser();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  rmSync(work, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const state = (page: Page) => page.evaluate(() => (window as unknown as W).__deck.state());
const next = (page: Page) => page.evaluate(() => (window as unknown as W).__deck.next());
const prev = (page: Page) => page.evaluate(() => (window as unknown as W).__deck.prev());
const goto = (page: Page, slide: string, hold = 0) =>
  page.evaluate((s: string, h: number) => (window as unknown as W).__deck.goto(s, h), slide, hold);

/** The demo slide's <video>, as the deck left it. */
const clip = (page: Page) => page.evaluate((sel: string) => {
  const v = document.querySelector(sel) as HTMLVideoElement;
  return { paused: v.paused, seeking: v.seeking, t: v.currentTime, rate: v.playbackRate };
}, VIDEO);

/** The clip's box on the stage (the layout's data-x/y/w/h on .deck-video): the 1920×1080 page shows the stage at 1:1. */
const clipBox = (page: Page): Promise<Box> => page.evaluate((sel: string) => {
  const d = (document.querySelector(sel) as HTMLElement).dataset;
  return { x: Number(d.x), y: Number(d.y), w: Number(d.w), h: Number(d.h) };
}, CLIP);

/** The frame of the source on screen: a screenshot of the clip's box, read by its barcode. */
async function shown(page: Page): Promise<number> {
  const b = await clipBox(page);
  const png = await page.screenshot({ clip: { x: b.x, y: b.y, width: b.w, height: b.h }, type: "png" });
  return readFrameIndex(new Uint8Array(png), { x: 0, y: 0, w: b.w, h: b.h });
}

/** Two frames painted. */
const painted = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/**
 * After a key press (whose promise the deck does not hand out): waits until the deck has stopped and the clip is
 * paused, done seeking and at hold `h`'s frame centre, then for two painted frames.
 */
async function landed(page: Page, h: number, timeout = 5000): Promise<void> {
  await page.waitForFunction((sel: string, t: number) => {
    const v = document.querySelector(sel) as HTMLVideoElement;
    return !(window as unknown as W).__deck.state().playing && v.paused && !v.seeking && Math.abs(v.currentTime - t) < 1e-3;
  }, { timeout, polling: "raf" }, VIDEO, centre(HOLDS[h]!));
  await painted(page);
}

/**
 * The deck is at hold `h` (from 0) of the demo slide: the clip paused on that hold's frame centre and the hold's own
 * frame on screen, and still so 300 ms later (nothing plays on behind the hold).
 */
async function expectHold(page: Page, h: number): Promise<void> {
  expect(await state(page)).toEqual({ slide: 1, hold: h, playing: false, id: "demo", paused: false });
  const v = await clip(page);
  expect([v.paused, v.seeking]).toEqual([true, false]);
  expect(Math.abs(v.t - centre(HOLDS[h]!))).toBeLessThan(1e-3);
  expect(await shown(page)).toBe(HOLDS[h]!);
  await sleep(300);
  expect((await clip(page)).t).toBe(v.t);
  expect(await shown(page)).toBe(HOLDS[h]!);
}

test("the fixture holds on frames that are not multiples of 3", async () => {
  // the expected frame at a hold is round(snapped t × 30 − 0.5): the hold marks' frames, then the clip's last frame
  const marks = (await loadDeck(deckPath)).spec.slides.find((s) => s.id === "demo")!.params.marks as Mark[];
  const frames = [...marks.filter((m) => m.hold).map((m) => Math.round(m.t * 30 - 0.5)), 8 * 30 - 1];
  expect(frames).toEqual(HOLDS);
  expect(HOLDS.filter((k) => k % 3 === 0)).toEqual([]);
});

describe.each(["http", "file"] as DeckMode[])("%s", (mode) => {
  /** A fresh page on the deck (plus `suffix`); fails the test on any error the page reported, then closes it. */
  async function withDeck(suffix: string, fn: (d: OpenDeck) => Promise<void>): Promise<void> {
    const d = await openDeck(build, mode, { browser, suffix });
    try {
      await fn(d);
      expect(d.errors).toEqual([]);
    } finally {
      await d.close();
    }
  }

  if (mode === "http") {
    test("the server answers the clip with 206 for a Range request", () => withDeck("#before/1", async (d) => {
      // Chrome's own requests for the clip (the demo slide is mounted beside the first one and preloads it)
      const media: { status: number; range: string | undefined }[] = [];
      d.page.on("response", (r) => {
        if (r.request().resourceType() === "media") media.push({ status: r.status(), range: r.request().headers().range });
      });
      await d.page.reload({ waitUntil: "load" });
      await d.ready();
      await d.page.waitForFunction((sel: string) => (document.querySelector(sel) as HTMLVideoElement).readyState >= 2, { timeout: 10_000, polling: 50 }, VIDEO);
      expect(media.length).toBeGreaterThan(0);
      expect(media.filter((m) => m.status !== 206 || !m.range?.startsWith("bytes="))).toEqual([]);
      // and a range asked for directly
      const url = await d.page.evaluate((sel: string) => (document.querySelector(sel) as HTMLVideoElement).src, VIDEO);
      expect(url.startsWith(`${d.base}media/`)).toBe(true);
      const size = Bun.file(join(build.dir, url.slice(d.base.length))).size;
      const res = await fetch(url, { headers: { Range: "bytes=100-199" } });
      expect(res.status).toBe(206);
      expect(res.headers.get("content-type")).toBe("video/mp4");
      expect(res.headers.get("content-range")).toBe(`bytes 100-199/${size}`);
      expect((await res.arrayBuffer()).byteLength).toBe(100);
    }), T);
  }

  test("forward play stops on the hold's frame", () => withDeck("#before/1", async ({ page }) => {
    const holds = await page.evaluate(() => (window as unknown as W).__deck.slides.map((s) => `${s.id} ${s.holds}`));
    expect(holds).toEqual(["before 1", "demo 3", "after 1", "far 1", "card 2"]);
    await next(page);                 // into the demo slide: its clip plays from frame 0 to the first hold
    await expectHold(page, 0);
    await next(page);
    await expectHold(page, 1);
    await next(page);                 // to the clip's end: its last frame is the last hold
    await expectHold(page, 2);
    await next(page);
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "after", paused: false });
    expect((await clip(page)).paused).toBe(true);
  }), T);

  // The way a talk goes back: through the clip to the next slide, then back onto it. (Not from a reload on the next
  // slide: there the clip has loaded while its slide was hidden and has not been shown yet, and after a jump onto it
  // the HyperFrames headless shell sometimes keeps the clip's first frame on screen for 0.6 to 0.85 s, although the
  // frame callback reports the hold's frame presented: up to 5 jumps in 40. Desktop Chrome 157 showed the hold's
  // frame in 110 of 110, headless and in a window. anim deck check waits that out: check.ts VIDEO_ENTRY_MS.)
  test("back lands on the previous hold's frame", () => withDeck("#demo/2", async ({ page }) => {
    await expectHold(page, 1);
    await next(page);
    await expectHold(page, 2);
    await next(page);
    expect((await state(page)).id).toBe("after");
    await prev(page);                 // from the next slide: the demo's last hold
    await expectHold(page, 2);
    await prev(page);
    await expectHold(page, 1);
    await prev(page);
    await expectHold(page, 0);
    // back during play: the hold the step started from
    await page.keyboard.press("ArrowRight");
    await sleep(500);
    expect((await clip(page)).paused).toBe(false);
    await page.keyboard.press("ArrowLeft");
    await landed(page, 0);
    await expectHold(page, 0);
    await prev(page);
    expect(await state(page)).toEqual({ slide: 0, hold: 0, playing: false, id: "before", paused: false });
  }), T);

  test("goto a hold from another slide shows that frame", () => withDeck("#far/1", async ({ page }) => {
    // two slides away the demo slide is not mounted: the goto mounts it and loads its clip first
    expect(await page.evaluate((sel: string) => document.querySelector(sel), VIDEO)).toBe(null);
    await goto(page, "demo", 1);
    await expectHold(page, 1);
    await goto(page, "after");
    await goto(page, "demo", 0);
    await expectHold(page, 0);
    await goto(page, "before");
    await goto(page, "demo", 2);
    await expectHold(page, 2);
  }), T);

  test("reload on a hold shows that frame, paused", () => withDeck("#demo/2", async (d) => {
    await expectHold(d.page, 1);
    await d.page.reload({ waitUntil: "load" });
    await d.ready();
    await expectHold(d.page, 1);
    expect(await d.page.evaluate(() => location.hash)).toBe("#demo/2");
  }), T);

  test("a press during play lands on the target hold's frame at once", () => withDeck("#demo/1", async ({ page }) => {
    await page.keyboard.press("ArrowRight");
    await sleep(400);
    const mid = await clip(page);
    expect(mid.paused).toBe(false);
    expect((await state(page)).playing).toBe(true);
    // about 1.5 s of the step is still to play (0.4 s at 1×, then 2.07 s at 2×)
    expect(mid.t).toBeLessThan(2.8);
    // ms from the second press to the clip paused on the hold's frame centre, its seek done (timed in the page)
    await page.evaluate((sel: string, t: number) => {
      const w = window as unknown as W & { __landed?: number };
      const v = document.querySelector(sel) as HTMLVideoElement;
      let pressed = 0;
      addEventListener("keydown", () => { pressed = performance.now(); }, { capture: true, once: true });
      const tick = () => {
        if (pressed && !w.__deck.state().playing && v.paused && !v.seeking && Math.abs(v.currentTime - t) < 1e-3) {
          w.__landed = performance.now() - pressed;
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, VIDEO, centre(HOLDS[1]!));
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => (window as unknown as { __landed?: number }).__landed !== undefined, { timeout: 5000, polling: 20 });
    const ms = await page.evaluate(() => (window as unknown as { __landed: number }).__landed);
    expect(ms).toBeLessThan(700);
    await painted(page);
    await expectHold(page, 1);
  }), T);

  test("k pauses mid-play and k again resumes to the same hold", () => withDeck("#demo/1", async ({ page }) => {
    await page.keyboard.press("ArrowRight");
    await sleep(500);
    await page.keyboard.press("k");
    await page.waitForFunction((sel: string) => (document.querySelector(sel) as HTMLVideoElement).paused, { timeout: 2000, polling: 20 }, VIDEO);
    await painted(page);
    const paused = await clip(page);
    const frame = await shown(page);
    // paused between the two holds, and the step is still the deck's
    expect(frame).toBeGreaterThan(HOLDS[0]!);
    expect(frame).toBeLessThan(HOLDS[1]!);
    expect(await state(page)).toEqual({ slide: 1, hold: 1, playing: true, id: "demo", paused: true });
    await sleep(600);
    expect((await clip(page)).t).toBe(paused.t);
    expect(await shown(page)).toBe(frame);
    await page.keyboard.press("k");
    await sleep(100);
    expect((await clip(page)).paused).toBe(false);
    await landed(page, 1);
    await expectHold(page, 1);
  }), T);

  test("the 2× span plays faster than real time", () => withDeck("#demo/1", async ({ page }) => {
    // 3 s of clip from hold 1 to hold 2: 0.97 s at 1×, then 2.07 s at 2× (about 2.0 s of wall time)
    const step = await page.evaluate(async (sel: string) => {
      const v = document.querySelector(sel) as HTMLVideoElement;
      const rates = new Set<number>();
      let on = true;
      const sample = () => {
        if (!v.paused) rates.add(v.playbackRate);
        if (on) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      const a = performance.now();
      await (window as unknown as W).__deck.next();
      on = false;
      return { ms: performance.now() - a, rates: [...rates].sort() };
    }, VIDEO);
    expect(step.ms).toBeGreaterThan(1200);
    expect(step.ms).toBeLessThan(2600);
    expect(step.rates).toEqual([1, 2]);
    await expectHold(page, 1);
  }), T);

  test("at most one seek happens during a forward step", () => withDeck("#before/1", async ({ page }) => {
    // 'seeking' does not bubble: counted in the capture phase
    await page.evaluate((sel: string) => {
      const w = window as unknown as W;
      w.__seeks = 0;
      document.addEventListener("seeking", (e) => {
        if ((e.target as Element).matches(sel)) w.__seeks++;
      }, true);
    }, VIDEO);
    const seeks = async () => page.evaluate(() => {
      const w = window as unknown as W;
      const n = w.__seeks;
      w.__seeks = 0;
      return n;
    });
    const counts: number[] = [];
    for (const h of [0, 1, 2]) {
      await next(page);               // into the slide, then hold to hold, then to the clip's end
      await expectHold(page, h);
      counts.push(await seeks());
    }
    expect(counts.filter((n) => n > 1)).toEqual([]);
  }), T);

  test("the intro card is on at hold 1, fades as the clip plays, and is back on going back and after a reload", () => withDeck("#card/1", async (d) => {
    /** the card's opacity on screen, and the top of the caption sheet on screen (none: null) */
    const look = () => d.page.evaluate((seq: string) => {
      const intro = document.querySelector(`${seq} .deck-video-intro`)!;
      const cs = getComputedStyle(intro);
      const line = [...document.querySelectorAll(`${seq} .deck-video-line`)].find((l) => getComputedStyle(l).visibility === "visible");
      return { card: cs.visibility === "visible" ? Number(cs.opacity) : 0, caption: line ? line.getBoundingClientRect().top : null };
    }, CARD);
    expect(await look()).toEqual({ card: 1, caption: null });
    // the card fades out (VIDEO.fade, 0.3 s) while the 2 s clip plays on
    await d.page.keyboard.press("ArrowRight");
    await d.page.waitForFunction((seq: string) => getComputedStyle(document.querySelector(`${seq} .deck-video-intro`)!).visibility === "hidden",
      { timeout: 2000, polling: "raf" }, CARD);
    expect((await state(d.page)).playing).toBe(true);
    await d.page.waitForFunction(() => !(window as unknown as W).__deck.state().playing, { timeout: 5000, polling: 50 });
    // the end hold: no card; the caption at the top of the stage, GEOMETRY.video.top px down
    expect(await state(d.page)).toEqual({ slide: 4, hold: 1, playing: false, id: "card", paused: false });
    expect(await look()).toEqual({ card: 0, caption: 72 });
    await prev(d.page);
    expect(await look()).toEqual({ card: 1, caption: null });
    await goto(d.page, "card", 1);
    await d.page.reload({ waitUntil: "load" });
    await d.ready();
    expect((await look()).card).toBe(0);
    await goto(d.page, "card", 0);
    await d.page.reload({ waitUntil: "load" });
    await d.ready();
    expect(await look()).toEqual({ card: 1, caption: null });
  }), T);

  test("leaving the slide pauses the video", () => withDeck("#demo/1", async ({ page }) => {
    // during play
    await page.keyboard.press("ArrowRight");
    await sleep(400);
    expect((await clip(page)).paused).toBe(false);
    await goto(page, "after");
    expect((await state(page)).id).toBe("after");
    const left = await clip(page);
    expect(left.paused).toBe(true);
    await sleep(400);
    expect((await clip(page)).t).toBe(left.t);
    // and from the clip's end, the way a talk leaves it
    await goto(page, "demo", 2);
    await expectHold(page, 2);
    await next(page);
    expect(await state(page)).toEqual({ slide: 2, hold: 0, playing: false, id: "after", paused: false });
    const after = await clip(page);
    expect(after.paused).toBe(true);
    await sleep(300);
    expect((await clip(page)).t).toBe(after.t);
  }), T);
});

test("anim deck check writes the same still twice for a video hold", async () => {
  // the clip's box on the stage and the intro card's, read from the page once
  const d = await openDeck(build, "http", { browser, suffix: "#demo/1" });
  let box: Box;
  let card: Box;
  try {
    box = await clipBox(d.page);
    await goto(d.page, "card", 0);
    card = await d.page.evaluate((seq: string) => {
      const r = document.querySelector(`${seq} .deck-video-card`)!.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    }, CARD);
  } finally {
    await d.close();
  }
  const a = await checkDeck(deckPath, join(work, "check-a"));
  const b = await checkDeck(deckPath, join(work, "check-b"));
  expect(a.issues).toEqual([]);
  const demo = a.stills.filter((s) => basename(s).includes("-demo-"));
  expect(demo.map((s) => basename(s))).toEqual(["02-demo-h1.png", "02-demo-h2.png", "02-demo-h3.png"]);
  for (const [h, still] of demo.entries()) {
    const png = readFileSync(still);
    expect(readFrameIndex(new Uint8Array(png), box)).toBe(HOLDS[h]!);
    expect(png.equals(readFileSync(join(work, "check-b", "stills", basename(still))))).toBe(true);
  }
  // the intro card is in the first hold's still (the audit above took it as it is), not in the second's: a point of
  // paper inside its padding
  const cards = a.stills.filter((s) => basename(s).includes("-card-"));
  expect(cards.map((s) => basename(s))).toEqual(["05-card-h1.png", "05-card-h2.png"]);
  const at = { x: Math.round(card.x + 24), y: Math.round(card.y + 24) };
  const rgb = (file: string) => {
    const p = decodePng(new Uint8Array(readFileSync(file)));
    const i = (at.y * p.w + at.x) * p.ch;
    return [p.px[i]!, p.px[i + 1]!, p.px[i + 2]!];
  };
  const paper = (c: number[]) => c.every((v, k) => Math.abs(v - PAPER[k]!) <= 3);
  expect([paper(rgb(cards[0]!)), paper(rgb(cards[1]!))]).toEqual([true, false]);
}, 4 * T);
