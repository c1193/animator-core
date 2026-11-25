// What `anim deck present` gives a presenter on a narrated deck, verified in a real browser. Setup: a staged copy of
// the narrated fixture, its clips made by narrate with the fake voice (tones: no key, no cost), the deck built and
// served by presentDeck on a random port, and headless Chrome launched with an autoplay policy that needs no user
// activation, pointed at http://127.0.0.1:<port>/.
// Each test reads two independent records: the trace the modes keep (window.__presenter.trace), and the counters of
// PROBE below, which wraps HTMLMediaElement.play before any deck script runs.
// Covered: a takeover mid-clip and its resume; rapid presses while narrating; a reload during a clip; an AUTO run over
// the main slides; and a clip whose words changed after the build, refused until the deck is rebuilt.
// With --disable-audio-output Chrome plays into a null device that keeps wall-clock pace, so each clip lasts its full
// length and the file takes about 50 s. As its assertions depend on wall time, the file is opt-in: ANIMTOOL_E2E=1 (set
// it for the check before a merge). Without the flag all five tests report as skipped; nothing is staged or launched.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import puppeteer, { type Browser, type KeyInput, type Page } from "puppeteer-core";
import { narrate, type NarrateOptions } from "../../src/deck/narration/narrate.ts";
import type { Presenter } from "../../src/deck/narration/runtime/index.ts";
import type { Status, Trace } from "../../src/deck/narration/runtime/modes.ts";
import { presentDeck, type Presenting } from "../../src/deck/serve.ts";
import { hyperframesBrowserPath } from "../../src/render/hyperframes.ts";
import { createFakeProvider } from "../../src/tts/fake.ts";
import { stageNarrated, type Staged } from "./narration/stage.ts";

const E2E = process.env.ANIMTOOL_E2E === "1";
/** The fixture's main slides, hold by hold, as the modes name them. */
const MAIN = ["welcome/1", "rota/1", "rota/2", "rota/3", "booking/1", "booking/2", "thanks/1"];
/**
 * How far past a cue's waiting point the clip may be when that cue's block has been said: the modes read the clip's
 * time every 50 ms, and a pause takes a moment to bite.
 */
const CUE_SLACK = 0.15;
/** How far ahead of its arrive point a cue block may be seen to begin: the trace takes the clip's time a moment later. */
const ARRIVE_SLACK = 0.05;
/** The modes' quiet before a resumed sentence (modes.ts LEAD_IN_MS), less some slack for the timers. */
const LEAD_IN_MIN_MS = 450;

interface DeckState { slide: number; hold: number; playing: boolean; id: string; paused: boolean }
interface Probe { plays: number; now: number; most: number; held: { id: string; t: number }[] }
type W = Window & {
  __deck: {
    ready: Promise<void>;
    state(): DeckState;
    time(): number;
    on(fn: (e: { type: string; action?: string }) => void): () => void;
  };
  __presenter: Presenter;
  __probe: Probe;
  __sounding(): { src: string; t: number }[];
  __moves: string[];
};

/**
 * Installed with evaluateOnNewDocument, so it runs before the deck. It wraps HTMLMediaElement.prototype.play to keep
 * every <audio> ever started (`plays` counts the calls) and, every 20 ms, records how many of them are audible now
 * (`now`), the highest such count (`most`), and each moment the deck's in-flight step turns paused (`held`).
 */
const PROBE = () => {
  const w = window as unknown as W;
  const els = new Set<HTMLAudioElement>();
  const probe: Probe = { plays: 0, now: 0, most: 0, held: [] };
  w.__probe = probe;
  const sounding = (e: HTMLAudioElement) => !e.paused && !e.ended && e.volume > 0;
  w.__sounding = () => [...els].filter(sounding).map((e) => ({ src: e.src, t: e.currentTime }));
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (this instanceof HTMLAudioElement) {
      els.add(this);
      probe.plays++;
    }
    return play.call(this);
  };
  let holding = false;
  setInterval(() => {
    let n = 0;
    for (const e of els) {
      if (sounding(e)) n++;
      else if (!e.getAttribute("src")) els.delete(e);
    }
    probe.now = n;
    probe.most = Math.max(probe.most, n);
    const d = w.__deck;
    if (!d) return;
    const s = d.state();
    const held = s.playing && s.paused;
    if (held && !holding) probe.held.push({ id: s.id, t: d.time() });
    holding = held;
  }, 20);
};

let staged: Staged | undefined;
let work: string | undefined;
let present: Presenting | undefined;
let browser: Browser | undefined;

/** narrate on a staged deck with the fake voice, a fetch that throws and an empty key folder: nothing can be sent. */
async function voice(deck: string, opts: NarrateOptions = {}): Promise<void> {
  const out: string[] = [];
  const code = await narrate(deck, opts, {
    out: (l) => out.push(l), err: (l) => out.push(l), provider: createFakeProvider(), credentialDir: join(work!, "no-keys"),
    fetch: (() => { throw new Error("no request leaves a test"); }) as unknown as typeof fetch,
  });
  if (code !== 0) throw new Error(`narrate exited ${code}:\n${out.join("\n")}`);
}

const base = (p: Presenting) => `http://127.0.0.1:${p.server.port}/`;

beforeAll(async () => {
  if (!E2E) return;
  work = mkdtempSync(join(tmpdir(), "deck-e2e-narration-"));
  mkdirSync(join(work, "no-keys"));
  staged = await stageNarrated();
  await voice(staged.deck);
  present = await presentDeck(staged.deck, { port: 0 });
  browser = await puppeteer.launch({
    executablePath: await hyperframesBrowserPath(), headless: true,
    args: ["--autoplay-policy=no-user-gesture-required", "--disable-audio-output"],
  });
}, 120_000);
afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await present?.stop();
  staged?.dispose();
  if (work) rmSync(work, { recursive: true, force: true });
});

interface Tab { page: Page; problems: string[]; close(): Promise<void> }

/** Awaits the deck's first frame and the narration's attach. */
async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => !!(window as unknown as W).__deck && !!(window as unknown as W).__presenter, { timeout: 30_000, polling: 50 });
  await page.evaluate(() => (window as unknown as W).__deck.ready);
}

/**
 * A new page on `url` (the deck at a hash) with the probe in place. `problems` collects page errors, console errors,
 * answers of 400 and over and failed requests, except a clip's request that Chrome cancels itself (net::ERR_ABORTED on
 * media: a clip cut short, a reload, a preload let go).
 */
async function open(url: string): Promise<Tab> {
  const page = await browser!.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e: unknown) => problems.push(`page error: ${e instanceof Error ? e.message : String(e)}`));
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console error: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "?";
    if (r.resourceType() === "media" && why === "net::ERR_ABORTED") return;
    problems.push(`request failed: ${r.url()} (${why})`);
  });
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(PROBE);
  await page.goto(url, { waitUntil: "load" });
  await ready(page);
  return { page, problems, close: () => page.close().catch(() => undefined) };
}

/** Runs `fn` on a fresh page at `url`, then checks that the page reported no problem; the page is closed either way. */
async function withTab(url: string, fn: (page: Page) => Promise<void>): Promise<void> {
  const tab = await open(url);
  try {
    await fn(tab.page);
    expect(tab.problems).toEqual([]);
  } finally {
    await tab.close();
  }
}

const status = (page: Page) => page.evaluate(() => (window as unknown as W).__presenter.modes.status() as Status);
const pos = (page: Page) => page.evaluate(() => (window as unknown as W).__deck.state());
const probe = (page: Page) => page.evaluate(() => (window as unknown as W).__probe);
const sounding = (page: Page) => page.evaluate(() => (window as unknown as W).__sounding());
/** The modes' log since the last drain, emptied. */
const drain = (page: Page) => page.evaluate(() => (window as unknown as W).__presenter.trace.splice(0) as Trace[]);
const press = (page: Page, key: KeyInput) => page.keyboard.press(key);

/** Polls `fn` until it gives true or `ms` have passed; its last answer. */
async function until(fn: () => Promise<boolean>, ms: number, step = 50): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await Bun.sleep(step);
  }
  return fn();
}

/** Presses n and waits for the NARRATE mode; on a fresh page the manifest has to load before the mode switches. */
async function narrateOn(page: Page): Promise<void> {
  await press(page, "n");
  expect(await until(async () => (await status(page)).mode === "NARRATE", 5000)).toBe(true);
}

/** One block of a hold's narration as the log tells it: clip seconds when it began and when it was said, and how. */
interface Block { key: string; t?: number; endT?: number; result?: string }
/** One hold of a run as the log tells it. */
interface Hold { key: string; covered: boolean; silent: boolean; blocks: Block[]; pauses: string[] }

/** The holds the modes ran, in order, read from their log. */
function holdsOf(trace: Trace[]): Hold[] {
  const holds: Hold[] = [];
  let cur: Hold | undefined;
  for (const e of trace) {
    if (e.what === "run" || e.what === "covered") {
      // a "covered" entry followed by a "run" of the same key is one hold: keep the run
      if (cur?.covered && e.what === "run" && cur.key === e.key) holds.pop();
      cur = { key: e.key!, covered: e.what === "covered", silent: false, blocks: [], pauses: [] };
      holds.push(cur);
    } else if (!cur) continue;
    else if (e.what === "missing" || e.what === "stale") cur.silent = true;
    else if (e.what === "speak") cur.blocks.push({ key: e.key!, ...(e.t === undefined ? {} : { t: e.t }) });
    else if (e.what === "said") {
      const b = [...cur.blocks].reverse().find((x) => x.key === e.key);
      if (b) {
        b.result = e.detail?.split(" ")[0];
        if (e.t !== undefined) b.endT = e.t;
      }
    } else if (e.what === "pause") cur.pauses.push(e.key ?? "");
  }
  return holds;
}

test.skipIf(!E2E)("takeover and resume: x during the second sentence goes MANUAL; r replays that sentence of the same hold after 0.5 s of silence", () =>
  withTab(`${base(present!)}#welcome/1`, async (page) => {
    await narrateOn(page);
    await press(page, "n");
    // welcome/1 has two sentences: cut it once the second has begun
    expect(await until(async () => {
      const s = (await status(page)).speaking;
      return s?.key === "welcome/1" && s.sentence >= 1;
    }, 10_000)).toBe(true);
    await press(page, "x");
    const cut = await status(page);
    expect([cut.mode, cut.cutAt?.key, cut.cutAt?.sentence]).toEqual(["MANUAL", "welcome/1", 1]);
    // the takeover fades the clip out over 150 ms
    expect(await until(async () => (await probe(page)).now === 0, 400, 20)).toBe(true);
    await Bun.sleep(500);
    const before = await pos(page);
    await drain(page);
    await press(page, "r");
    await Bun.sleep(250);
    expect((await probe(page)).now).toBe(0);
    expect(await until(async () => (await sounding(page)).length === 1, 3000, 20)).toBe(true);
    const back = await status(page);
    const el = (await sounding(page))[0]!;
    const clip = await page.evaluate(() => {
      const c = (window as unknown as W).__presenter.narration.clip("welcome/1")!;
      return { file: c.file, start: c.sentences[1]!.t };
    });
    expect([back.mode, back.speaking?.key, back.speaking?.sentence]).toEqual(["NARRATE", "welcome/1", 1]);
    expect(el.src.endsWith(`/voice/${clip.file}`)).toBe(true);
    expect(el.t).toBeGreaterThanOrEqual(clip.start - 0.05);
    expect(el.t).toBeLessThan(clip.start + 0.6);
    // the lead-in, timed by the page: from the resume to the first sound
    const log = await drain(page);
    const resumed = log.find((e) => e.what === "resume");
    const spoke = log.find((e) => e.what === "speak");
    expect([resumed?.key, resumed?.detail, spoke?.key, spoke?.detail]).toEqual(["welcome/1", "sentence 2", "welcome/1", "from sentence 2"]);
    expect(spoke!.at - resumed!.at).toBeGreaterThanOrEqual(LEAD_IN_MIN_MS);
    expect(await pos(page)).toEqual(before);
  }), 60_000);

test.skipIf(!E2E)("rapid presses in NARRATE (play, then finish or jump within 400 ms): audio never overlaps and the landing hold gets its clip", () =>
  withTab(`${base(present!)}#rota/1`, async (page) => {
    await narrateOn(page);
    await drain(page);
    // the presses are timed by the page's own timers: the rapid window is 400 ms, so 300 ms apart must hold
    await page.evaluate(() => new Promise<void>((done) => {
      const w = window as unknown as W;
      w.__probe.most = 0;
      w.__moves = [];
      w.__deck.on((e) => {
        if (e.type === "move" && e.action !== undefined) w.__moves.push(e.action);
      });
      const right = () => dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true, cancelable: true }));
      right();
      setTimeout(right, 300);
      setTimeout(() => {
        right();
        done();
      }, 600);
    }));
    // rota/1 → rota/2 (played), then finished and jumped, or jumped at once: either way the deck lands on rota/3
    const log: Trace[] = [];
    expect(await until(async () => {
      log.push(...(await drain(page)));
      return log.some((e) => e.what === "said" && e.key === "rota/3");
    }, 10_000)).toBe(true);
    const moves = await page.evaluate(() => (window as unknown as W).__moves);
    expect(moves).toContain("jump");
    expect(await pos(page)).toEqual({ slide: 1, hold: 2, playing: false, id: "rota", paused: false });
    const spoken = log.filter((e) => e.what === "speak").map((e) => e.key);
    expect(spoken.at(-1)).toBe("rota/3");
    expect(log.filter((e) => e.what === "said").map((e) => `${e.key} ${e.detail?.split(" ")[0]}`).at(-1)).toBe("rota/3 ended");
    expect((await probe(page)).most).toBe(1);
    expect((await status(page)).mode).toBe("NARRATE");
  }), 60_000);

test.skipIf(!E2E)("page reload during a clip: the fresh page starts in MANUAL and plays nothing on its own", () =>
  withTab(`${base(present!)}#rota/2`, async (page) => {
    await narrateOn(page);
    await press(page, "n");
    expect(await until(async () => (await status(page)).speaking?.key === "rota/2", 5000)).toBe(true);
    await Bun.sleep(1000);
    // rota/2 is about 4 s long: still sounding when the page goes
    expect([(await status(page)).speaking?.key, (await probe(page)).now]).toEqual(["rota/2", 1]);
    await page.reload({ waitUntil: "load" });
    await ready(page);
    await Bun.sleep(2500);
    const s = await status(page);
    expect([(await probe(page)).plays, s.mode, s.speaking]).toEqual([0, "MANUAL", null]);
  }), 60_000);

test.skipIf(!E2E)("AUTO run over the main slides: holds voiced in deck order with no overlap, each cue block begun once its caption is up and the clip paused for it, NARRATE at the end", () =>
  withTab(`${base(present!)}#welcome/1`, async (page) => {
    const lost = await page.evaluate(async () => {
      await (window as unknown as W).__presenter.narration.ready();
      return (window as unknown as W).__presenter.lostCues();
    });
    expect(lost).toEqual([]);
    // where the clip must wait for each caption's block, and which caption each block of the demo hold belongs to
    const points = await page.evaluate(() => (window as unknown as W).__presenter.cues("booking"));
    const cueOf = await page.evaluate(() => {
      const n = (window as unknown as W).__presenter.narration;
      return Object.fromEntries(n.keys().filter((k) => k.startsWith("booking/2/")).map((k) => [k, n.clip(k)!.cue ?? null]));
    });
    expect(cueOf).toEqual({ "booking/2/0": null, "booking/2/1": "Pick a free slot", "booking/2/2": "The board shows it at once" });
    expect(points["Pick a free slot"]!.late).toBeNumber();

    await narrateOn(page);
    await drain(page);
    await page.evaluate(() => {
      const p = (window as unknown as W).__probe;
      p.most = 0;
      p.held.length = 0;
    });
    // the second n voices the opening hold; a then switches to AUTO
    await press(page, "n");
    await Bun.sleep(200);
    await press(page, "a");
    expect(await until(async () => (await status(page)).mode === "AUTO", 2000)).toBe(true);
    // AUTO ends by switching to NARRATE after the final main hold
    const over = await until(() => page.evaluate(() => {
      const p = (window as unknown as W).__presenter;
      return p.modes.status().mode === "NARRATE" && p.trace.some((e) => e.what === "done" && e.key === "thanks/1");
    }), 90_000, 250);
    const trace = await drain(page);
    expect(over).toBe(true);

    const holds = holdsOf(trace);
    expect(holds.map((h) => h.key)).toEqual(MAIN);
    expect(holds.filter((h) => h.covered || h.silent).map((h) => h.key)).toEqual([]);
    expect(holds.flatMap((h) => h.blocks.filter((b) => b.result !== "ended").map((b) => `${b.key} ${b.result}`))).toEqual([]);
    const demo = holds.find((h) => h.key === "booking/2")!;
    expect(demo.blocks.map((b) => b.key)).toEqual(["booking/2/0", "booking/2/1", "booking/2/2"]);
    // every cue block must end while the clip is still at or before that cue's `late` time (plus the slack)
    const ranPast = demo.blocks.flatMap((b) => {
      const late = cueOf[b.key] ? points[cueOf[b.key]!]?.late : undefined;
      if (late === undefined || (b.endT !== undefined && b.endT <= late + CUE_SLACK)) return [];
      return [`${b.key} said at clip ${b.endT ?? "end"} s, its cue waits at ${late} s`];
    });
    expect(ranPast).toEqual([]);
    // and none begins before its caption and spotlight are fully on screen: the clip time at its start is at least its
    // arrive point (a block begun after the clip settled has no time, and the clip is then at its end, past them all)
    const early = demo.blocks.flatMap((b) => {
      const arrive = cueOf[b.key] ? points[cueOf[b.key]!]?.arrive : undefined;
      if (arrive === undefined || b.t === undefined || b.t >= arrive - ARRIVE_SLACK) return [];
      return [`${b.key} began at clip ${b.t} s, its caption is fully up at ${arrive} s`];
    });
    expect(early).toEqual([]);
    // the second caption's block begins with the clip still playing, its time taken: the rule above was tried on it
    expect(demo.blocks.find((b) => b.key === "booking/2/2")?.t).toBeNumber();
    // the lead takes about 1.6 s and the first caption's block 1.5 s more, so the clip, playing on at 1x, would pass
    // that block's waiting point (2.9 s) before the block is said: it is held for it, in the modes' log and the probe
    expect(demo.pauses).toContain("booking/2/1");
    const p = await probe(page);
    expect(p.held.filter((x) => x.id === "booking").length).toBeGreaterThanOrEqual(1);
    expect(p.most).toBe(1);
    const end = await status(page);
    expect([end.mode, end.note, (await pos(page)).id]).toEqual(["NARRATE", "back to NARRATE: the last main slide", "thanks"]);
  }), 150_000);

test.skipIf(!E2E)("stale rule: a hold voiced again after the build is silent and named stale until the deck is built again", async () => {
  // a copy of its own, already voiced, since this test changes the script and the audio
  const dir = join(work!, "stale");
  cpSync(staged!.dir, dir, { recursive: true, filter: (src) => basename(src) !== "out" });
  const deck = join(dir, "deck.yaml");
  const notes = join(dir, "notes.th.yaml");
  let p: Presenting | undefined = await presentDeck(deck, { port: 0 });
  try {
    await withTab(`${base(p)}#rota/2`, async (page) => {
      // one Hold line changed after the build, and that slide voiced again
      const before = readFileSync(notes, "utf8");
      const after = before.replace("[warm] ไม่มีใครติดช่วงแดดแรง", "[warm] จะได้ไม่มีใครติดช่วงแดดแรง");
      expect(after).not.toBe(before);
      writeFileSync(notes, after);
      await voice(deck, { slides: ["rota"] });
      await page.reload({ waitUntil: "load" });
      await ready(page);
      await narrateOn(page);
      await drain(page);
      await press(page, "n");
      expect(await until(async () => (await status(page)).stale.length > 0, 3000)).toBe(true);
      const s = await status(page);
      expect([s.stale, s.speaking]).toEqual([["rota/2"], null]);
      expect(s.note.startsWith("stale audio for rota/2")).toBe(true);
      await Bun.sleep(500);
      expect((await probe(page)).plays).toBe(0);
      const holds = holdsOf(await drain(page));
      expect(holds.map((h) => [h.key, h.silent, h.blocks.length])).toEqual([["rota/2", true, 0]]);
      // the slide's other holds kept their words, so they still play
      await press(page, "ArrowRight");
      expect(await until(async () => (await status(page)).speaking?.key === "rota/3", 5000)).toBe(true);
      expect((await status(page)).stale).toEqual([]);
    });
    await p.stop();
    p = undefined;
    // a fresh present builds the deck again: the hold plays
    p = await presentDeck(deck, { port: 0 });
    await withTab(`${base(p)}#rota/2`, async (page) => {
      await narrateOn(page);
      await press(page, "n");
      expect(await until(async () => (await status(page)).speaking?.key === "rota/2", 5000)).toBe(true);
      const s = await status(page);
      expect([s.stale, s.note]).toEqual([[], ""]);
      expect((await probe(page)).plays).toBe(1);
    });
  } finally {
    await p?.stop();
  }
}, 120_000);
