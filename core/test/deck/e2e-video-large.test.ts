// A clip too large for Chrome to read ahead in full. Chrome then cancels its own range requests for it: when the clip
// seeks past what it has read, and when its slide is unmounted (dispose() drops the src). Each cancel is a failed
// request of type media with net::ERR_ABORTED, which is no error of the deck; every other failure still is. The clip is
// 30 s of ffmpeg's testsrc2 at 1080p, written into a temporary folder: the deck encode makes it about 31 MB (8 Mbps),
// of which Chrome reads about 14 s ahead over http (20 s, 21 MB, is read whole and never cancelled). Built once (the
// encode takes about as long as the clip), opened over http and from file://, and checked.
import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Browser, HTTPRequest, Page } from "puppeteer-core";
import { run } from "../../src/audio/probe.ts";
import { buildDeck, type DeckBuild } from "../../src/deck/build.ts";
import { checkDeck } from "../../src/deck/check.ts";
import { launchBrowser, openDeck, type DeckMode } from "./e2e.ts";

/** Per test: a page load and a walk through every hold of the deck (seeks only, nothing played). */
const T = 30_000;
/** The holds: v1's at 5 s and 25 s, past what Chrome has read ahead, then its end; v2's at 20 s, then its end. */
const DECK = `meta:
  title: Large clip
  aspect: "16:9"
  lang: en
slides:
  - id: a
    layout: statement
    text: Two recorded demos come next.
  - id: v1
    layout: video
    title: A long clip
    src: clip.mp4
    marks:
      - { t: 0, caption: A caption from the start }
      - { t: 5.05, hold: true }
      - { t: 25.05, hold: true }
  - id: b
    layout: statement
    text: Between the clips.
  - id: v2
    layout: video
    title: The same clip in a browser
    frame: browser
    url: https://app.example/
    src: clip.mp4
    marks:
      - { t: 20.05, hold: true }
  - id: c
    layout: statement
    text: After the clips.
appendix:
  - id: far
    layout: statement
    text: Two slides from the second clip.
`;
const STILLS = ["01-a-h1.png", "02-v1-h1.png", "02-v1-h2.png", "02-v1-h3.png", "03-b-h1.png", "04-v2-h1.png", "04-v2-h2.png", "05-c-h1.png", "06-far-h1.png"];

type W = Window & { __deck: { slides: { id: string; holds: number }[]; goto(slide: number | string, hold?: number): Promise<void> } };

let work: string;
let deckPath: string;
let build: DeckBuild;
/** The same deck built again, with its clip removed from media/. */
let gone: DeckBuild;
let browser: Browser;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-e2e-video-large-"));
  deckPath = join(work, "deck", "deck.yaml");
  mkdirSync(dirname(deckPath));
  writeFileSync(deckPath, DECK);
  await run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=30",
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", join(work, "deck", "clip.mp4")]);
  build = await buildDeck(deckPath, join(work, "out"));
  gone = await buildDeck(deckPath, join(work, "gone"));           // the encode is cached by now
  for (const f of readdirSync(join(gone.dir, "media"))) rmSync(join(gone.dir, "media", f));
  browser = await launchBrowser();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  rmSync(work, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Polls until `fn` is true. */
async function until(fn: () => boolean, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
const goto = (page: Page, slide: number | string, hold = 0) =>
  page.evaluate((s: number | string, h: number) => (window as unknown as W).__deck.goto(s, h), slide, hold);

describe.each(["http", "file"] as DeckMode[])("%s", (mode) => {
  test("Chrome cancelling its read-ahead of a large clip is not an error", async () => {
    // from the appendix, where no clip is mounted, so every media request of the walk is seen from its start
    const d = await openDeck(build, mode, { browser, suffix: "#far/1" });
    try {
      const open = new Set<HTTPRequest>();
      const failed: string[] = [];
      d.page.on("request", (r) => { if (r.resourceType() === "media") open.add(r); });
      d.page.on("requestfinished", (r) => { open.delete(r); });
      d.page.on("requestfailed", (r) => {
        if (r.resourceType() !== "media") return;
        open.delete(r);
        failed.push(r.failure()?.errorText ?? "?");
      });
      // every hold in order, as anim deck check walks them: the late hold seeks past the read-ahead, and leaving
      // each clip two slides behind unmounts it
      const slides = await d.page.evaluate(() => (window as unknown as W).__deck.slides);
      for (const [i, s] of slides.entries()) for (let h = 0; h < s.holds; h++) await goto(d.page, i, h);
      expect((await d.page.evaluate(() => location.hash))).toBe("#far/1");
      await until(() => open.size === 0, "every request for the clips to end");   // no clip is mounted here
      // the case this test is about: Chrome did cancel requests for the clip (a clip it reads whole is never cancelled)
      expect(failed.length).toBeGreaterThan(0);
      expect(failed.filter((e) => e !== "net::ERR_ABORTED")).toEqual([]);
      expect(d.errors).toEqual([]);
    } finally {
      await d.close();
    }
  }, T);

  test("a clip missing from the build is still an error", async () => {
    // on the clip's slide, so its request is on the way to __deck.ready
    const missing = mode === "http"
      ? /404 http:\/\/127\.0\.0\.1:\d+\/media\/[0-9a-f]{8}-clip\.mp4/
      : /request failed: file:\/\/\S+\/media\/[0-9a-f]{8}-clip\.mp4 \(net::ERR_FILE_NOT_FOUND\)/;
    await expect(openDeck(gone, mode, { browser, suffix: "#v1/2" })).rejects.toThrow(missing);
  }, T);
});

test("a request of another type cut off with net::ERR_ABORTED is still an error", async () => {
  const d = await openDeck(build, "http", { browser, suffix: "#a/1" });
  try {
    await d.page.setRequestInterception(true);            // (and no cache: the fonts are fetched again)
    d.page.on("request", (r) => { void (r.url().endsWith(".ttf") ? r.abort("aborted") : r.continue()); });
    await d.page.reload({ waitUntil: "load" });
    await expect(d.ready()).rejects.toThrow(/request failed: http:\/\/\S+\.ttf \(net::ERR_ABORTED\)/);
  } finally {
    await d.close();
  }
}, T);

test("anim deck check passes a deck with a large clip and writes the sheet and the PDF", async () => {
  const r = await checkDeck(deckPath, join(work, "check"));
  expect(r.issues).toEqual([]);
  expect(r.stills.map((s) => basename(s))).toEqual(STILLS);
  expect(r.contact).toBe(join(work, "check", "contact.png"));
  expect(r.pdf).toBe(join(work, "check", "deck.pdf"));
  expect(existsSync(r.contact)).toBe(true);
  expect(readFileSync(r.pdf, "latin1").startsWith("%PDF-")).toBe(true);
}, 60_000);
