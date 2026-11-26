// Video slides in the browser runtime (happy-dom, no media playback): compileMarks, VideoPart's driver against a
// fake <video> that the test drives frame by frame, the `video` layout and the kit's browserFrame. The real clip,
// the real seek and the frame on screen are tested in Chrome (e2e-video.test.ts).
import { test, expect, beforeEach, afterEach } from "bun:test";
import { snapMarks, withEndHold } from "../../src/deck/media.ts";
import { LAYOUTS } from "../../src/deck/runtime/layouts/index.ts";
import { FRAME, GEOMETRY } from "../../src/deck/runtime/motion.ts";
import { startDeck } from "../../src/deck/runtime/player.ts";
import type { Mark, SlideCtx, SlideResult, VideoRef } from "../../src/deck/runtime/types.ts";
import { compileMarks, VIDEO, videoPart, type RateSpan } from "../../src/deck/runtime/video.ts";
import { BROWSER_FRAME, browserFrame } from "../../src/kit/browser-frame.ts";
import { gsap, tl0, type Box } from "../../src/kit/util.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { expectDeterministic, host, textCtx } from "../kit/helpers.ts";
import { deckData, stubFonts } from "./helpers.ts";

const frame = (k: number) => (k + 0.5) / 30;
const close = (a: number[], b: number[]) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
};
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

// ---- a fake <video>: every HTMLVideoElement gets it while a test runs -------------------------------------------

interface FakeState {
  calls: string[];
  t: number;
  paused: boolean;
  seeking: boolean;
  rate: number;
  readyState: number;
  visible: boolean;
  /** what play() returns (default: resolved) */
  play?: () => Promise<void>;
  /** seeks finish on their own (seeked, then one presented frame) a macrotask later */
  auto: boolean;
  frames: Map<number, (now: number, meta: { mediaTime: number }) => void>;
  /** frame callbacks asked for so far (also those cancelled since) */
  asked: number;
}
const STATE = new WeakMap<HTMLVideoElement, FakeState>();
const KEYS = ["currentTime", "paused", "seeking", "readyState", "playbackRate", "error", "play", "pause", "load", "requestVideoFrameCallback", "cancelVideoFrameCallback", "checkVisibility"];
let autoSeek = false;
let videos: HTMLVideoElement[] = [];

function state(v: HTMLVideoElement): FakeState {
  let s = STATE.get(v);
  if (!s) {
    s = { calls: [], t: 0, paused: true, seeking: false, rate: 1, readyState: 4, visible: true, auto: autoSeek, frames: new Map(), asked: 0 };
    STATE.set(v, s);
    videos.push(v);
  }
  return s;
}
let ids = 0;
/** Presents one frame: runs the frame callbacks asked for so far. While playing, the position moves to it. */
function present(v: HTMLVideoElement, mediaTime: number): void {
  const s = state(v);
  if (!s.paused) s.t = mediaTime;
  const cbs = [...s.frames.values()];
  s.frames.clear();
  for (const cb of cbs) cb(0, { mediaTime });
}
/** Finishes the seek in flight. */
function seeked(v: HTMLVideoElement): void {
  state(v).seeking = false;
  v.dispatchEvent(new Event("seeked"));
}

beforeEach(() => {
  host();
  autoSeek = false;
  videos = [];
  const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperties(proto, {
    currentTime: {
      configurable: true,
      get(this: HTMLVideoElement) { return state(this).t; },
      set(this: HTMLVideoElement, v: number) {
        const s = state(this);
        s.calls.push(`currentTime=${+v.toFixed(6)}`);
        s.t = v;
        s.seeking = true;
        if (s.auto) {
          setTimeout(() => {
            seeked(this);
            present(this, Math.floor(v * 30) / 30);
          }, 0);
        }
      },
    },
    paused: { configurable: true, get(this: HTMLVideoElement) { return state(this).paused; } },
    seeking: { configurable: true, get(this: HTMLVideoElement) { return state(this).seeking; } },
    readyState: { configurable: true, get(this: HTMLVideoElement) { return state(this).readyState; } },
    error: { configurable: true, get: () => null },
    playbackRate: {
      configurable: true,
      get(this: HTMLVideoElement) { return state(this).rate; },
      set(this: HTMLVideoElement, r: number) {
        state(this).calls.push(`rate=${r}`);
        state(this).rate = r;
      },
    },
    play: {
      configurable: true,
      value(this: HTMLVideoElement) {
        const s = state(this);
        s.calls.push("play");
        s.paused = false;
        return s.play ? s.play() : Promise.resolve();
      },
    },
    pause: {
      configurable: true,
      value(this: HTMLVideoElement) {
        const s = state(this);
        s.calls.push("pause");
        s.paused = true;
      },
    },
    load: { configurable: true, value(this: HTMLVideoElement) { state(this).calls.push("load"); } },
    requestVideoFrameCallback: {
      configurable: true,
      value(this: HTMLVideoElement, cb: (now: number, meta: { mediaTime: number }) => void) {
        const id = ++ids;
        state(this).frames.set(id, cb);
        state(this).asked++;
        return id;
      },
    },
    cancelVideoFrameCallback: { configurable: true, value(this: HTMLVideoElement, id: number) { state(this).frames.delete(id); } },
    checkVisibility: { configurable: true, value(this: HTMLVideoElement) { return state(this).visible; } },
  });
});
afterEach(() => {
  const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  for (const k of KEYS) delete proto[k];
});

/** The calls that touch playback (not the rate). */
const touches = (v: HTMLVideoElement) => state(v).calls.filter((c) => c === "play" || c === "pause" || c.startsWith("currentTime"));

// ---- fixtures -----------------------------------------------------------------------------------------------------

/** A 1920×1080 clip of `frames` frames, as the build describes it. */
const clip = (frames: number, source = { w: 1920, h: 1080 }): VideoRef =>
  ({ url: "./media/0a1b2c3d-demo.mp4", w: 1920, h: 1080, duration: frames / 30, fps: 30, source });
const WHOLE: Box = { x: 0, y: 0, w: 1920, h: 1080 };

/** A recorder marks file (tools/demo-recorder README): two holds, a release after the first; 140 frames. */
const RECORDED: Mark[] = [
  { t: 0.516667, hold: true, spot: { x: 160, y: 200, w: 880, h: 600 } },
  { t: 0.55, spot: null },
  { t: 4.65, hold: true, spot: { x: 160, y: 584, w: 880, h: 96 } },
];
/** As the build hands marks to the runtime. */
const built = (marks: Mark[], ref: VideoRef) => withEndHold(snapMarks(marks, ref.duration), ref.duration);

/** A part with its driver on a timeline `d` s long (an empty clock), active unless asked otherwise. */
function driven(o: { frames?: number; spans?: RateSpan[]; active?: boolean } = {}) {
  const ref = clip(o.frames ?? 300);
  const part = videoPart(ref, WHOLE);
  document.body.append(part.el);
  const tl = tl0();
  tl.to({}, { duration: ref.duration }, 0);
  const d = part.driver(tl, o.spans ?? [{ from: 0, to: ref.duration, rate: 1 }]);
  if (o.active !== false) part.activate();
  return { part, tl, d, v: part.video, s: state(part.video) };
}
/** A promise's state after the microtasks and timers queued so far have run. */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(() => { done = true; });
  await flush();
  return done;
}

// ---- compileMarks -------------------------------------------------------------------------------------------------

test("compileMarks turns marks into holds, rate spans, spot stops and captions", () => {
  // the marks of the spec (§8.3) on a 60 s clip
  const marks: Mark[] = [
    { t: 0.0, caption: "The month's alerts, newest first" },
    { t: 12.5, hold: true, spot: { x: 420, y: 310, w: 520, h: 64 }, caption: "Pump 3 ran hot on four days" },
    { t: 44.0, rate: 2.0 },
    { t: 52.0, rate: 1.0, hold: true },
  ];
  const c = compileMarks(marks, clip(1800), WHOLE);
  // every time is a frame centre; the clip's last frame is a hold
  close(c.holds, [frame(375), frame(1560), frame(1799)]);
  expect(c.end).toBeCloseTo(frame(1799), 9);
  expect(c.spans.length).toBe(3);
  close(c.spans.map((s) => s.from), [0, frame(1320), frame(1560)]);
  close(c.spans.map((s) => s.to), [frame(1320), frame(1560), frame(1799)]);
  expect(c.spans.map((s) => s.rate)).toEqual([1, 2, 1]);
  // a spot set at a hold lands on it: it starts `move` before
  expect(c.move).toBe(VIDEO.move);
  expect(c.spots.length).toBe(1);
  expect(c.spots[0]!.at).toBeCloseTo(frame(375) - VIDEO.move, 9);
  expect(c.spots[0]!.box).toEqual({ x: 420, y: 310, w: 520, h: 64 });
  // a caption at 0 starts at 0; one set at a hold has faded in by it
  expect(c.captions.map((x) => x.text)).toEqual(["The month's alerts, newest first", "Pump 3 ran hot on four days"]);
  // (a mark at 0 is at the centre of frame 0, like every mark)
  close(c.captions.map((x) => x.at), [frame(0), frame(375) - VIDEO.fade]);
  expect(c.captions.map((x) => x.dur)).toEqual([VIDEO.fade, VIDEO.fade]);
});

test("compileMarks maps spot rectangles from source pixels to the shown box", () => {
  const ref = clip(300, { w: 2560, h: 1440 });
  const c = compileMarks([{ t: 2, hold: true, spot: { x: 256, y: 144, w: 512, h: 64 } }], ref, { x: 100, y: 200, w: 1280, h: 720 });
  expect(c.spots[0]!.box).toEqual({ x: 228, y: 272, w: 256, h: 32 });
});

test("compileMarks takes recorder marks as they are: holds on their frames, the release after the hold, no extra end hold", () => {
  const ref = clip(140);
  const c = compileMarks(built(RECORDED, ref), ref, WHOLE);
  close(c.holds, [frame(15), frame(139)]);
  expect(c.end).toBeCloseTo(frame(139), 9);
  // fades on at the first hold, off from the release (the frame after it), on again by the last hold
  expect(c.spots.map((s) => s.box && s.box.y)).toEqual([200, null, 584]);
  close(c.spots.map((s) => s.at), [frame(15) - VIDEO.move, frame(16), frame(139) - VIDEO.move]);
  expect(c.spans).toEqual([{ from: 0, to: c.end, rate: 1 }]);
  // raw marks give the same (compileMarks snaps too)
  expect(compileMarks(RECORDED, ref, WHOLE)).toEqual(c);
  // a case that ends on its own (no marks): one hold, the clip's last frame
  close(compileMarks([], clip(812), WHOLE).holds, [frame(811)]);
  // a single hold on the last frame
  close(compileMarks([{ t: 1.816667, hold: true, spot: { x: 1120, y: 200, w: 640, h: 720 } }], clip(55), WHOLE).holds, [frame(54)]);
});

test("compileMarks lands every callout by its hold and never starts one before the hold before it", () => {
  // holds 6 frames apart (0.2 s) with a spot each, a caption between them and a release
  const marks: Mark[] = [
    { t: frame(30), hold: true, spot: { x: 0, y: 0, w: 100, h: 100 }, caption: "One" },
    { t: frame(33), caption: "Between" },
    { t: frame(36), hold: true, spot: { x: 200, y: 0, w: 100, h: 100 } },
    { t: frame(37), spot: null, caption: null },
    { t: frame(90), hold: true },
  ];
  const c = compileMarks(marks, clip(91), WHOLE);
  close(c.holds, [frame(30), frame(36), frame(90)]);
  // the tightest window (the two holds) sets the move for the slide
  expect(c.move).toBeCloseTo(6 / 30, 9);
  const landed = (at: number, dur: number) => c.holds.find((h) => h >= at - 1e-9 && h >= at + dur - 1e-9);
  c.spots.forEach((s, i) => {
    if (i > 0) expect(s.at).toBeGreaterThan(c.spots[i - 1]!.at);
    // inside one window between holds: no hold falls strictly inside the move
    expect(c.holds.some((h) => h > s.at + 1e-9 && h < s.at + c.move - 1e-9)).toBe(false);
    expect(landed(s.at, c.move)).toBeDefined();
  });
  expect(c.spots.map((s) => s.box?.x ?? null)).toEqual([0, 200, null]);
  for (const cap of c.captions) expect(c.holds.some((h) => h > cap.at + 1e-9 && h < cap.at + cap.dur - 1e-9)).toBe(false);
  expect(c.captions.map((x) => x.text)).toEqual(["One", "Between", null]);
  // the caption between the holds is squeezed in before the second one
  expect(c.captions[1]!.at + c.captions[1]!.dur).toBeLessThanOrEqual(frame(36) + 1e-9);
});

test("compileMarks: marks on one frame act as one, and a repeated spot or caption is no change", () => {
  const c = compileMarks([
    { t: frame(30), hold: true },
    { t: frame(30), spot: { x: 1, y: 1, w: 10, h: 10 }, caption: "A" },
    { t: frame(60), spot: { x: 1, y: 1, w: 10, h: 10 }, caption: "A", hold: true },
    { t: frame(60), rate: 1 },
  ], clip(61), WHOLE);
  close(c.holds, [frame(30), frame(60)]);
  expect(c.spots.length).toBe(1);
  expect(c.captions.length).toBe(1);
  expect(c.spots[0]!.at).toBeCloseTo(frame(30) - VIDEO.move, 9);
  expect(c.spans.length).toBe(1);
});

// ---- VideoPart and its driver ---------------------------------------------------------------------------------------

test("nothing touches the video element before activate()", async () => {
  const { tl, d, v, s } = driven({ active: false });
  tl.totalTime(tl.duration(), true).totalTime(0, true);
  await d.settle(2);
  await d.playTo(3);
  d.cancel();
  d.togglePause?.();
  expect(touches(v)).toEqual([]);
  expect(s.calls).toEqual([]);
  expect(v.getAttribute("src")).toBeNull();
  // the timeline still shows the settled time (its callouts)
  expect(tl.time()).toBe(2);
});

test("playTo follows media time and pauses at the hold", async () => {
  const { tl, d, v, s } = driven();
  const hold = frame(15);
  let done = false;
  const p = d.playTo(hold).then(() => { done = true; });
  expect(touches(v)).toEqual(["play"]);
  for (let k = 1; k <= 14; k++) {
    present(v, k / 30);
    expect(tl.time()).toBeCloseTo(k / 30, 6);
  }
  // one frame before the hold's frame it pauses (so the picture never runs past the hold), then settles on the hold
  expect(touches(v)).toEqual(["play", "pause", `currentTime=${+hold.toFixed(6)}`]);
  expect(s.frames.size).toBe(1);               // the settle's frame callback, nothing of the play loop
  expect(done).toBe(false);
  seeked(v);
  await flush();
  expect(done).toBe(false);                    // waits for the frame
  present(v, 15 / 30);
  await p;
  expect(tl.time()).toBeCloseTo(hold, 6);
  expect(v.paused).toBe(true);
});

test("playTo applies the span's playback rate", async () => {
  const spans: RateSpan[] = [{ from: 0, to: 1, rate: 1 }, { from: 1, to: 2, rate: 2 }, { from: 2, to: 10, rate: 1 }];
  const { d, v, s } = driven({ spans });
  const p = d.playTo(frame(150));
  expect(s.calls).toEqual(["play"]);           // the clip is at 1×: nothing to set
  present(v, 0.5);
  present(v, 1.0);
  expect(s.calls.at(-1)).toBe("rate=2");
  present(v, 1.5);
  present(v, 2.0);
  expect(s.calls.filter((c) => c.startsWith("rate"))).toEqual(["rate=2", "rate=1"]);
  d.cancel();
  await p;
  // a play that starts inside the 2× span sets 2× before play()
  const b = driven({ spans });
  b.s.t = 1.2;
  const q = b.d.playTo(frame(150));
  expect(b.s.calls).toEqual(["rate=2", "play"]);
  b.d.cancel();
  await q;
});

test("at 2× and more, it stops as many frames early as the clip moves per presented frame", async () => {
  const { d, v } = driven({ spans: [{ from: 0, to: 10, rate: 4 }] });
  const p = d.playTo(frame(40));
  for (let k = 2; k <= 36; k += 2) present(v, k / 30);
  expect(touches(v)).toEqual(["play"]);
  present(v, 38 / 30);                        // the next frame would be 40, the hold's: stop here
  expect(touches(v)).toEqual(["play", "pause", `currentTime=${+frame(40).toFixed(6)}`]);
  seeked(v);
  await flush();
  present(v, 40 / 30);
  await p;
});

test("settle sets currentTime, waits for seeked and a frame, then resolves", async () => {
  const { tl, d, v, s } = driven();
  s.t = 3;
  const p = d.settle(1.25);
  expect(touches(v)).toEqual(["currentTime=1.25"]);   // already paused: no pause()
  expect(await settled(p)).toBe(false);
  seeked(v);
  expect(await settled(p)).toBe(false);
  expect(tl.time()).toBe(0);                  // the timeline moves with the frame, not before
  present(v, 37 / 30);
  expect(await settled(p)).toBe(true);
  expect(tl.time()).toBe(1.25);
  // settling where the clip already is: no seek
  const again = d.settle(1.25);
  expect(await settled(again)).toBe(true);
  expect(touches(v)).toEqual(["currentTime=1.25"]);
});

test("settle on a hidden clip does not wait for a frame; with none presented it gives up after VIDEO.frameWait", async () => {
  const { d, v, s } = driven();
  s.visible = false;
  const p = d.settle(1);
  seeked(v);
  expect(await settled(p)).toBe(true);
  s.visible = true;
  const started = performance.now();
  const q = d.settle(2);
  seeked(v);
  await q;
  expect(performance.now() - started).toBeGreaterThanOrEqual(VIDEO.frameWait - 20);
});

test("once its seek has landed, a settle asks for a frame callback and drops it, on VIDEO.resubmit display frames", async () => {
  // each request makes Chrome submit the clip's current frame again: the seeked frame it may have dropped (video.ts)
  const { d, v, s } = driven();
  const p = d.settle(1.25);
  seeked(v);
  await flush();
  const landed = s.asked;
  present(v, 37 / 30);
  await p;
  expect(s.asked - landed).toBe(VIDEO.resubmit);
  expect(s.frames.size).toBe(0);
  // where the clip already is (no seek): one, at once
  const at = s.asked;
  expect(await settled(d.settle(1.25))).toBe(true);
  expect(s.asked - at).toBe(1);
  // not on screen: only the settle's own frame callback
  s.visible = false;
  const hidden = s.asked;
  const q = d.settle(2);
  seeked(v);
  await q;
  expect(s.asked - hidden).toBe(1);
  expect(touches(v).at(-1)).toBe("currentTime=2");
});

test("settle waits for the clip to load before it seeks", async () => {
  const { d, v, s } = driven();
  s.readyState = 0;
  const p = d.settle(1);
  await flush();
  expect(touches(v)).toEqual([]);
  s.readyState = 4;
  v.dispatchEvent(new Event("loadeddata"));
  await flush();
  expect(touches(v)).toEqual(["currentTime=1"]);
  seeked(v);
  await flush();
  present(v, 1);
  expect(await settled(p)).toBe(true);
});

test("cancel during playTo resolves it and leaves the video paused", async () => {
  const { tl, d, v, s } = driven();
  const p = d.playTo(frame(60));
  present(v, 0.5);
  d.cancel();
  await p;
  expect(v.paused).toBe(true);
  expect(s.frames.size).toBe(0);               // the frame loop is gone
  expect(touches(v)).toEqual(["play", "pause"]);
  present(v, 0.6);
  expect(tl.time()).toBe(0.5);                 // a late frame moves nothing
});

test("togglePause pauses and resumes without changing the target", async () => {
  const { tl, d, v } = driven();
  const target = frame(30);
  let done = false;
  const p = d.playTo(target).then(() => { done = true; });
  present(v, 0.5);
  d.togglePause!();
  expect(v.paused).toBe(true);
  present(v, 0.6);                             // no frame loop while paused
  expect(tl.time()).toBe(0.5);
  expect(await settled(p)).toBe(false);
  d.togglePause!();
  expect(v.paused).toBe(false);
  expect(touches(v)).toEqual(["play", "pause", "play"]);
  for (let k = 19; k <= 29; k++) present(v, k / 30);
  expect(touches(v).at(-1)).toBe(`currentTime=${+target.toFixed(6)}`);
  seeked(v);
  await flush();
  present(v, 1);
  await p;
  expect(done).toBe(true);
  expect(tl.time()).toBeCloseTo(target, 6);
});

test("deactivate pauses and later calls are ignored", async () => {
  const { tl, d, v, part } = driven();
  const p = d.playTo(frame(60));
  present(v, 0.5);
  part.deactivate();
  await p;                                     // resolved by deactivate
  expect(v.paused).toBe(true);
  const before = touches(v).length;
  await d.playTo(frame(90));
  await d.settle(1);
  d.togglePause!();
  d.cancel();
  expect(touches(v).length).toBe(before);
  expect(tl.time()).toBe(1);
  // activate() takes calls again
  part.activate();
  const q = d.settle(2);
  expect(touches(v).at(-1)).toBe("currentTime=2");
  seeked(v);
  await flush();
  present(v, 2);
  await q;
});

test("a newer call resolves the one in flight, and a stale seek never moves the timeline", async () => {
  const { tl, d, v } = driven();
  const first = d.settle(1);
  const second = d.settle(2);
  expect(await settled(first)).toBe(true);     // superseded: resolved at once
  seeked(v);
  await flush();
  present(v, 2);
  await second;
  expect(tl.time()).toBe(2);
  // a settle superseded while it waits for its frame
  const third = d.settle(3);
  seeked(v);
  await flush();
  const fourth = d.settle(4);
  present(v, 3);                               // the third's frame arrives late
  await third;
  expect(tl.time()).toBe(2);
  seeked(v);
  await flush();
  present(v, 4);
  await fourth;
  expect(tl.time()).toBe(4);
});

test("a refused play() is tried again once after canplay; refused again, the step jumps to its target", async () => {
  const { d, v, s } = driven();
  s.readyState = 2;
  let refusals = 2;
  s.play = () => (refusals-- > 0 ? Promise.reject(new Error("NotAllowedError")) : Promise.resolve());
  const p = d.playTo(frame(60));
  await flush();
  expect(touches(v)).toEqual(["play"]);
  s.readyState = 4;
  v.dispatchEvent(new Event("canplay"));
  await flush();
  expect(touches(v)).toEqual(["play", "play", "pause", `currentTime=${+frame(60).toFixed(6)}`]);
  seeked(v);
  await flush();
  present(v, 2);
  await p;
});

test("dispose releases the clip; preload() only sets its src", () => {
  const { part, v, s } = driven({ active: false });
  part.preload();
  expect(v.getAttribute("src")).toBe("./media/0a1b2c3d-demo.mp4");
  expect(touches(v)).toEqual([]);
  part.dispose();
  expect(v.getAttribute("src")).toBeNull();
  expect(s.calls).toEqual(["load"]);
});

// ---- the layout -----------------------------------------------------------------------------------------------------

const SAFE = SAFE_AREA["16:9"];
const C: Box = { ...FRAME.content };

/** Mounts the video layout like the player does (on a root in the document unless `detached`). */
function mountVideo(params: Record<string, unknown>, o: { detached?: boolean; content?: Box } = {}) {
  const root = document.createElement("div");
  if (!o.detached) document.body.append(root);
  const marks = (params.marks as Mark[]) ?? [];
  const intro = (params.intro ?? {}) as Record<string, unknown>;
  const strings = [
    ...marks.flatMap((m) => (typeof m.caption === "string" ? [m.caption] : [])), ...(typeof params.url === "string" ? [params.url] : []),
    ...["kicker", "title", "sub"].flatMap((k) => (typeof intro[k] === "string" ? [intro[k] as string] : [])),
  ];
  const t = textCtx(strings);
  const ctx: SlideCtx = {
    size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...SAFE }, content: { ...(o.content ?? C) },
    text: t.text, camera: createCamera(root, { w: 1920, h: 1080 }), gsap, params: structuredClone(params), slide: { id: "demo", title: "A demo" },
  };
  const out = LAYOUTS.video!.mount(root, ctx) as SlideResult;
  return { root, out, video: root.querySelector("video")! };
}
const ref140 = clip(140);
const recorded = () => ({ video: ref140, marks: built(RECORDED, ref140), frame: "plain" });

test("the video layout has one hold per hold mark plus the clip end", async () => {
  const { out } = mountVideo(recorded());
  // built marks hold the clip's end already: no extra hold
  close(out.holds!, [frame(15), frame(139)]);
  expect(out.tl.duration()).toBeCloseTo(frame(139), 6);
  expect(out.tl.paused()).toBe(true);
  expect(out.driver).toBeDefined();
  // marks without the end hold: the clip's end is added
  const raw = mountVideo({ video: clip(300), marks: [{ t: 2, hold: true }, { t: 5, hold: true }] });
  close(raw.out.holds!, [frame(60), frame(150), frame(299)]);
  expect(raw.out.tl.duration()).toBeCloseTo(frame(299), 6);

  // through the player: the hold count is the hold marks', and the probe mount never loads a clip
  stubFonts();
  const h = host();
  const data = deckData([{ id: "demo", layout: "video", params: recorded(), transition: "cut" }]);
  const ready = startDeck(h, data, LAYOUTS, { keys: false, hash: false });
  autoSeek = true;
  for (const v of videos) state(v).auto = true;
  const deck = await ready;
  expect(deck.slides).toEqual([{ id: "demo", holds: 2, appendix: false }]);
  const live = h.querySelector("video")!;
  expect(live.getAttribute("src")).toBe(ref140.url);
  expect(videos.filter((v) => v.getAttribute("src") !== null)).toEqual([live]);
  expect(state(live).calls.filter((c) => c === "load")).toEqual([]);
  expect(deck.state()).toEqual({ slide: 0, hold: 0, playing: false, id: "demo", paused: false });
});

test("through the player: pause() holds the clip and its callouts on clip time, apart from K; the play then settles once", async () => {
  stubFonts();
  const h = host();
  // the card's hold on frame 0, then the clip's end; the caption "Typing" fades in from frame 30
  const data = deckData([{ id: "demo", layout: "video", params: { video: ref140, marks: introMarks(), frame: "plain" }, transition: "cut" }]);
  const ready = startDeck(h, data, LAYOUTS, { keys: false, hash: false });
  autoSeek = true;
  for (const v of videos) state(v).auto = true;
  const deck = await ready;
  const v = h.querySelector("video")!;
  const line = h.querySelector<HTMLElement>(".deck-video-line")!;
  const events: string[] = [];
  deck.on((e) => { if (e.type !== "move") events.push(e.type); });
  const K = () => deck.dispatch({ type: "pause", at: deck.now() });
  const from = touches(v).length;
  const p = deck.next();
  await flush();
  for (let k = 1; k <= 33; k++) present(v, k / 30);
  expect(deck.time()).toBeCloseTo(33 / 30, 6);
  const half = line.style.opacity;
  expect([+half > 0, +half < 1]).toEqual([true, true]);    // mid-fade
  deck.pause(true);
  deck.pause(true);
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: true, id: "demo", paused: true });
  for (let k = 34; k <= 50; k++) present(v, k / 30);
  expect(deck.time()).toBeCloseTo(33 / 30, 6);
  expect(line.style.opacity).toBe(half);
  deck.pause(false);
  for (let k = 34; k <= 50; k++) present(v, k / 30);
  expect(deck.time()).toBeCloseTo(50 / 30, 6);
  expect(line.style.opacity).toBe("1");
  // K's hold is its own: pause(true) and pause(false) neither undo it nor let it go
  K();
  deck.pause(true);
  deck.pause(false);
  expect(deck.state().paused).toBe(true);
  K();
  // K goes on from a hold of pause() too; pause(false) after that does nothing
  deck.pause(true);
  K();
  deck.pause(false);
  expect(deck.state().paused).toBe(false);
  expect(touches(v).slice(from)).toEqual(["play", "pause", "play", "pause", "play", "pause", "play"]);
  for (let k = 51; k <= 138; k++) present(v, k / 30);
  await p;
  expect(touches(v).slice(from + 7)).toEqual(["pause", `currentTime=${+frame(139).toFixed(6)}`]);
  expect(deck.time()).toBeCloseTo(frame(139), 6);
  expect(events).toEqual(["play", "settled"]);
  expect(deck.state()).toEqual({ slide: 0, hold: 1, playing: false, id: "demo", paused: false });
});

test("frames: plain on a paper sheet, browser in the kit's browser frame, bleed across the stage", () => {
  const marks = built(RECORDED, ref140);
  const box = (el: Element) => { const d = (el as HTMLElement).dataset; return { x: +d.x!, y: +d.y!, w: +d.w!, h: +d.h! }; };

  const plain = mountVideo({ video: ref140, marks, frame: "plain" });
  expect(plain.root.querySelector(".layout-video.is-plain > .l-video-plate .l-video-screen > .deck-video > video")).not.toBeNull();
  const p = box(plain.root.querySelector(".deck-video")!);
  const F = GEOMETRY.video.frame;
  // fitted into ctx.content inside its frame, centred, 16:9
  // (data-x/y/w/h are written to 3 decimals)
  expect(p.h).toBeCloseTo(C.h - 2 * F, 2);
  expect(p.w / p.h).toBeCloseTo(16 / 9, 4);
  expect(p.x - C.x).toBeCloseTo(C.x + C.w - (p.x + p.w), 2);
  expect(p.y).toBeCloseTo(C.y + F, 2);

  const browser = mountVideo({ video: ref140, marks, frame: "browser", url: "https://app.example/tasks" });
  const fr = browser.root.querySelector(".layout-video.is-browser > .k-browser")!;
  expect(fr.querySelector(".k-browser-url")!.textContent).toBe("https://app.example/tasks");
  expect(fr.querySelector(".k-browser-screen > .deck-video > video")).not.toBeNull();
  const b = box(browser.root.querySelector(".deck-video")!);
  expect(b.y).toBeCloseTo(C.y + BROWSER_FRAME.outline + BROWSER_FRAME.bar, 2);
  expect(b.h).toBeCloseTo(C.h - 2 * BROWSER_FRAME.outline - BROWSER_FRAME.bar, 2);
  expect(b.w / b.h).toBeCloseTo(16 / 9, 4);

  // bleed: the whole stage, whatever ctx.content is
  const bleed = mountVideo({ video: ref140, marks, frame: "bleed" }, { content: { x: 96, y: 54, w: 1728, h: 972 } });
  expect(box(bleed.root.querySelector(".deck-video")!)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  const layout = bleed.root.querySelector<HTMLElement>(".layout-video.is-bleed")!;
  expect([layout.style.left, layout.style.top, layout.style.width, layout.style.height]).toEqual(["0px", "0px", "1920px", "1080px"]);
  // the video path's caption class is never used
  for (const m of [plain, browser, bleed]) expect(m.root.querySelector(".caption")).toBeNull();
});

test("captions: under the clip, shown from their change and landed at the hold; the spotlight is on its spot at the hold", () => {
  const marks: Mark[] = built([
    { t: 0, caption: "The task list" },
    { t: frame(15), hold: true, spot: { x: 160, y: 200, w: 880, h: 600 } },
    { t: frame(16), spot: null, caption: "Add a task" },
    { t: frame(139), hold: true, spot: { x: 160, y: 584, w: 880, h: 96 }, caption: null },
  ], ref140);
  const m = mountVideo({ video: ref140, marks, frame: "plain" });
  const lines = [...m.root.querySelectorAll<HTMLElement>(".deck-video-note > .deck-video-line")];
  expect(lines.map((l) => l.textContent)).toEqual(["The task list", "Add a task"]);
  const on = (l: HTMLElement) => l.style.visibility !== "hidden" && l.style.opacity === "1";
  const off = (l: HTMLElement) => l.style.visibility === "hidden" && l.style.opacity === "0";
  const note = m.root.querySelector<HTMLElement>(".deck-video-note")!;
  const shown = (m.root.querySelector(".deck-video") as HTMLElement).dataset;
  // under the clip's sheet, as wide as it
  expect(parseFloat(note.style.top)).toBeCloseTo(+shown.y! - C.y + +shown.h! + GEOMETRY.video.frame + GEOMETRY.video.gap, 6);
  const tl = m.out.tl;
  tl.time(0);
  expect(lines.every(off)).toBe(true);
  tl.time(frame(15));
  expect([on(lines[0]!), off(lines[1]!)]).toEqual([true, true]);
  // the spot has landed on the first hold: the ring at the mapped box, padded
  const ring = m.root.querySelector(".k-spot-ring")!;
  const s = +shown.w! / 1920;
  expect(+ring.getAttribute("x")!).toBeCloseTo(160 * s - GEOMETRY.video.pad, 2);
  expect(+ring.getAttribute("width")!).toBeCloseTo(880 * s + 2 * GEOMETRY.video.pad, 2);
  expect((m.root.querySelector(".k-spotlight") as SVGElement).style.opacity).toBe("1");
  tl.time(2);
  expect([off(lines[0]!), on(lines[1]!)]).toEqual([true, true]);
  expect((m.root.querySelector(".k-spotlight") as SVGElement).style.opacity).toBe("0");
  tl.time(frame(139));
  expect(lines.every(off)).toBe(true);
  expect(+ring.getAttribute("y")!).toBeCloseTo(584 * s - GEOMETRY.video.pad, 2);
  // bleed: the note sits over the clip, near the stage's bottom edge
  const b = mountVideo({ video: ref140, marks, frame: "bleed" });
  const bn = b.root.querySelector<HTMLElement>(".deck-video-note")!;
  expect(bn.style.bottom).toBe(`${GEOMETRY.video.bottom}px`);
  expect(bn.style.left).toBe(`${SAFE.left}px`);
});

test("captionAt: top sets a bleed clip's caption sheet GEOMETRY.video.top px under the stage's top edge; bottom is as before", () => {
  const marks = built([{ t: 0, caption: "The task list" }, { t: frame(15), hold: true }], ref140);
  const note = (extra: Record<string, unknown>) => mountVideo({ video: ref140, marks, frame: "bleed", ...extra }).root.querySelector<HTMLElement>(".deck-video-note")!;
  const top = note({ captionAt: "top" });
  expect([top.style.top, top.style.bottom, top.style.left]).toEqual([`${GEOMETRY.video.top}px`, "", `${SAFE.left}px`]);
  expect(top.classList.contains("is-top")).toBe(true);
  // the same sheet, the same width and height: only the edge it keeps to changes
  expect(top.querySelector(".deck-video-line")!.textContent).toBe("The task list");
  const bottom = note({ captionAt: "bottom" });
  const none = note({});
  expect(bottom.style.cssText).toBe(none.style.cssText);
  expect(bottom.className).toBe(none.className);
  expect([none.style.bottom, none.style.top]).toEqual([`${GEOMETRY.video.bottom}px`, ""]);
  expect(none.classList.contains("is-top")).toBe(false);
  expect([top.style.width, top.style.height]).toEqual([none.style.width, none.style.height]);
});

const CARD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#e3a92b"/></svg>';
const INTRO = { kicker: "Demo 2 of 2 · Blocked", title: "Close a task that is still open", sub: "A team lead · Tasks, the task's page", icon: CARD_SVG };
/** Holds on frame 0 (the card), then the clip's end; a spot and a caption between them. */
const introMarks = () => built([
  { t: 0, hold: true },
  { t: frame(30), spot: { x: 160, y: 200, w: 880, h: 600 }, caption: "Typing" },
], ref140);

test("intro: a card over the dimmed clip, opaque up to the first hold, faded out after it, back when the timeline returns", () => {
  const G = GEOMETRY.video;
  for (const fr of ["plain", "browser", "bleed"] as const) {
    const m = mountVideo({ video: ref140, marks: introMarks(), frame: fr, ...(fr === "browser" ? { url: "https://app.example/tasks" } : {}), intro: INTRO });
    expect(m.out.holds!.length).toBe(2);
    const overlay = m.root.querySelector<HTMLElement>(".deck-video-intro")!;
    // on the clip only: inside the screen that holds the clip and the spotlight, over both
    const screen = m.root.querySelector(".deck-video")!.parentElement!;
    expect(overlay.parentElement).toBe(screen);
    expect(screen.lastElementChild).toBe(overlay);
    expect(screen.querySelector(".k-spotlight")!.compareDocumentPosition(overlay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the scrim: the deck ink at the spotlight's dim (styles.css: its background)
    const scrim = overlay.querySelector<HTMLElement>(":scope > .deck-video-scrim")!;
    expect(scrim.style.opacity).toBe(String(G.dim));
    expect((screen.querySelector(".k-spot-dim") as SVGElement).style.cssText).toContain(`fill-opacity: ${G.dim}`);
    // the card: a paper sheet, the icon left of the text column (kicker, title, sub)
    const card = overlay.querySelector<HTMLElement>(":scope > .deck-video-card.d-plate")!;
    expect([...card.children].map((c) => c.classList[1] ?? c.classList[0])).toEqual(["l-icon", "deck-video-card-text"]);
    const col = card.querySelector(".deck-video-card-text")!;
    expect([...col.children].map((c) => [c.className, c.textContent])).toEqual([
      ["deck-video-kicker", INTRO.kicker], ["deck-video-title", INTRO.title], ["deck-video-sub", INTRO.sub],
    ]);
    // at most GEOMETRY.video.card wide, and never closer than `inset` to the clip's sides
    const w = +(m.root.querySelector(".deck-video") as HTMLElement).dataset.w!;
    expect(card.style.maxWidth).toBe(`${+Math.min(G.card, w - 2 * G.inset).toFixed(3)}px`);
    expect(m.root.querySelector(".caption")).toBeNull();

    const on = () => overlay.style.opacity === "1" && overlay.style.visibility !== "hidden";
    const off = () => overlay.style.opacity === "0" && overlay.style.visibility === "hidden";
    const h0 = m.out.holds![0]!;
    expect(h0).toBeCloseTo(frame(0), 9);
    const tl = m.out.tl;
    expect(on()).toBe(true);                       // as mounted
    tl.time(h0);
    expect(on()).toBe(true);
    tl.time(h0 + VIDEO.fade / 2);
    expect(+overlay.style.opacity).toBeCloseTo(0.5, 2);
    tl.time(h0 + VIDEO.fade + 1e-3);
    expect(off()).toBe(true);
    tl.time(m.out.holds![1]!);
    expect(off()).toBe(true);
    tl.time(h0);                                   // back to hold 1
    expect(on()).toBe(true);
    tl.time(0);
    expect(on()).toBe(true);
  }
});

test("intro: without an icon the card holds the text column only; the fade ends by the next hold when that comes sooner", () => {
  const marks = built([{ t: 0, hold: true }, { t: frame(5), hold: true }], ref140);
  const m = mountVideo({ video: ref140, marks, frame: "bleed", intro: { title: "Add a task" } });
  const card = m.root.querySelector(".deck-video-card")!;
  expect(card.querySelector(".l-icon")).toBeNull();
  expect([...card.querySelectorAll(".deck-video-card-text > *")].map((e) => e.className)).toEqual(["deck-video-title"]);
  const overlay = m.root.querySelector<HTMLElement>(".deck-video-intro")!;
  const [h0, h1] = m.out.holds!;
  m.out.tl.time(h0!);
  expect(overlay.style.opacity).toBe("1");
  m.out.tl.time(h1!);
  expect([overlay.style.opacity, overlay.style.visibility]).toEqual(["0", "hidden"]);
  // a slide without intro has no overlay
  expect(mountVideo(recorded()).root.querySelector(".deck-video-intro, .deck-video-scrim")).toBeNull();
});

test("intro: a settle sets the card to its target's state at once, before the seek lands (no card flash on a jump in)", async () => {
  // the player shows the slide right after it asks for the settle; the timeline moves only when the clip has the frame
  const m = mountVideo({ video: ref140, marks: introMarks(), frame: "bleed", intro: INTRO });
  m.out.enter!();
  const d = m.out.driver!;
  const [h0, h1] = m.out.holds!;
  const overlay = m.root.querySelector<HTMLElement>(".deck-video-intro")!;
  const on = () => [overlay.style.opacity, overlay.style.visibility];
  expect(on()).toEqual(["1", "inherit"]);          // as mounted: time 0
  // to the end hold (a jump, a reload there, ← from the next slide): the card is off at once, the clock still at 0
  const p = d.settle(h1!);
  expect(on()).toEqual(["0", "hidden"]);
  expect(m.out.tl.time()).toBe(0);
  seeked(m.video);
  present(m.video, Math.floor(h1! * 30) / 30);
  await p;
  expect(m.out.tl.time()).toBeCloseTo(h1!, 9);
  expect(on()).toEqual(["0", "hidden"]);
  // back to hold 1: on at once, before the seek lands
  const q = d.settle(h0!);
  expect(on()).toEqual(["1", "inherit"]);
  expect(m.out.tl.time()).toBeCloseTo(h1!, 9);
  // superseded by a settle to the end before it lands: that one's state wins, and the first never moves the clock
  const r = d.settle(h1!);
  expect(on()).toEqual(["0", "hidden"]);
  expect(await settled(q)).toBe(true);
  seeked(m.video);
  present(m.video, Math.floor(h1! * 30) / 30);
  await r;
  expect(m.out.tl.time()).toBeCloseTo(h1!, 9);
  expect(on()).toEqual(["0", "hidden"]);
});

test("a mount off the stage (the player's probe) loads nothing; the video layout is deterministic", () => {
  const probe = mountVideo(recorded(), { detached: true });
  expect(probe.video.getAttribute("src")).toBeNull();
  expect(touches(probe.video)).toEqual([]);
  probe.out.dispose!();
  expect(state(probe.video).calls).toEqual([]);
  const params = { video: ref140, marks: built([{ t: 0, caption: "The task list" }, ...RECORDED], ref140), frame: "browser", url: "https://app.example/tasks" };
  expectDeterministic(() => {
    const m = mountVideo(params, { detached: true });
    return { el: m.root, tl: m.out.tl };
  }, [0, 0.1, 0.3, frame(15), frame(16), 0.8, 2, 4.3, frame(139)]);
  const intro = { video: ref140, marks: introMarks(), frame: "bleed", captionAt: "top", intro: INTRO };
  expectDeterministic(() => {
    const m = mountVideo(intro, { detached: true });
    return { el: m.root, tl: m.out.tl };
  }, [0, frame(0), 0.1, 0.2, 0.4, frame(30), 2, frame(139)]);
});

// ---- browserFrame -------------------------------------------------------------------------------------------------

test("browserFrame's screenBox is inside its box and keeps 16:9 when asked", () => {
  const ctx = textCtx(["https://app.example"]);
  const o = { x: 100, y: 50, w: 1200, h: 600 };
  const inside = (s: Box) => s.x >= o.x && s.y >= o.y && s.x + s.w <= o.x + o.w + 1e-9 && s.y + s.h <= o.y + o.h + 1e-9;
  const plain = browserFrame({ ...o, url: "https://app.example" }, ctx);
  expect(inside(plain.screenBox)).toBe(true);
  expect(plain.screenBox).toEqual({ x: 103, y: 50 + 3 + BROWSER_FRAME.bar, w: 1194, h: 600 - 6 - BROWSER_FRAME.bar });
  expect(plain.el.querySelectorAll(".k-browser-dot").length).toBe(3);
  expect(plain.el.querySelector(".k-browser-url")!.textContent).toBe("https://app.example");
  expect(plain.screen.style.height).toBe(`${600 - 6 - BROWSER_FRAME.bar}px`);
  // 16:9: as large as fits, centred in the box
  const wide = browserFrame({ ...o, aspect: 16 / 9 });
  const s = wide.screenBox;
  expect(inside(s)).toBe(true);
  expect(s.w / s.h).toBeCloseTo(16 / 9, 9);
  expect(s.h).toBeCloseTo(600 - 6 - BROWSER_FRAME.bar, 9);
  expect(s.x - o.x).toBeCloseTo(o.x + o.w - (s.x + s.w), 9);
  const tall = browserFrame({ ...o, w: 400, aspect: 16 / 9 });
  expect(tall.screenBox.w).toBeCloseTo(400 - 6, 9);
  expect(tall.screenBox.w / tall.screenBox.h).toBeCloseTo(16 / 9, 9);
  // static unless asked for an entrance
  expect(wide.tl.duration()).toBe(0);
  const entering = browserFrame({ ...o, at: 1 });
  entering.tl.time(0.5);
  expect(entering.el.style.visibility).toBe("hidden");
  entering.tl.time(2);
  expect(entering.el.style.opacity).toBe("1");
  expect(() => browserFrame({ ...o, url: "https://app.example" })).toThrow(/needs ctx/);
});

