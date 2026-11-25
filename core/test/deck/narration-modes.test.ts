// The narration modes (core/src/deck/narration/runtime/modes.ts) on a fake deck, with the real player on fake audio
// elements and a fake clock (./narration/fakes.ts): which hold is said and when, AUTO's presses, a demo clip held at
// its cues, takeover and resume, the keys, stale clips, and a page that has no narration to load.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { createModes, cuePoints, LOCKED, NEEDS_SERVER, NO_CLIPS, type Modes, type SlideInfo, type Trace } from "../../src/deck/narration/runtime/modes.ts";
import { createMaster, createNarration, type Narration } from "../../src/deck/narration/runtime/player.ts";
import type { Manifest } from "../../src/deck/narration/script.ts";
import type { Pos } from "../../src/deck/runtime/nav.ts";
import type { Mark, VideoRef } from "../../src/deck/runtime/types.ts";
import { FakeAudio, fakeClock, fakeDeck, manifestOf, type FakeClock, type FakeDeck } from "./narration/fakes.ts";
import { CLIP_SECONDS, NARRATED } from "./narration/stage.ts";

const box = { x: 0, y: 0, w: 100, h: 100 };
const video: VideoRef = { url: "media/x.mp4", w: 1920, h: 1080, duration: 6, fps: 30, source: { w: 1920, h: 1080 } };
const END = 179.5 / 30;
/** A demo clip's marks after the build: a hold on the first frame, then three captions, the last one on the final frame (a hold). */
const marks: Mark[] = [
  { t: 0.5 / 30, hold: true },
  { t: 1.5 / 30, spot: box, caption: "A" },
  { t: 60.5 / 30, spot: null, caption: null },
  { t: 90.5 / 30, spot: { ...box, x: 200 }, caption: "B" },
  { t: END, spot: { ...box, x: 400 }, caption: "C", hold: true },
];
const SLIDES: SlideInfo[] = [
  { id: "open", layout: "scene", appendix: false, params: {} },
  { id: "steps", layout: "timeline", appendix: false, params: {} },
  { id: "demo", layout: "video", appendix: false, params: { video, marks } },
  { id: "gap", layout: "bullets", appendix: false, params: {} },
  { id: "close", layout: "end", appendix: false, params: {} },
  { id: "spare", layout: "bullets", appendix: true, params: {} },
];
const HOLDS = [2, 3, 2, 1, 1, 1];
const { manifest, lengths, sent } = manifestOf({
  "open/1": { len: 2, sentences: 2 },
  "open/2": { len: 2 },
  "steps/1": { len: 2 },
  "steps/2": { len: 3, sentences: 3 },
  "steps/3": { len: 2 },
  "demo/1": { len: 2 },
  "demo/2/0": { len: 1 },
  "demo/2/1": { len: 3, cue: "A", sentences: 2 },
  "demo/2/2": { len: 1, cue: "B" },
  "demo/2/3": { len: 1, cue: "C" },
  "close/1": { len: 1 },
  "spare/1": { len: 1 },
});

let clock: FakeClock;
let d: FakeDeck;
let n: Narration;
let m: Modes;
let trace: Trace[];

function setup(o: { load?: (() => Promise<unknown>) | null; sent?: Record<string, string> } = {}): void {
  clock = fakeClock();
  FakeAudio.all = [];
  FakeAudio.refuse = null;
  d = fakeDeck(SLIDES.map((s, i) => ({ id: s.id, holds: HOLDS[i]!, appendix: s.appendix })));
  n = createNarration({
    load: o.load === undefined ? () => Promise.resolve(manifest) : (o.load as (() => Promise<Manifest>) | null),
    base: "/voice/", audio: () => new FakeAudio(clock, lengths), timers: clock, master: createMaster(null), sent: o.sent ?? sent,
  });
  trace = [];
  m = createModes({ h: d, slides: SLIDES, narration: n, timers: clock, trace: (e) => trace.push(e) });
}

/** A press that plays to `to` (or jumps or finishes), with the events the player sends for it. */
function go(to: Pos, o: { source?: "key" | "api"; action?: "play" | "jump" | "finish" } = {}): void {
  const action = o.action ?? "play";
  d.events({ type: "move", from: { slide: d.pos.slide, hold: d.pos.hold }, to, action, source: o.source ?? "key" });
  if (action === "play") d.events({ type: "play", to });
}
const settle = () => d.events({ type: "settled", pos: { slide: d.pos.slide, hold: d.pos.hold } });
/** The clips heard now, by file name. */
const sounding = () => FakeAudio.sounding().map((a) => a.src.split("/").pop()!.replace(".mp3", ""));
/** Moves the clock on in `step` ms slices; returns the most clips heard at the same moment. */
async function run(ms: number, step = 10): Promise<number> {
  let most = 0;
  for (let t = 0; t < ms; t += step) {
    await clock.advance(step);
    most = Math.max(most, FakeAudio.sounding().length);
  }
  return most;
}
/** Puts the deck at `pos`, settled, before a test's own presses. */
function at(slide: number, hold: number): void {
  d.pos = { slide, hold, playing: false };
}
const advances = () => d.calls.filter((c) => c === "advance").length;
/** Presses n, as a presenter turns narration on (the manifest then loads). */
async function narrate(): Promise<void> {
  expect(d.press("n")).toBe(true);
  await clock.advance(1);
  expect(m.mode()).toBe("NARRATE");
}

beforeEach(() => setup());
afterEach(() => m.dispose());

describe("cue points", () => {
  test("a block may start once spotlight and caption have landed; the clip is held ahead of the next change", () => {
    const c = cuePoints(marks, video);
    // A arrives at its mark (0.05) + the spot's 0.45 s move (longer than the caption's 0.3 s fade) + 0.05 s of pad
    expect(c.get("A")!.arrive).toBeCloseTo(1.5 / 30 + 0.45 + 0.05, 3);
    // A's hold point: the next change, the clear at 60.5/30 = 2.02, less 0.6
    expect(c.get("A")!.late).toBeCloseTo(60.5 / 30 - 0.6, 3);
    expect(c.get("B")!.arrive).toBeCloseTo(90.5 / 30 + 0.45 + 0.05, 3);
    // B's hold point: C's spot move starts 0.45 s before the last frame, END - 0.45, less 0.6
    expect(c.get("B")!.late).toBeCloseTo(END - 0.45 - 0.6, 3);
    // C's mark is the last frame and nothing follows it: an arrive point, no hold point
    expect(c.get("C")!.arrive).toBeCloseTo(END, 3);
    expect(c.get("C")!.late).toBeUndefined();
  });

  test("the fixture's clip and some made-up ones: a clip is held after its cue lands and before the next mark", () => {
    const raw = parse(readFileSync(join(NARRATED, "deck.yaml"), "utf8")) as { slides: { id: string; marks?: Mark[] }[] };
    const booking = raw.slides.find((s) => s.id === "booking")!.marks!;
    /** captions `every` seconds apart from 0.5 s, with a spot or not */
    const evenly = (every: number, spot: boolean): Mark[] => [
      { t: 0, hold: true },
      ...[0, 1, 2, 3].map((i) => ({ t: 0.5 + i * every, caption: `c${i}`, ...(spot ? { spot: { ...box, x: 100 * i } } : {}) })),
    ];
    const lists: [string, Mark[], number][] = [
      ["booking", booking, CLIP_SECONDS],
      ["three captions", marks, 6],
      ["1.2 s apart, spots", evenly(1.2, true), 6],
      ["1.2 s apart, captions only", evenly(1.2, false), 6],
      ["2 s apart, spots", evenly(2, true), 8],
    ];
    let checked = 0;
    for (const [name, list, duration] of lists) {
      const sorted = [...list].sort((a, b) => a.t - b.t);
      const pts = cuePoints(list, { ...video, duration });
      for (const [cue, p] of pts) {
        if (p.late === undefined) continue;
        checked++;
        const mark = sorted.findIndex((x) => x.caption === cue);
        const next = sorted.slice(mark + 1).find((x) => x.t > sorted[mark]!.t + 1e-6)!;
        expect(p.late, `${name} ${cue}`).toBeGreaterThan(p.arrive);
        expect(p.late, `${name} ${cue}`).toBeLessThan(next.t);
      }
    }
    // the fixture's first caption is held for, so the loop above is never empty
    expect(cuePoints(booking, { ...video, duration: CLIP_SECONDS }).get("Pick a free slot")?.late).toBeDefined();
    expect(checked).toBeGreaterThan(5);
  });
});

describe("MANUAL", () => {
  test("the starting mode: nothing is said, and x, Escape and r are left to the deck", async () => {
    expect(m.mode()).toBe("MANUAL");
    go({ slide: 0, hold: 1 });
    await run(200);
    settle();
    expect(sounding()).toEqual([]);
    expect(d.press("x")).toBe(false);
    expect(d.press("Escape")).toBe(false);
    expect(d.press("r")).toBe(false);
  });
});

describe("NARRATE", () => {
  test("n from MANUAL leaves the hold on screen unsaid; the next press is said", async () => {
    at(1, 0);
    await narrate();
    await run(100);
    expect(sounding()).toEqual([]);
    go({ slide: 1, hold: 1 });
    await clock.advance(5);
    expect(sounding()).toEqual(["steps-2"]);
    expect(m.status().speaking).toMatchObject({ key: "steps/2", sentence: 0, sentences: ["steps/2 s0", "steps/2 s1", "steps/2 s2"] });
  });

  test("n again in silence says the hold on screen from the top; n while a clip plays changes nothing", async () => {
    at(1, 1);
    await narrate();
    expect(d.press("n")).toBe(true);
    await clock.advance(5);
    expect(sounding()).toEqual(["steps-2"]);
    await clock.advance(1500);
    const a = FakeAudio.sounding()[0]!;
    expect(d.press("n")).toBe(true);
    await run(100);
    expect(FakeAudio.sounding()).toEqual([a]);
    expect(a.currentTime).toBeGreaterThan(1.5);
  });

  test("a jump is said once the deck has settled on it", async () => {
    at(1, 2);
    await narrate();
    go({ slide: 0, hold: 0 }, { action: "jump" });
    await clock.advance(5);
    expect(sounding()).toEqual([]);
    settle();
    await clock.advance(5);
    expect(sounding()).toEqual(["open-1"]);
  });

  test("two presses 300 ms apart, a play then a quick jump: only one clip at a time, and the last hold's is the one left", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    let most = await run(300);
    go({ slide: 1, hold: 2 }, { action: "jump" });
    most = Math.max(most, await run(20));
    settle();
    most = Math.max(most, await run(500));
    expect(most).toBe(1);
    expect(sounding()).toEqual(["steps-3"]);
  });

  test("a press that only finishes the play under way leaves its clip playing", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(300);
    const a = FakeAudio.sounding()[0]!;
    go({ slide: 1, hold: 1 }, { action: "finish" });
    settle();
    await run(500);
    expect(FakeAudio.sounding()).toEqual([a]);
  });

  test("n pressed after a step's move but before its play: the play does not start that hold over", async () => {
    at(1, 0);
    await narrate();
    d.events({ type: "move", from: { slide: 1, hold: 0 }, to: { slide: 1, hold: 1 }, action: "play", source: "key" });
    d.press("n");
    await clock.advance(300);
    const a = FakeAudio.sounding()[0]!;
    d.events({ type: "play", to: { slide: 1, hold: 1 } });
    await run(200);
    expect(FakeAudio.sounding()).toEqual([a]);
    expect(a.currentTime).toBeGreaterThan(0.4);
  });

  test("a move that went nowhere changes nothing", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(300);
    const a = FakeAudio.sounding()[0]!;
    d.events({ type: "move", from: { slide: 1, hold: 1 }, to: { slide: 1, hold: 1 }, action: "none", source: "key" });
    await run(200);
    expect(FakeAudio.sounding()).toEqual([a]);
  });

  test("a hold with no clip is silent with a note, and nothing throws", async () => {
    at(2, 1);
    await narrate();
    go({ slide: 3, hold: 0 });
    await clock.advance(5);
    expect(sounding()).toEqual([]);
    expect(m.status().note).toBe("no clip for gap/1");
  });
});

/** advance() moves the deck as a next press does and settles it `ms` later (a video slide's clip is not played out). */
function autoDeck(ms = 300): void {
  d.advance = () => {
    d.calls.push("advance");
    const p = d.pos;
    const to = p.hold + 1 < HOLDS[p.slide]! ? { slide: p.slide, hold: p.hold + 1 } : { slide: p.slide + 1, hold: 0 };
    go(to, { source: "api" });
    clock.setTimeout(settle, ms);
    return Promise.resolve();
  };
}

describe("AUTO", () => {
  test("a from MANUAL leaves the hold on screen unsaid and presses next after 0.5 s", async () => {
    at(0, 0);
    expect(d.press("a")).toBe(true);
    await clock.advance(1);
    expect(m.mode()).toBe("AUTO");
    await clock.advance(450);
    expect(advances()).toBe(0);
    expect(sounding()).toEqual([]);
    await clock.advance(100);
    expect(advances()).toBe(1);
  });

  test("once the clip has ended and the deck has settled: 0.6 s to the next hold, 1.0 s to the next slide", async () => {
    at(0, 0);
    await narrate();
    expect(d.press("a")).toBe(true);
    go({ slide: 0, hold: 1 }, { source: "api" });
    await clock.advance(200);
    settle();
    await clock.advance(1790); // open/2 lasts 2 s
    expect(sounding()).toEqual(["open-2"]);
    await clock.advance(20);
    expect(sounding()).toEqual([]);
    await clock.advance(950);
    expect(advances()).toBe(0);
    await clock.advance(100);
    expect(advances()).toBe(1);
    go({ slide: 1, hold: 0 }, { source: "api" });
    settle();
    await clock.advance(2010);
    await clock.advance(550);
    expect(advances()).toBe(1);
    await clock.advance(100);
    expect(advances()).toBe(2);
  });

  test("AUTO waits for a deck that has not settled", async () => {
    at(1, 0);
    await narrate();
    d.press("a");
    go({ slide: 1, hold: 1 }, { source: "api" });
    await clock.advance(5000);
    expect(advances()).toBe(0);
    settle();
    await clock.advance(650);
    expect(advances()).toBe(1);
  });

  test("goes on alone to the last main slide and then hands back to NARRATE; a hold with no clip takes 1.5 s", async () => {
    autoDeck();
    at(0, 0);
    d.press("a");
    await clock.advance(1);
    const seen: string[] = [];
    n.on((p) => { if (p && seen.at(-1) !== p.key) seen.push(p.key); });
    await clock.advance(200_000);
    expect(seen).toEqual(["open/2", "steps/1", "steps/2", "steps/3", "demo/1", "demo/2/0", "demo/2/1", "demo/2/2", "demo/2/3", "close/1"]);
    expect(m.mode()).toBe("NARRATE");
    expect(d.pos).toMatchObject({ slide: 4, hold: 0 });
    expect(m.status().note).toMatch(/last main slide/);
    const gap = trace.filter((e) => e.what === "missing" && e.key === "gap/1");
    expect(gap).toHaveLength(1);
    const left = trace.find((e) => e.what === "advance" && e.key === "gap/1")!;
    expect(left.at - gap[0]!.at).toBeGreaterThanOrEqual(1500 + 1000);
  });

  test("a key that moves the deck turns AUTO into NARRATE, and the hold it lands on is still said", async () => {
    at(1, 0);
    await narrate();
    d.press("a");
    go({ slide: 1, hold: 1 }, { source: "key" });
    await clock.advance(5);
    expect(m.mode()).toBe("NARRATE");
    expect(sounding()).toEqual(["steps-2"]);
    expect(m.status().previous).toBe("MANUAL");
  });

  test("a blanked screen or the open overview stops AUTO's presses and hands back to NARRATE", async () => {
    for (const which of ["blank", "overview"] as const) {
      m.dispose();
      setup();
      at(1, 0);
      d.press("a");
      await clock.advance(1);
      d[which] = true;
      await clock.advance(2000);
      expect(advances()).toBe(0);
      expect(m.mode()).toBe("NARRATE");
      expect(m.status().note).toMatch(which === "blank" ? /blank/ : /overview/);
    }
  });

  test("n, then a in the middle of the clip: the clip plays on and AUTO presses next after it ends", async () => {
    at(1, 1);
    await narrate();
    d.press("n");
    await clock.advance(1000);
    const a = FakeAudio.sounding()[0]!;
    d.press("a");
    await run(1500);
    expect(a.paused).toBe(false);
    expect(advances()).toBe(0);
    await clock.advance(600 + 700);
    expect(advances()).toBe(1);
  });

  test("on an appendix slide AUTO makes no press and hands back to NARRATE", async () => {
    at(5, 0);
    d.press("a");
    await clock.advance(1000);
    expect(advances()).toBe(0);
    expect(m.mode()).toBe("NARRATE");
  });
});

describe("demo clips (holds on a video slide)", () => {
  /** Plays into the demo's second hold; the clip's time runs with the clock except while it is held (d.held). */
  function playClip(): () => void {
    at(2, 0);
    go({ slide: 2, hold: 1 }, { source: "api" });
    d.t = 0.5 / 30;
    const id = clock.setInterval(() => {
      if (!d.pos.playing || d.held) return;
      d.t = Math.min(END, d.t + 0.01);
      if (d.t >= END) settle();
    }, 10);
    return () => clock.clearInterval(id);
  }
  const pauses = () => d.calls.filter((c) => c.startsWith("pause"));
  const pts = cuePoints(marks, video);

  test("the lead at the press, each block once its caption is on screen, the clip held ahead of a change while a block plays", async () => {
    at(2, 0);
    await narrate();
    const stopClip = playClip();
    await clock.advance(5);
    expect(sounding()).toEqual(["demo-2-0"]);
    // lead: 1 s, clip time 0.02 to 1.02; A's arrive point is 0.55 (0.05 + 0.45 + 0.05), behind the clip by then
    await clock.advance(1000);
    expect(sounding()).toEqual(["demo-2-1"]);
    // A: 3 s from clip time 1.02; its hold point is 2.02 - 0.6 = 1.42, which the clip reaches 0.4 s into A
    await clock.advance(1000);
    expect(pauses()).toEqual(["pause(true)"]);
    expect(d.t).toBeGreaterThanOrEqual(pts.get("A")!.late!);
    expect(d.t).toBeLessThan(pts.get("A")!.late! + 0.06);
    await clock.advance(1950);
    expect(pauses()).toEqual(["pause(true)"]);
    await clock.advance(100);
    expect(pauses()).toEqual(["pause(true)", "pause(false)"]);
    // released at 1.42: B's arrive point is 3.02 + 0.5 = 3.52, so B starts 3.52 - 1.42 = 2.1 s later; it lasts 1 s and
    // ends near 4.52, short of its hold point 5.98 - 0.45 - 0.6 = 4.93: no second pause
    await clock.advance(2200);
    expect(sounding()).toEqual(["demo-2-2"]);
    // C waits for the last frame, 5.98 - 1.42 = 4.56 s of clip after the release
    await clock.advance(2500);
    expect(pauses()).toHaveLength(2);
    expect(d.pos.playing).toBe(false);
    expect(sounding()).toEqual(["demo-2-3"]);
    stopClip();
    expect(trace.filter((e) => e.what === "pause").map((e) => e.key)).toEqual(["demo/2/1"]);
  });

  test("a read of the clip time that comes 0.3 s late still holds the clip before the next change begins", async () => {
    const A = pts.get("A")!;
    at(2, 0);
    await narrate();
    go({ slide: 2, hold: 1 }, { source: "api" });
    d.t = 0.5 / 30;
    let late = false;
    clock.setInterval(() => {
      if (!d.pos.playing || d.held) return;
      d.t = Math.min(END, d.t + 0.01);
      // 0.02 s before A's hold point, one step moves the clip 0.3 s, as a read that comes late would see it
      if (!late && d.t >= A.late! - 0.02) {
        late = true;
        d.t += 0.3;
      }
    }, 10);
    while (!d.held && clock.now() < 4000) await clock.advance(10);
    expect(late).toBe(true);
    expect(d.held).toBe(true);
    // the clear of A's spot and caption starts at 60.5/30 = 2.02
    expect(d.t).toBeLessThan(60.5 / 30);
  });

  test("K lets go of the narration's hold: the clip moves on and is not held again for that block", async () => {
    at(2, 0);
    await narrate();
    const stopClip = playClip();
    await clock.advance(2100);
    expect(pauses()).toEqual(["pause(true)"]);
    d.k();
    await clock.advance(300);
    expect(d.t).toBeGreaterThan(pts.get("A")!.late! + 0.25);
    expect(pauses()).toEqual(["pause(true)"]);
    await clock.advance(1000);
    // after K the clip runs on past 1.42 while A plays (clock 1 s to 4 s): no second pause(true) comes
    expect(pauses().filter((p) => p === "pause(true)")).toHaveLength(1);
    stopClip();
  });

  test("a block still playing when the clip reaches the next block's hold point (after K let the first go) is held there", async () => {
    // A is 6 s long here, clock 1 s to 7 s. Held at 1.42, the clip is let go by K at clock 1.8 s and reaches B's hold
    // point 4.93 after 4.93 - 1.42 = 3.51 s more, at clock 5.31 s, with A still playing
    m.dispose();
    const long = manifestOf({ "demo/2/0": { len: 1 }, "demo/2/1": { len: 6, cue: "A" }, "demo/2/2": { len: 1, cue: "B" }, "demo/2/3": { len: 1, cue: "C" } });
    n = createNarration({ load: () => Promise.resolve(long.manifest), base: "/voice/", audio: () => new FakeAudio(clock, long.lengths), timers: clock, master: createMaster(null), sent: long.sent });
    m = createModes({ h: d, slides: SLIDES, narration: n, timers: clock });
    at(2, 0);
    await narrate();
    const stopClip = playClip();
    await clock.advance(1800);
    expect(d.held).toBe(true);
    d.k();
    await clock.advance(3600);
    expect(pauses().filter((p) => p === "pause(true)")).toHaveLength(2);
    expect(d.held).toBe(true);
    expect(d.t).toBeGreaterThanOrEqual(pts.get("B")!.late!);
    expect(d.t).toBeLessThan(pts.get("B")!.late! + 0.06);
    // A ends at clock 7 s; the clip, waiting at 4.93, is past B's arrive point 3.52, so B (1 s) plays at once and the
    // clip stays held until B ends at clock 8 s; C then lands 5.98 - 4.93 = 1.05 s later
    await clock.advance(1700);
    expect(d.held).toBe(true);
    expect(sounding()).toEqual(["demo-2-2"]);
    await clock.advance(1000);
    expect(d.held).toBe(false);
    await clock.advance(1200);
    expect(sounding()).toEqual(["demo-2-3"]);
    stopClip();
  });

  test("a press while the clip plays (finish): the blocks left are said in order on the last frame", async () => {
    at(2, 0);
    await narrate();
    playClip();
    await clock.advance(1200);
    expect(sounding()).toEqual(["demo-2-1"]);
    const a = FakeAudio.sounding()[0]!;
    go({ slide: 2, hold: 1 }, { action: "finish" });
    d.t = END;
    settle();
    await clock.advance(100);
    expect(FakeAudio.sounding()).toEqual([a]);
    const seen: string[] = ["demo/2/1"];
    n.on((p) => { if (p && seen.at(-1) !== p.key) seen.push(p.key); });
    await clock.advance(5000);
    expect(seen).toEqual(["demo/2/1", "demo/2/2", "demo/2/3"]);
  });

  test("r after the clip ran on in MANUAL: the interrupted block again, and no hold at a point the clip has passed", async () => {
    at(2, 0);
    await narrate();
    playClip();
    await clock.advance(1200);
    expect(sounding()).toEqual(["demo-2-1"]);
    d.press("x");
    // x at clip time 1.22, before A's hold point 1.42; 1.6 s of free play then puts the clip at 2.82
    await clock.advance(1600);
    expect(d.t).toBeGreaterThan(2.7);
    d.press("r");
    await clock.advance(600);
    expect(sounding()).toEqual(["demo-2-1"]);
    await clock.advance(200);
    expect(pauses()).toEqual([]);
    // A starts again after the 0.5 s lead-in, near clip time 3.32, and its 3 s would take the clip to 6.32: B's hold
    // point 4.93 lies between, so the clip is held there
    await clock.advance(3000);
    expect(pauses()).toEqual(["pause(true)"]);
    expect(d.t).toBeGreaterThanOrEqual(pts.get("B")!.late!);
  });

  test("a jump to the last frame says every block, in order", async () => {
    at(2, 0);
    await narrate();
    go({ slide: 2, hold: 1 }, { action: "jump" });
    d.t = END;
    const seen: string[] = [];
    n.on((p) => { if (p && seen.at(-1) !== p.key) seen.push(p.key); });
    settle();
    await clock.advance(8000);
    expect(seen).toEqual(["demo/2/0", "demo/2/1", "demo/2/2", "demo/2/3"]);
    expect(d.calls.filter((c) => c.startsWith("pause"))).toEqual([]);
  });
});

describe("take over and resume", () => {
  test("x: a 150 ms fade, MANUAL, the deck stays where it is, and the interrupted sentence is remembered", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(1100);
    const a = FakeAudio.sounding()[0]!;
    expect(d.press("x")).toBe(true);
    expect(m.mode()).toBe("MANUAL");
    expect(m.status().previous).toBe("NARRATE");
    expect(m.status().cutAt).toMatchObject({ key: "steps/2", sentence: 1, sentences: ["steps/2 s0", "steps/2 s1", "steps/2 s2"] });
    await clock.advance(100);
    expect(a.paused).toBe(false);
    await clock.advance(60);
    expect(a.paused).toBe(true);
    expect(d.calls).toEqual([]);
    expect(d.pos).toMatchObject({ slide: 1, hold: 1 });
  });

  test("x while the next hold's clip waits for the 40 ms fade: that clip never starts", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(500);
    expect(sounding()).toEqual(["steps-2"]);
    go({ slide: 1, hold: 2 });
    await clock.advance(20);
    d.press("x");
    expect(m.mode()).toBe("MANUAL");
    // once steps/2 has faded (150 ms), nothing may be heard
    await run(200);
    expect(await run(3000)).toBe(0);
  });

  test("a takeover in the same task as the play it cuts (no fade running yet): silence", async () => {
    at(1, 1);
    await narrate();
    d.press("n");
    m.takeOver();
    expect(await run(3000)).toBe(0);
  });

  test("Escape takes over as well, except when the overview is open or the screen is blanked", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(500);
    d.overview = true;
    expect(d.press("Escape")).toBe(false);
    d.overview = false;
    d.blank = true;
    expect(d.press("Escape")).toBe(false);
    d.blank = false;
    expect(d.press("Escape", { repeat: true })).toBe(false);
    expect(m.mode()).toBe("NARRATE");
    expect(d.press("Escape")).toBe(true);
    expect(m.mode()).toBe("MANUAL");
  });

  test("r on the same hold: 0.5 s of quiet, then the interrupted sentence from its start, in the earlier mode", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(1100);
    d.press("x");
    await clock.advance(1000);
    expect(d.press("r")).toBe(true);
    expect(m.mode()).toBe("NARRATE");
    await clock.advance(450);
    expect(sounding()).toEqual([]);
    await clock.advance(100);
    expect(sounding()).toEqual(["steps-2"]);
    expect(m.status().speaking).toMatchObject({ key: "steps/2", sentence: 1 });
    expect(m.status().cutAt).toBeNull();
  });

  test("r after the deck has moved acts like entering the mode: nothing is repeated, AUTO presses next after 0.5 s", async () => {
    at(1, 0);
    await narrate();
    d.press("a");
    go({ slide: 1, hold: 1 }, { source: "api" });
    await clock.advance(500);
    d.press("x");
    expect(m.status().previous).toBe("AUTO");
    go({ slide: 1, hold: 2 });
    settle();
    d.press("r");
    expect(m.mode()).toBe("AUTO");
    await clock.advance(450);
    expect(advances()).toBe(0);
    expect(sounding()).toEqual([]);
    await clock.advance(100);
    expect(advances()).toBe(1);
  });

  test("n after a takeover does not say again the hold the presenter just covered", async () => {
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await clock.advance(500);
    d.press("x");
    await clock.advance(200);
    d.press("n");
    await run(3000);
    expect(sounding()).toEqual([]);
    expect(m.mode()).toBe("NARRATE");
  });

  test("x or Escape while the narration holds a clip lets the clip go (MANUAL plays it out); r says the cut block, held only at a point still ahead", async () => {
    const pts = cuePoints(marks, video);
    for (const key of ["x", "Escape"]) {
      m.dispose();
      setup();
      at(2, 0);
      await narrate();
      playClip2();
      await clock.advance(2200);
      expect(d.held).toBe(true);
      const t1 = d.t;
      d.press(key);
      expect(m.mode()).toBe("MANUAL");
      expect(d.calls.at(-1)).toBe("pause(false)");
      expect(d.held).toBe(false);
      await clock.advance(1000);
      expect(d.t, key).toBeGreaterThan(t1 + 0.9);
      d.press("r");
      await clock.advance(600);
      expect(sounding()).toEqual(["demo-2-1"]);
      // the clip was held at 1.42 and ran 1 s after x: 2.42, past A's hold point. A starts again 0.5 s after r, near
      // 2.92, and its 3 s would take the clip to 5.92, past B's hold point 4.93, so the clip is held there
      const held = d.calls.length;
      while (!d.held && d.pos.playing) await clock.advance(10);
      expect(d.calls.slice(held)).toEqual(["pause(true)"]);
      expect(d.t).toBeGreaterThanOrEqual(pts.get("B")!.late!);
      expect(d.t).toBeLessThan(pts.get("B")!.late! + 0.06);
    }
  });

  function playClip2(): void {
    go({ slide: 2, hold: 1 }, { source: "api" });
    d.t = 0.5 / 30;
    clock.setInterval(() => {
      if (!d.pos.playing || d.held) return;
      d.t = Math.min(END, d.t + 0.01);
      if (d.t >= END) settle();
    }, 10);
  }

  test("r with no takeover to undo is left to the deck", () => {
    expect(d.press("r")).toBe(false);
  });
});

describe("sound the deck window has not unlocked yet", () => {
  test("when the browser blocks a play, the note says what unblocks it; the mode is kept and AUTO makes no press", async () => {
    at(1, 0);
    await narrate();
    d.press("a");
    FakeAudio.refuse = "NotAllowedError";
    go({ slide: 1, hold: 1 }, { source: "api" });
    settle();
    await clock.advance(10);
    expect(m.status().note).toBe(LOCKED);
    expect(LOCKED).toBe("sound blocked until the deck window gets a key press");
    expect(m.mode()).toBe("AUTO");
    await clock.advance(5000);
    expect(advances()).toBe(0);
  });

  test("then any key in the deck window plays that same hold, once", async () => {
    at(1, 0);
    await narrate();
    FakeAudio.refuse = "NotAllowedError";
    go({ slide: 1, hold: 1 });
    settle();
    await clock.advance(10);
    FakeAudio.refuse = null;
    expect(d.press("z", { fromPresenter: true })).toBe(false);
    await clock.advance(10);
    expect(sounding()).toEqual([]);
    expect(d.press("z")).toBe(false);
    await clock.advance(10);
    expect(sounding()).toEqual(["steps-2"]);
    expect(m.status().note).toBe("");
    d.press("z");
    await run(200);
    expect(FakeAudio.sounding()).toHaveLength(1);
  });

  test("the mode's own key pressed in the deck window does it too", async () => {
    at(1, 0);
    await narrate();
    FakeAudio.refuse = "NotAllowedError";
    go({ slide: 1, hold: 1 });
    settle();
    await clock.advance(10);
    FakeAudio.refuse = null;
    expect(d.press("n")).toBe(true);
    await run(50);
    expect(sounding()).toEqual(["steps-2"]);
  });
});

describe("keys", () => {
  test("a held key's repeats do nothing", async () => {
    expect(d.press("n", { repeat: true })).toBe(true);
    await clock.advance(10);
    expect(m.mode()).toBe("MANUAL");
  });

  test("the keys work from the presenter's window as well", async () => {
    expect(d.press("n", { fromPresenter: true })).toBe(true);
    await clock.advance(1);
    expect(m.mode()).toBe("NARRATE");
  });

  test("set(), takeOver() and resume() called directly: every change of mode reaches the status listeners", async () => {
    const modes: string[] = [];
    m.on((s) => { if (modes.at(-1) !== s.mode) modes.push(s.mode); });
    m.set("NARRATE");
    await clock.advance(1);
    m.set("AUTO");
    m.takeOver();
    m.resume();
    expect(modes).toEqual(["NARRATE", "AUTO", "MANUAL", "AUTO"]);
  });

  test("dispose drops every listener and key claim and silences the clip", async () => {
    at(1, 1);
    await narrate();
    d.press("n");
    await clock.advance(10);
    m.dispose();
    await clock.advance(100);
    expect(d.listeners).toBe(0);
    expect(d.claims).toBe(0);
    expect(sounding()).toEqual([]);
  });
});

describe("a page with no narration to load (opened from a file, under anim deck check, no clips served)", () => {
  test("the notes: a page opened from its folder needs the server; a served page without clips needs a narrate run", () => {
    expect(NEEDS_SERVER).toBe("narration needs anim deck present");
    expect(NO_CLIPS).toBe("no clips here yet: anim deck narrate makes them");
  });

  test("a mode key only shows a note; only n and a are claimed; nothing plays and nothing is logged", async () => {
    const err = spyOn(console, "error");
    const warn = spyOn(console, "warn");
    try {
      // no loader at all (file://), then a served page whose manifest fetch fails or gives nothing
      for (const load of [null, () => Promise.reject(new Error("offline")), () => Promise.resolve(null)]) {
        m.dispose();
        setup({ load });
        expect(d.press("n")).toBe(true);
        await clock.advance(10);
        expect(m.mode()).toBe("MANUAL");
        expect(m.status().note).toBe(load === null ? NEEDS_SERVER : NO_CLIPS);
        expect(d.press("a")).toBe(true);
        await clock.advance(10);
        expect(m.mode()).toBe("MANUAL");
        for (const k of ["x", "Escape", "r"]) expect(d.press(k)).toBe(false);
        go({ slide: 0, hold: 1 });
        settle();
        await clock.advance(1000);
        expect(FakeAudio.all).toHaveLength(0);
        expect(advances()).toBe(0);
      }
      expect(err).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
      warn.mockRestore();
    }
  });

  test("clips served later: the next mode key loads them", async () => {
    let up = false;
    m.dispose();
    setup({ load: () => (up ? Promise.resolve(manifest) : Promise.reject(new Error("offline"))) });
    d.press("n");
    await clock.advance(10);
    expect(m.mode()).toBe("MANUAL");
    up = true;
    d.press("n");
    await clock.advance(10);
    expect(m.mode()).toBe("NARRATE");
    expect(m.status().note).toBe("");
  });
});

describe("stale clips: the script changed after they were voiced", () => {
  test("a stale hold is silent and marked; n does not play it, and neither does r after a takeover", async () => {
    m.dispose();
    setup({ sent: { ...sent, "steps/2": "sent:reworded" } });
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await run(100);
    expect(sounding()).toEqual([]);
    expect(m.status().note).toMatch(/^stale audio for steps\/2: /);
    expect(m.status().stale).toEqual(["steps/2"]);
    expect(trace.filter((e) => e.what === "stale").map((e) => e.key)).toEqual(["steps/2"]);
    expect(trace.some((e) => e.what === "speak")).toBe(false);
    await clock.advance(1600);
    expect(d.press("n")).toBe(true);
    await run(500);
    expect(sounding()).toEqual([]);
    expect(m.status().stale).toEqual(["steps/2"]);
    d.press("x");
    expect(m.status().stale).toEqual([]);
    d.press("r");
    expect(await run(2000)).toBe(0);
    expect(trace.some((e) => e.what === "speak")).toBe(false);
    // the next hold is not stale: it plays, and the mark and the note go
    go({ slide: 1, hold: 2 });
    await clock.advance(5);
    expect(sounding()).toEqual(["steps-3"]);
    expect(m.status().stale).toEqual([]);
    expect(m.status().note).toBe("");
  });

  test("a jump away from a stale hold clears the mark at the jump itself, before the deck has settled anywhere", async () => {
    m.dispose();
    setup({ sent: { ...sent, "steps/2": "sent:reworded" } });
    at(1, 0);
    await narrate();
    go({ slide: 1, hold: 1 });
    await run(100);
    expect(m.status().stale).toEqual(["steps/2"]);
    const heard: string[][] = [];
    m.on((s) => heard.push(s.stale));
    go({ slide: 0, hold: 0 }, { action: "jump" });
    // the jump's move event alone: no settle yet, so no run has started on the hold it lands on
    expect(m.status().stale).toEqual([]);
    expect(heard.at(-1)).toEqual([]);
    expect(trace.filter((e) => e.what === "run").map((e) => e.key)).toEqual(["steps/2"]);
    settle();
    await clock.advance(5);
    expect(sounding()).toEqual(["open-1"]);
    expect(m.status().stale).toEqual([]);
  });

  test("one stale block keeps the whole video hold silent, and the clip is never held for it", async () => {
    m.dispose();
    setup({ sent: { ...sent, "demo/2/2": "sent:reworded" } });
    at(2, 0);
    await narrate();
    go({ slide: 2, hold: 1 }, { source: "api" });
    d.t = 0.5 / 30;
    clock.setInterval(() => {
      if (!d.pos.playing || d.held) return;
      d.t = Math.min(END, d.t + 0.01);
      if (d.t >= END) settle();
    }, 10);
    expect(await run(8000)).toBe(0);
    expect(d.pos.playing).toBe(false);
    expect(d.calls.filter((c) => c.startsWith("pause"))).toEqual([]);
    expect(m.status().stale).toEqual(["demo/2/2"]);
    expect(m.status().note).toMatch(/^stale audio for demo\/2: /);
  });

  test("AUTO waits on a stale hold as on one with no clip, never plays it, and goes on", async () => {
    m.dispose();
    setup({ sent: { ...sent, "steps/2": "sent:reworded" } });
    autoDeck();
    at(0, 0);
    d.press("a");
    await clock.advance(1);
    const seen: string[] = [];
    n.on((p) => { if (p && seen.at(-1) !== p.key) seen.push(p.key); });
    await clock.advance(200_000);
    expect(seen).toEqual(["open/2", "steps/1", "steps/3", "demo/1", "demo/2/0", "demo/2/1", "demo/2/2", "demo/2/3", "close/1"]);
    const marked = trace.filter((e) => e.what === "stale" && e.key === "steps/2");
    expect(marked).toHaveLength(1);
    const left = trace.find((e) => e.what === "advance" && e.key === "steps/2")!;
    expect(left.at - marked[0]!.at).toBeGreaterThanOrEqual(1500 + 600);
    expect(m.mode()).toBe("NARRATE");
  });

  test("a clip the script no longer has (a hold now cut at cue lines) is stale for its hold", async () => {
    m.dispose();
    // today's script cuts the demo's first hold at a cue line; the manifest still has it whole
    const today = { ...sent, "demo/1/0": "sent:demo/1/0", "demo/1/1": "sent:demo/1/1" };
    delete (today as Record<string, string>)["demo/1"];
    setup({ sent: today });
    at(1, 2);
    await narrate();
    go({ slide: 2, hold: 0 });
    settle();
    await run(500);
    expect(sounding()).toEqual([]);
    expect(m.status().stale).toEqual(["demo/1"]);
    expect(m.status().note).toMatch(/^stale audio for demo\/1: /);
  });
});
