// Video slides (spec §8.3): the marks compiled into holds, rate spans and callouts, and VideoPart, the <video>
// element with the Driver that makes it the slide's clock. Browser code. compileMarks is pure; VideoPart is player
// machinery (like driver.ts), so it may use the element's events, timers and frame callbacks.
// Timeline time is clip time: the layout's timeline holds only the callouts, and on every frame the video presents
// the driver sets the timeline to that frame's media time. At a hold the clip is paused and seeked to the hold's
// frame centre, so the frame on screen is exactly the frame of the mark, however the step ended (played to it,
// pressed through, jumped to, reloaded).
import type { SpotStop } from "../../kit/spotlight.ts";
import { clamp, htmlEl, n3, type Box, type Timeline } from "../../kit/util.ts";
import { MOTION } from "./motion.ts";
import type { Driver, Mark, VideoRef } from "./types.ts";

/**
 * fps: the clip's frame rate (the build encodes every clip at 30); move: the spotlight's move onto a spot (and its
 * fade on and off); fade: a caption change (the old one out in the first half, the new one in the second);
 * frameWait: ms a settle waits for the seeked frame to be presented (browsers that present none while paused);
 * loadWait: ms a settle waits for the clip to load and for a seek to finish, so a broken clip never holds the deck;
 * resubmit: display frames on which a settle, its seek landed, has the clip submit its frame again (videoPart).
 */
export const VIDEO = { fps: 30, move: MOTION.enter, fade: 0.3, frameWait: 500, loadWait: 5000, resubmit: 3 } as const;

export interface RateSpan { from: number; to: number; rate: number }
export interface CompiledMarks {
  /** Hold times, ascending, each the centre of its frame; the last is the clip's last frame (`end`). */
  holds: number[];
  /** The slide timeline's length: the centre of the clip's last frame, where the last hold is. */
  end: number;
  /** Playback rates covering [0, end] in order. */
  spans: RateSpan[];
  /** The spotlight's stops (boxes in `shown` px): a stop starts at `at` and lands `move` later. */
  spots: SpotStop[];
  /** The spotlight's move for these stops: VIDEO.move, or less where two holds leave less room for one. */
  move: number;
  /** Caption changes: from `at`, over `dur`, the caption becomes `text` (null: none). */
  captions: { at: number; text: string | null; dur: number }[];
}

const fps = VIDEO.fps;
const centre = (k: number) => (k + 0.5) / fps;
/**
 * The index of the frame shown at `s` seconds: a frame's media time (its start, k/30, from a frame callback) and any
 * time inside it (a frame centre, a playback position) give k; the slack absorbs rounding in the container's times.
 */
const frameAt = (s: number) => Math.floor(s * fps + 1e-3);
/** Holds and marks closer than this are at the same time. */
const EPS = 1e-6;
const sameBox = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** One moment of the clip: the marks on one frame, merged in order (a later field wins; a hold if any is one). */
interface Moment { k: number; t: number; hold: boolean; spot?: Box | null; caption?: string | null; rate?: number }

/**
 * The marks of a video slide as the player and the layout use them. Every mark moves to the centre of its frame
 * (the build has already done so; this keeps raw marks right too) and the marks of one frame act as one. The clip's
 * last frame is always a hold (added only when no hold is there: built marks have it).
 * A callout change (a spot, a caption) lands by the first hold at or after its mark and never starts before the hold
 * that comes before it: at every hold, what is on screen is the full result of the marks up to it. A change made at a
 * hold lands on it (it starts that long before); a change between holds starts at its mark, earlier only when the
 * next hold is too close. When two holds are closer than VIDEO.move, the slide's spotlight moves that much faster.
 * Two changes squeezed onto the same start time: the later one wins. Spot boxes go from source pixels
 * (`video.source`) to `shown`, the box the clip is displayed in.
 */
export function compileMarks(marks: Mark[], video: VideoRef, shown: Box): CompiledMarks {
  const last = Math.max(0, Math.round(video.duration * fps) - 1);
  const end = centre(last);
  const moments: Moment[] = [];
  for (const m of marks) {
    const k = clamp(Math.round(m.t * fps - 0.5), 0, last);
    let at = moments[moments.length - 1];
    if (!at || at.k !== k) moments.push(at = { k, t: centre(k), hold: false });
    if (m.hold) at.hold = true;
    if (m.spot !== undefined) at.spot = m.spot;
    if (m.caption !== undefined) at.caption = m.caption;
    if (m.rate !== undefined) at.rate = m.rate;
  }
  if (!moments.some((m) => m.hold && m.k === last)) {
    const tail = moments[moments.length - 1];
    if (tail && tail.k === last) tail.hold = true;
    else moments.push({ k: last, t: end, hold: true });
  }
  const holds = moments.filter((m) => m.hold).map((m) => m.t);

  // a change at time t lands by hi (the first hold at or after t) and starts no earlier than lo (the hold before t)
  const window = (t: number) => {
    const hi = holds.find((h) => h >= t - EPS) ?? end;
    let lo = 0;
    for (const h of holds) if (h < t - EPS) lo = h;
    return { lo, hi };
  };
  const startIn = (t: number, dur: number) => {
    const { lo, hi } = window(t);
    return Math.max(lo, Math.min(t, hi - dur));
  };

  const spans: RateSpan[] = [{ from: 0, to: end, rate: 1 }];
  for (const m of moments) {
    if (m.rate === undefined) continue;
    const cur = spans[spans.length - 1]!;
    if (m.rate === cur.rate) continue;
    if (m.t - cur.from < EPS || m.k === 0) {
      cur.rate = m.rate;
      continue;
    }
    cur.to = m.t;
    spans.push({ from: m.t, to: end, rate: m.rate });
  }

  const sx = shown.w / video.source.w;
  const sy = shown.h / video.source.h;
  const map = (b: Box): Box => ({ x: shown.x + b.x * sx, y: shown.y + b.y * sy, w: b.w * sx, h: b.h * sy });
  const spotChanges: { t: number; box: Box | null }[] = [];
  let spot: Box | null = null;
  for (const m of moments) {
    if (m.spot === undefined) continue;
    const box = m.spot ? map(m.spot) : null;
    if (sameBox(box, spot)) continue;
    spot = box;
    spotChanges.push({ t: m.t, box });
  }
  let move: number = VIDEO.move;
  for (const c of spotChanges) {
    const { lo, hi } = window(c.t);
    move = Math.min(move, hi - lo);
  }
  const spots: SpotStop[] = [];
  for (const c of spotChanges) {
    const at = startIn(c.t, move);
    while (spots.length && spots[spots.length - 1]!.at >= at - EPS) spots.pop();
    spots.push({ at, box: c.box });
  }

  const captions: CompiledMarks["captions"] = [];
  let caption: string | null = null;
  for (const m of moments) {
    if (m.caption === undefined || m.caption === caption) continue;
    caption = m.caption;
    const { lo, hi } = window(m.t);
    const dur = Math.min(VIDEO.fade, hi - lo);
    const at = startIn(m.t, dur);
    while (captions.length && captions[captions.length - 1]!.at >= at - EPS) captions.pop();
    captions.push({ at, text: m.caption, dur });
  }
  return { holds, end, spans, spots, move, captions };
}

/** The rate of the span `t` lies in. */
export function rateAt(spans: RateSpan[], t: number): number {
  for (const s of spans) if (t < s.to - EPS) return s.rate;
  return spans[spans.length - 1]?.rate ?? 1;
}

export interface VideoPart {
  /** `div.deck-video` at the box, holding the <video> */
  el: HTMLElement;
  video: HTMLVideoElement;
  /** Starts loading the clip (sets its src); the first activate() does it too. */
  preload(): void;
  /** The slide is the current one: the driver acts from now on. */
  activate(): void;
  /** Pauses, and makes the driver ignore every call until activate(). */
  deactivate(): void;
  /** Releases the clip (the slide is unmounted). */
  dispose(): void;
  /** The slide's clock: `tl` follows the clip; `spans` are its playback rates. One driver per part. */
  driver(tl: Timeline, spans: RateSpan[]): Driver;
}

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?(cb: (now: number, meta: { mediaTime: number }) => void): number;
  cancelVideoFrameCallback?(id: number): void;
};

/**
 * A clip in `box` (px of the element it is appended to): `<video muted playsinline preload="auto">`, nothing done to
 * it until activate() (or preload(), which only sets its src: a slide mounted ahead loads its clip, a probe mount
 * never does). Driver:
 * - playTo(t): plays at the rate of the current span; on every frame the clip presents, the timeline is set to that
 *   frame's media time and the rate to its span's. One frame before the hold's frame (or as many as the clip moves
 *   per presented frame at a high rate) it pauses and settles on t, so the picture never runs past the hold. A play()
 *   that is refused is tried again once, when the clip can play; refused again, the step jumps to t.
 * - settle(t): pause, seek to t (skipped when the clip already shows t), wait for `seeked` and one presented frame
 *   (at most VIDEO.frameWait ms; none while the slide is hidden), have the clip submit that frame again (resubmit,
 *   below), then the timeline to t.
 * - cancel(): stops a playTo where it is, paused; togglePause() pauses and resumes the playTo in flight.
 * Every promise resolves, also when a newer call, cancel() or deactivate() supersedes it; a superseded call never
 * moves the timeline again.
 */
export function videoPart(ref: VideoRef, box: Box): VideoPart {
  const el = htmlEl("div", `left:${n3(box.x)}px;top:${n3(box.y)}px;width:${n3(box.w)}px;height:${n3(box.h)}px`, "deck-video");
  const video = el.ownerDocument.createElement("video") as FrameVideo;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("preload", "auto");
  video.setAttribute("disablepictureinpicture", "");
  video.setAttribute("disableremoteplayback", "");
  el.append(video);

  let active = false;
  let loaded = false;
  let tlRef: Timeline | null = null;
  let spans: RateSpan[] = [{ from: 0, to: ref.duration, rate: 1 }];
  /** Bumped by every call that supersedes what is in flight. */
  let gen = 0;
  /** The call in flight: its promise's resolve, and for a playTo its target and pause state. */
  let op: { gen: number; done: () => void; play?: { t: number; paused: boolean; settling: boolean; retried: boolean } } | null = null;
  let stopLoop: (() => void) | null = null;

  const win = () => el.ownerDocument.defaultView;
  const preload = () => {
    if (loaded) return;
    loaded = true;
    video.setAttribute("src", ref.url);
  };
  const tl = () => tlRef!;
  const show = (t: number) => { tlRef?.time(t); };

  /** Resolves whatever is in flight and makes its continuations stale. */
  function supersede(): void {
    gen++;
    stopLoop?.();
    stopLoop = null;
    const o = op;
    op = null;
    o?.done();
  }

  function pause(): void {
    if (!video.paused) video.pause();
  }

  /** Resolves on the first of `events` on the video, or after `ms`; true when an event came. */
  function once(events: string[], ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (hit: boolean) => {
        for (const e of events) video.removeEventListener(e, onEvent);
        clearTimeout(timer);
        resolve(hit);
      };
      const onEvent = () => finish(true);
      for (const e of events) video.addEventListener(e, onEvent);
      timer = setTimeout(() => finish(false), ms);
    });
  }

  /** Calls `cb` with the media time of the next frame the clip presents; returns its cancel. */
  function nextFrame(cb: (mediaTime: number) => void): () => void {
    if (typeof video.requestVideoFrameCallback === "function") {
      const id = video.requestVideoFrameCallback((_now, meta) => cb(meta.mediaTime));
      return () => video.cancelVideoFrameCallback?.(id);
    }
    // no frame callbacks (an older browser): poll the playback position once per display frame
    const w = win()!;
    const id = w.requestAnimationFrame(() => cb(video.currentTime));
    return () => w.cancelAnimationFrame(id);
  }

  /** Is the clip drawn on screen (its slide visible, the window shown)? Where the browser cannot tell: yes. */
  function onScreen(): boolean {
    if (el.ownerDocument.visibilityState === "hidden") return false;
    const check = (video as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean }).checkVisibility;
    return typeof check !== "function" || check.call(video, { visibilityProperty: true, opacityProperty: true });
  }

  /** Resolves at the next display frame, or after VIDEO.frameWait ms (a window that paints none). */
  function displayFrame(): Promise<void> {
    const w = win()!;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        w.cancelAnimationFrame(id);
        resolve();
      };
      const timer = setTimeout(done, VIDEO.frameWait);
      const id = w.requestAnimationFrame(done);
    });
  }

  /** Asks for a frame callback and drops it: Chrome then submits the clip's current frame again (see resubmit). */
  function ask(): void {
    if (typeof video.requestVideoFrameCallback === "function") video.cancelVideoFrameCallback?.(video.requestVideoFrameCallback(() => {}));
  }

  /**
   * After a seek of the paused clip has landed: ask() on this display frame and the next VIDEO.resubmit − 1, then
   * resolve one display frame after the last. Chrome (measured on 152 and 158, headless and in a window) drops the
   * frame a seek presents when the clip's previous frame, often its first, decoded on load a few ms before, still
   * waits for the compositor's ack: the frame callback reports the seeked frame presented, but the screen keeps the
   * old one until the clip submits again, at its next frame-callback request or 1 s later. Opened or reloaded on a
   * hold, up to 4 pages in 10 showed frame 0 when the deck was ready; with this, none in 2,400 (Chrome 158 and the
   * HyperFrames shell, file:// and http, also a goto onto the slide). An ask() once the frame is on screen does
   * nothing. False when superseded; nothing while the clip is not on screen.
   */
  async function resubmit(my: number): Promise<boolean> {
    for (let k = 0; k < VIDEO.resubmit; k++) {
      if (my !== gen) return false;
      if (!onScreen()) return true;
      ask();
      await displayFrame();
    }
    return my === gen;
  }

  /** The seek of a settle: resolves when the frame of `t` is on screen (or the waits ran out). False when superseded. */
  async function seek(t: number, my: number): Promise<boolean> {
    pause();
    if (video.readyState < 2 && !video.error) await once(["loadeddata", "error"], VIDEO.loadWait);
    if (my !== gen) return false;
    if (video.error || video.readyState < 2) return true;
    if (!video.seeking && Math.abs(video.currentTime - t) < 1e-3) {
      // the settle that seeked here may have been superseded before its resubmit: one ask() covers that, at once
      if (onScreen()) ask();
      return true;
    }
    let framed = false;
    let seeked = false;
    let frameDone: (() => void) | null = null;
    // asked before the seek starts: the frame it presents may come before `seeked` does. Before `seeked`, only t's
    // own frame counts (a frame a play queued before the pause may still be presented); after it, any frame does.
    const want = frameAt(t);
    const onFrame = (mediaTime: number) => {
      if (seeked || frameAt(mediaTime) === want) {
        framed = true;
        if (seeked) frameDone?.();
        return;
      }
      cancelFrame = nextFrame(onFrame);
    };
    let cancelFrame = nextFrame(onFrame);
    const seekedOnce = once(["seeked"], VIDEO.loadWait);
    video.currentTime = t;
    await seekedOnce;
    seeked = true;
    if (my !== gen) {
      cancelFrame();
      return false;
    }
    if (!framed && onScreen()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, VIDEO.frameWait);
        frameDone = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    cancelFrame();
    return resubmit(my);
  }

  /** Settles on `t` as call `my`; then resolves that call. */
  function finishAt(t: number, my: number): void {
    seek(t, my).then((current) => {
      if (!current || my !== gen) return;
      show(t);
      const o = op;
      op = null;
      o?.done();
    }, (e) => {
      console.error("deck: video settle:", e);
      if (my !== gen) return;
      const o = op;
      op = null;
      o?.done();
    });
  }

  /** play(), tried again once (when the clip can play) if it is refused; refused again, the step jumps to its target. */
  function start(my: number): void {
    const p = op?.play;
    if (!p) return;
    // a refusal that no longer matters: the call was superseded, paused (pause() aborts a pending play()) or is settling
    const stale = () => my !== gen || p.paused || p.settling;
    const attempt = (again: boolean) => {
      let r: Promise<void> | undefined;
      try {
        r = video.play();
      } catch {
        r = Promise.reject(new Error("play() threw"));
      }
      r?.catch(() => {
        if (stale()) return;
        if (again) {
          p.settling = true;
          stopLoop?.();
          stopLoop = null;
          finishAt(p.t, my);
          return;
        }
        p.retried = true;
        if (video.readyState >= 3) attempt(true);
        else once(["canplay"], VIDEO.loadWait).then(() => { if (!stale()) attempt(true); });
      });
    };
    attempt(p.retried);
  }

  /** Follows the clip frame by frame until one frame before `t`'s frame, then settles on t. */
  function follow(my: number): void {
    const p = op?.play;
    if (!p) return;
    const target = frameAt(p.t);
    let lastK: number | null = null;
    let ahead = Math.max(1, Math.ceil(video.playbackRate / 2));
    let cancel: (() => void) | null = null;
    const onEnded = () => frame(Number.POSITIVE_INFINITY);
    const stop = () => {
      cancel?.();
      cancel = null;
      video.removeEventListener("ended", onEnded);
    };
    function frame(mediaTime: number): void {
      cancel = null;
      if (my !== gen || p!.paused || p!.settling) return;
      const k = Number.isFinite(mediaTime) ? frameAt(mediaTime) : target;
      if (lastK !== null && k > lastK) ahead = clamp(k - lastK, 1, 8);
      lastK = k;
      if (Number.isFinite(mediaTime)) tl().time(Math.min(mediaTime, p!.t));
      const rate = rateAt(spans, Number.isFinite(mediaTime) ? mediaTime : p!.t);
      if (video.playbackRate !== rate) video.playbackRate = rate;
      if (k + ahead >= target) {
        p!.settling = true;
        stop();
        stopLoop = null;
        pause();
        finishAt(p!.t, my);
        return;
      }
      cancel = nextFrame(frame);
    }
    video.addEventListener("ended", onEnded);
    cancel = nextFrame(frame);
    stopLoop = stop;
  }

  function driver(timeline: Timeline, given: RateSpan[]): Driver {
    if (tlRef) throw new Error("videoPart: one driver per part");
    tlRef = timeline;
    if (given.length) spans = given;
    return {
      playTo(t) {
        if (!active) return Promise.resolve();
        supersede();
        const my = gen;
        return new Promise<void>((done) => {
          op = { gen: my, done, play: { t, paused: false, settling: false, retried: false } };
          // already on t's frame or the one before it: no play, a settle
          if (frameAt(t) <= frameAt(video.currentTime) + 1 || video.readyState < 1) {
            op.play!.settling = true;
            finishAt(t, my);
            return;
          }
          const rate = rateAt(spans, video.currentTime);
          if (video.playbackRate !== rate) video.playbackRate = rate;
          follow(my);
          start(my);
        });
      },
      settle(t) {
        if (!active) {
          tl().pause().time(t);
          return Promise.resolve();
        }
        supersede();
        tl().pause();
        const my = gen;
        return new Promise<void>((done) => {
          op = { gen: my, done };
          finishAt(t, my);
        });
      },
      cancel() {
        if (!active) return;
        supersede();
        pause();
      },
      togglePause() {
        const p = op?.play;
        if (!active || !p || p.settling) return;
        const my = op!.gen;
        if (p.paused) {
          p.paused = false;
          const rate = rateAt(spans, video.currentTime);
          if (video.playbackRate !== rate) video.playbackRate = rate;
          follow(my);
          start(my);
        } else {
          p.paused = true;
          stopLoop?.();
          stopLoop = null;
          pause();
        }
      },
    };
  }

  return {
    el,
    video,
    preload,
    activate() {
      active = true;
      preload();
    },
    deactivate() {
      if (!active) return;
      supersede();
      pause();
      active = false;
    },
    dispose() {
      if (active) {
        supersede();
        active = false;
      }
      if (!loaded) return;
      loaded = false;
      video.removeAttribute("src");
      video.load();
    },
    driver,
  };
}
