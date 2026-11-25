// The three modes of a narrated talk. MANUAL: the presenter speaks and presses, the narration is silent. NARRATE: the
// presenter presses, and each hold the deck lands on is spoken. AUTO: holds are spoken and the next press is made once
// each one is said. This file decides which hold is spoken and when, when AUTO presses, where a demo clip is held
// still while its narration catches up, what a takeover keeps and what resume picks up, and which keys it claims.
// Browser code with nothing global: the deck handle, the player and the timers come in as arguments, so the tests run
// it on a fake deck.
// It learns what the deck does from the deck's events. A `play` event starts the narration of the hold being played;
// a `settled` event after a jump starts it too, and `settled` is the only sure sign that a play is over. A hold on a
// video slide may be voiced in blocks, one per cue line of its script: a block begins once the spotlight and caption
// of its cue are fully on screen (block 0, the lead, begins at once), and while a block is still being said the clip
// is held just short of the next callout change. The clip's time is read from h.time() every WATCH_MS.
import type { Pos } from "../../runtime/nav.ts";
import type { DeckHandle } from "../../runtime/player.ts";
import type { Mark, VideoRef } from "../../runtime/types.ts";
import { compileMarks, VIDEO } from "../../runtime/video.ts";
import type { Narration, Spoken, Timers } from "./player.ts";

export type Mode = "MANUAL" | "NARRATE" | "AUTO";
/** A clip and one of its sentences, with the clip's sentences as written (for the presenter's list). */
export interface Said extends Spoken { sentences: string[] }
export interface Status {
  mode: Mode;
  /** the mode the last takeover left, which `r` goes back to; MANUAL when there is nothing to go back to */
  previous: Mode;
  /** the clip being said, and its sentence */
  speaking: Said | null;
  /** where the last takeover interrupted the narration; cleared by a resume or by entering a mode */
  cutAt: Said | null;
  /** one line for the presenter's window, such as a missing clip or locked sound; "" when there is nothing to say */
  note: string;
  /** the stale clips of the hold being narrated (voiced from other words than the build's), which keep it silent */
  stale: string[];
}
export interface Modes {
  mode(): Mode;
  /**
   * What the key of mode `m` does (MANUAL takes over). Pressed again while its mode is on and nothing is being said,
   * it speaks the hold on screen from the top.
   */
  set(m: Mode): void;
  takeOver(): void;
  resume(): void;
  on(fn: (s: Status) => void): () => void;
  status(): Status;
  dispose(): void;
}
export type DeckLike = Pick<DeckHandle, "slides" | "on" | "keys" | "state" | "talk" | "time" | "pause" | "advance">;
/** The parts of a slide (DeckData.slides) the modes read. */
export interface SlideInfo { id: string; layout: string; appendix: boolean; params: Record<string, unknown> }
/** One line of the modes' log, read by test drivers and the console. `at`: ms on the timers' clock; `t`: clip seconds. */
export interface Trace { at: number; what: string; key?: string; t?: number; detail?: string }
export interface ModesOptions {
  h: DeckLike;
  slides: SlideInfo[];
  narration: Narration;
  timers: Timers;
  trace?: (e: Trace) => void;
}

/** ms AUTO waits after a hold has been said and the deck has settled before it presses next: within a slide, and onto the next slide. */
const GAP_MS = 600;
const GAP_SLIDE_MS = 1000;
/** ms before AUTO presses next when it starts on a hold that will not be spoken */
const ENTER_MS = 500;
/** ms of quiet before a resumed sentence */
const LEAD_IN_MS = 500;
/** ms AUTO stays on a hold that has no clip, or only stale ones, before it moves on */
const MISSING_MS = 1500;
/** ms between two reads of a demo clip's time */
const WATCH_MS = 50;
const TAKEOVER_FADE_MS = 150;
const CUT_FADE_MS = 40;
/** s after a cue's spotlight and caption are fully on screen before its block begins */
const ARRIVE_PAD = 0.05;
/**
 * s ahead of the next callout change at which a clip is held while the current block is still being said. It covers
 * the 50 ms between reads, the time pause() takes to bite, and a read that comes late on a busy machine. When the next
 * change comes sooner than this after a cue lands, the clip is held as soon as the cue has landed.
 */
const LATE_PAD = 0.6;
/** s a held clip may move on before the hold counts as let go by the presenter (K) */
const RELEASED_S = 0.15;
/** The note on a page that cannot fetch clips at all: one opened from its folder (file://). */
export const NEEDS_SERVER = "narration needs anim deck present";
/** The note on a page served over http whose voice/manifest.json cannot be loaded: no clips have been made for it. */
export const NO_CLIPS = "no clips here yet: anim deck narrate makes them";
/** The note when the browser will not start sound yet. */
export const LOCKED = "sound blocked until the deck window gets a key press";
/** The note for a hold or block whose clip was voiced from other words than the build's script (older or newer). */
export const staleNote = (key: string) => `stale audio for ${key}: voiced from other words than this build's script`;
/** True when `note` is a staleNote. */
export const isStaleNote = (note: string) => /^stale audio for \S+: /.test(note);

/**
 * For each caption of a video slide's marks: `arrive`, the clip time from which its block may be said (its spotlight
 * and caption are fully on screen), and `late`, the clip time the clip may not pass while that block is unsaid (just
 * ahead of the next spotlight or caption change; absent when no change follows, and the block is then said on the
 * last frame). The first mark with a caption wins for that caption.
 * The timing follows compileMarks in runtime/video.ts: a change at t never starts before the hold that comes before t,
 * and has landed by the first hold at or after t, faster than VIDEO.fade or `move` when those holds are close.
 */
export function cuePoints(marks: Mark[], video: VideoRef): Map<string, { arrive: number; late?: number }> {
  const c = compileMarks(marks, video, { x: 0, y: 0, w: 1, h: 1 });
  const last = Math.max(0, Math.round(video.duration * VIDEO.fps) - 1);
  const snap = (t: number) => (Math.min(last, Math.max(0, Math.round(t * VIDEO.fps - 0.5))) + 0.5) / VIDEO.fps;
  const span = (t: number) => {
    let lo = 0;
    for (const h of c.holds) if (h < t - 1e-6) lo = h;
    return { lo, hi: c.holds.find((h) => h >= t - 1e-6) ?? c.end };
  };
  const startIn = (t: number, dur: number) => {
    const { lo, hi } = span(t);
    return Math.max(lo, Math.min(t, hi - dur));
  };
  const fade = (t: number) => {
    const { lo, hi } = span(t);
    return Math.min(VIDEO.fade, hi - lo);
  };
  const sorted = marks.map((m) => ({ ...m, t: snap(m.t) })).sort((a, b) => a.t - b.t);
  const out = new Map<string, { arrive: number; late?: number }>();
  sorted.forEach((m, i) => {
    if (typeof m.caption !== "string" || out.has(m.caption)) return;
    let arrive = startIn(m.t, fade(m.t)) + fade(m.t);
    if (m.spot !== undefined) arrive = Math.max(arrive, startIn(m.t, c.move) + c.move);
    arrive = Math.min(c.end, arrive + ARRIVE_PAD);
    let next = Infinity;
    for (const x of sorted.slice(i + 1)) {
      if (x.t <= m.t + 1e-6) continue; // same frame as m: part of the same change
      if (x.caption !== undefined) next = Math.min(next, startIn(x.t, fade(x.t)));
      if (x.spot !== undefined) next = Math.min(next, startIn(x.t, c.move));
    }
    out.set(m.caption, Number.isFinite(next) ? { arrive, late: Math.max(arrive, next - LATE_PAD) } : { arrive });
  });
  return out;
}

/** A piece of a hold's narration: the whole hold, or one block of a video hold, with its cue times in clip seconds. */
interface Block { key: string; arrive?: number; late?: number }
/** The narration of one hold, while it lasts. */
interface Run {
  pos: Pos;
  /** "<slide id>/<hold number from 1>" */
  key: string;
  blocks: Block[];
  idx: number;
  /** the block, and the sentence in it, the run began from (other than 0 after a resume) */
  first: number;
  from: number;
  /** the deck has settled on this hold: its clip, if any, is over and is never held again */
  settled: boolean;
  speaking: boolean;
  /** waiting out a lead-in, a hold with nothing to play, or a refused play: nothing moves on until it ends */
  waiting: boolean;
  blocked: boolean;
  done: boolean;
  /** a hold the presenter speaks in person, so nothing is played for it: done as soon as it starts */
  covered: boolean;
  /** the deck's count of moves when the run was made */
  moves: number;
  /** AUTO's wait before it presses next, when not the usual one */
  gap?: number;
  timer: number | null;
  watch: number | null;
  /** a hold point the presenter let the clip go past (K): it is not held there a second time */
  skip?: number;
  /** the clip time the run began at: a hold point at or before it is already behind the clip and never used */
  t0: number;
}

const same = (a: Pos, b: Pos) => a.slide === b.slide && a.hold === b.hold;

export function createModes(o: ModesOptions): Modes {
  const { h, narration: n, timers: t } = o;
  let mode: Mode = "MANUAL";
  let previous: Mode = "MANUAL";
  let speaking: Said | null = null;
  let cutAt: Said | null = null;
  let note = "";
  /** true: the note is about a problem with one clip, and goes once the next clip starts */
  let noteClears = false;
  let stale: string[] = [];
  let run: Run | null = null;
  /** a pause(true) of ours that is in effect: the clip time it held at, and the hold point it was for */
  let held: { t: number; limit: number } | null = null;
  /** a play the browser refused, kept for the next key press in the deck window */
  let blocked: { pos: Pos; block: number; sentence: number } | null = null;
  let advanceTimer: number | null = null;
  let retryTimer: number | null = null;
  let loading = false;
  let disposed = false;
  let moves = 0;
  let lastAction: "play" | "jump" | "finish" | null = null;
  const fns: ((s: Status) => void)[] = [];
  const points = new Map<number, Map<string, { arrive: number; late?: number }>>();

  const trace = (what: string, e: Omit<Trace, "at" | "what"> = {}) => {
    try {
      o.trace?.({ at: t.now(), what, ...e });
    } catch {
      // the log must never break the talk
    }
  };
  const status = (): Status => ({ mode, previous, speaking, cutAt, note, stale });
  function emit(): void {
    const s = status();
    for (const fn of [...fns]) {
      try {
        fn(s);
      } catch {
        // a listener that throws does not stop the talk
      }
    }
  }
  function setNote(text: string, clears = false): void {
    note = text;
    noteClears = clears;
    if (text) trace("note", { detail: text });
    emit();
  }
  /** Sets the stale list; true when it changed. */
  function setStale(keys: string[]): boolean {
    if (keys.length === stale.length && keys.every((k, i) => k === stale[i])) return false;
    stale = keys;
    return true;
  }
  const said = (key: string, sentence: number): Said => ({ key, sentence, sentences: n.clip(key)?.sentences.map((s) => s.text) ?? [] });
  const here = () => h.state();
  const holdKey = (p: Pos) => `${o.slides[p.slide]?.id}/${p.hold + 1}`;
  /** `key` is the clip of the whole hold `base`, or one of its numbered blocks. */
  const ofHold = (key: string, base: string) => key === base || (key.startsWith(`${base}/`) && /^\d+$/.test(key.slice(base.length + 1)));

  function cues(slide: number): Map<string, { arrive: number; late?: number }> {
    let c = points.get(slide);
    if (!c) {
      const p = o.slides[slide]!.params as { marks?: Mark[]; video?: VideoRef };
      try {
        c = p.marks && p.video ? cuePoints(p.marks, p.video) : new Map();
      } catch {
        c = new Map();
      }
      points.set(slide, c);
    }
    return c;
  }

  /** The clips of the hold at `p` the player may play, in order: "<id>/<hold>", or its blocks "<id>/<hold>/<n>". */
  function blocksOf(p: Pos): Block[] {
    const s = o.slides[p.slide];
    if (!s) return [];
    const base = holdKey(p);
    const split = n.keys()
      .filter((k) => k !== base && ofHold(k, base))
      .sort((a, b) => Number(a.slice(base.length + 1)) - Number(b.slice(base.length + 1)));
    if (!split.length) return n.has(base) ? [{ key: base }] : [];
    return split.map((key) => {
      const cue = n.clip(key)?.cue;
      if (cue === undefined) return { key };
      const at = s.layout === "video" ? cues(p.slide).get(cue) : undefined;
      if (!at) {
        trace("lost-cue", { key, detail: cue });
        return { key };
      }
      return { key, ...at };
    });
  }

  /** The stale clips of the hold at `p`. */
  const staleOf = (p: Pos): string[] => {
    const base = holdKey(p);
    return n.stale().filter((k) => ofHold(k, base));
  };

  const nextPos = (p: Pos): Pos | null =>
    p.hold + 1 < (h.slides[p.slide]?.holds ?? 0) ? { slide: p.slide, hold: p.hold + 1 } : p.slide + 1 < h.slides.length ? { slide: p.slide + 1, hold: 0 } : null;

  function release(): void {
    if (!held) return;
    held = null;
    h.pause(false);
    trace("release", { t: h.time() });
  }

  function clearAdvance(): void {
    if (advanceTimer !== null) t.clearTimeout(advanceTimer);
    advanceTimer = null;
  }

  /** Ends the current run: its timers and its sound (faded over `fadeMs`). A clip held by us stays held. */
  function endRun(fadeMs = CUT_FADE_MS): void {
    const r = run;
    run = null;
    // even with no run: a play that is still waiting for an earlier fade to finish (playing() is false meanwhile)
    // is called off only by a stop
    n.stop(fadeMs);
    if (!r) return;
    if (r.timer !== null) t.clearTimeout(r.timer);
    if (r.watch !== null) t.clearInterval(r.watch);
  }

  function startRun(pos: Pos, s: { settled: boolean; block?: number; sentence?: number; delay?: number; covered?: boolean; gap?: number }): void {
    endRun();
    // one stale clip silences the whole hold: half a hold in an old wording is worse than none
    const old = s.covered ? [] : staleOf(pos);
    const r: Run = {
      pos: { slide: pos.slide, hold: pos.hold }, key: holdKey(pos), blocks: s.covered || old.length ? [] : blocksOf(pos),
      idx: s.block ?? 0, first: s.block ?? 0, from: s.sentence ?? 0, settled: s.settled, speaking: false, waiting: false,
      // when a hold of ours is still on (a retry after a refused play), its point counts as ahead of the clip
      blocked: false, done: false, covered: !!s.covered, moves, timer: null, watch: null,
      t0: s.settled ? Infinity : held ? Math.min(h.time(), held.limit - 1e-3) : h.time(),
      ...(s.gap === undefined ? {} : { gap: s.gap }),
    };
    run = r;
    const staleChanged = setStale(old);
    if (r.covered) {
      r.done = true;
      trace("covered", { key: r.key });
      if (staleChanged) emit();
      maybeAdvance();
      return;
    }
    trace("run", { key: r.key, detail: r.blocks.map((b) => b.key).join(" ") });
    const wait = (ms: number) => {
      r.waiting = true;
      r.timer = t.setTimeout(() => {
        r.timer = null;
        r.waiting = false;
        tick(r);
      }, ms);
    };
    if (!r.blocks.length) {
      if (old.length) {
        trace("stale", { key: r.key, detail: old.join(" ") });
        setNote(staleNote(r.key), true);
      } else {
        trace("missing", { key: r.key });
        setNote(`no clip for ${r.key}`, true);
      }
      wait(MISSING_MS);
      return;
    }
    if (staleChanged) emit();
    if (!r.settled && r.blocks.some((b) => b.arrive !== undefined || b.late !== undefined)) r.watch = t.setInterval(() => tick(r), WATCH_MS);
    if (s.delay) wait(s.delay);
    else tick(r);
  }

  /** Moves a run along: notices a K release, holds or lets go of the clip, starts the next block, ends the hold. */
  function tick(r: Run): void {
    if (run !== r || r.done) return;
    const now = r.settled ? Infinity : h.time();
    // the clip has moved on from where we held it, so K let it go (or our pause never took): that point is given up
    if (held && now !== Infinity && now > held.t + RELEASED_S) {
      r.skip = held.limit;
      held = null;
      trace("released", { t: now });
    }
    // the clip may not pass the first hold point among the blocks not yet said; points behind the run's start, and
    // the one K gave up, no longer count
    const limit = r.blocks.slice(r.idx).map((b) => b.late).find((l) => l !== undefined && l > r.t0 && l !== r.skip);
    if (held && (r.settled || held.limit !== limit)) release();
    if (!held && !r.settled && limit !== undefined && now >= limit) {
      held = { t: now, limit };
      h.pause(true);
      trace("pause", { key: r.blocks.find((b) => b.late === limit)?.key, t: now });
    }
    if (r.speaking || r.waiting) return;
    if (r.idx >= r.blocks.length) {
      finish(r);
      return;
    }
    const b = r.blocks[r.idx]!;
    if (b.arrive !== undefined && now < b.arrive) return;
    speak(r, b);
  }

  function speak(r: Run, b: Block): void {
    const i = r.idx;
    const from = i === r.first ? r.from : 0;
    r.speaking = true;
    const ahead = r.blocks[i + 1]?.key ?? (() => {
      const p = nextPos(r.pos);
      return p ? blocksOf(p)[0]?.key : undefined;
    })();
    if (ahead) n.preload(ahead);
    const t0 = t.now();
    trace("speak", { key: b.key, ...(r.settled ? {} : { t: h.time() }), ...(from ? { detail: `from sentence ${from + 1}` } : {}) });
    n.play(b.key, from).then((res) => {
      if (run !== r) return;
      r.speaking = false;
      trace("said", { key: b.key, ...(r.settled ? {} : { t: h.time() }), detail: `${res} ${((t.now() - t0) / 1000).toFixed(2)} s` });
      if (res === "stopped") return;
      if (res === "blocked") {
        r.waiting = true;
        r.blocked = true;
        blocked = { pos: r.pos, block: i, sentence: from };
        setNote(LOCKED, true);
        return;
      }
      if (res === "missing") setNote(`no clip for ${b.key}`, true);
      if (res === "stale") setNote(staleNote(b.key), true);
      r.idx = i + 1;
      tick(r);
    });
  }

  function finish(r: Run): void {
    r.done = true;
    if (r.watch !== null) t.clearInterval(r.watch);
    r.watch = null;
    if (held) release();
    trace("done", { key: r.key });
    maybeAdvance();
  }

  /** Why AUTO hands back to NARRATE on `p`, or "" when it may go on. */
  function stopsAt(p: Pos): string {
    const main = h.slides.filter((s) => !s.appendix).length;
    if (h.slides[p.slide]?.appendix) return "back to NARRATE: an appendix slide";
    if (p.slide === main - 1 && p.hold >= (h.slides[p.slide]?.holds ?? 1) - 1) return "back to NARRATE: the last main slide";
    const tk = h.talk();
    if (tk.blank) return "back to NARRATE: the screen is blanked";
    if (tk.overview) return "back to NARRATE: the overview is open";
    return "";
  }

  /** AUTO: once the hold has been said and the deck has settled on it, waits the gap and presses next. */
  function maybeAdvance(): void {
    const r = run;
    if (mode !== "AUTO" || !r || !r.done || !r.settled || advanceTimer !== null) return;
    const st = here();
    if (st.slide !== r.pos.slide || st.hold !== r.pos.hold || st.playing) return;
    const why = stopsAt(r.pos);
    if (why) {
      toNarrate(why);
      return;
    }
    const gap = r.gap ?? (r.pos.hold >= (h.slides[r.pos.slide]?.holds ?? 1) - 1 ? GAP_SLIDE_MS : GAP_MS);
    advanceTimer = t.setTimeout(() => {
      advanceTimer = null;
      if (mode !== "AUTO" || run !== r) return;
      const now = here();
      if (now.slide !== r.pos.slide || now.hold !== r.pos.hold || now.playing) return;
      const why2 = stopsAt(r.pos);
      if (why2) {
        toNarrate(why2);
        return;
      }
      trace("advance", { key: r.key });
      h.advance().catch(() => {});
    }, gap);
  }

  function toNarrate(why: string): void {
    clearAdvance();
    mode = "NARRATE";
    trace("mode", { detail: mode });
    setNote(why);
  }

  /** The hold on screen belongs to the presenter: nothing is played for it, and AUTO presses next after ENTER_MS. */
  function cover(): void {
    const st = here();
    startRun(st, { settled: !st.playing, covered: true, gap: ENTER_MS });
  }

  function releaseHeld(): void {
    if (held) release();
  }

  function load(m: Mode): void {
    if (loading) return;
    loading = true;
    n.ready().then((ok) => {
      loading = false;
      if (disposed) return;
      if (ok) set(m);
      else setNote(n.served() ? NO_CLIPS : NEEDS_SERVER);
    });
  }

  function set(m: Mode): void {
    if (disposed) return;
    if (m === "MANUAL") {
      takeOver();
      return;
    }
    if (!n.loaded()) {
      load(m);
      return;
    }
    if (mode === m) {
      // the key of the mode that is on: speak the hold on screen, unless something is being said
      if (run && !run.done && !run.blocked) return;
      blocked = null;
      const st = here();
      startRun(st, { settled: !st.playing });
      return;
    }
    const from = mode;
    mode = m;
    note = "";
    trace("mode", { detail: mode });
    if (from === "MANUAL") {
      cutAt = null;
      releaseHeld();
      cover();
    } else if (m === "AUTO") {
      if (!run) cover();
      else if (run.done) {
        run.gap = ENTER_MS;
        maybeAdvance();
      }
    } else clearAdvance();
    emit();
  }

  function takeOver(): void {
    if (mode === "MANUAL") return;
    const r = run;
    const p = n.position();
    const cut = p ?? (r && !r.done && !r.covered && r.blocks[r.idx] ? { key: r.blocks[r.idx]!.key, sentence: r.idx === r.first ? r.from : 0 } : null);
    clearAdvance();
    endRun(TAKEOVER_FADE_MS);
    // in MANUAL a clip plays to its end: left held, it would sit frozen and the next press would skip to its end
    releaseHeld();
    blocked = null;
    previous = mode;
    mode = "MANUAL";
    cutAt = cut ? said(cut.key, cut.sentence) : null;
    note = "";
    stale = [];
    trace("takeover", { ...(cut ? { key: cut.key, detail: `sentence ${cut.sentence + 1}` } : {}) });
    emit();
  }

  function resume(): void {
    if (mode !== "MANUAL" || previous === "MANUAL") return;
    const c = cutAt;
    mode = previous;
    cutAt = null;
    note = "";
    trace("mode", { detail: mode });
    const st = here();
    const base = holdKey(st);
    if (c && (c.key === base || c.key.startsWith(`${base}/`))) {
      const bi = blocksOf(st).findIndex((b) => b.key === c.key);
      trace("resume", { key: c.key, detail: `sentence ${c.sentence + 1}` });
      startRun(st, { settled: !st.playing, block: Math.max(0, bi), sentence: bi >= 0 ? c.sentence : 0, delay: LEAD_IN_MS });
    } else {
      releaseHeld();
      cover();
    }
    emit();
  }

  /** After a refused play: a key pressed in the deck window (which unlocks its sound) tries the same hold once more. */
  function retrySoon(): void {
    if (retryTimer !== null) return;
    retryTimer = t.setTimeout(() => {
      retryTimer = null;
      const b = blocked;
      if (!b || (mode !== "NARRATE" && mode !== "AUTO")) return;
      blocked = null;
      const st = here();
      if (!same(st, b.pos)) return;
      trace("retry", { key: holdKey(b.pos) });
      startRun(b.pos, { settled: !st.playing, block: b.block, sentence: b.sentence });
    }, 0);
  }

  const offEvents = h.on((e) => {
    if (e.type === "move") {
      if (e.action === "none") return;
      moves++;
      lastAction = e.action;
      clearAdvance();
      // the step our pause held is over, done or replaced by this one
      held = null;
      blocked = null;
      if (e.source === "key" && mode === "AUTO") toNarrate("back to NARRATE: a key moved the deck");
      if (run && !same(run.pos, e.to)) {
        endRun();
        if (setStale([])) emit();
      }
      return;
    }
    if (mode !== "NARRATE" && mode !== "AUTO") return;
    if (e.type === "play") {
      // a run already made for this very step stays: the hold given to the presenter when the mode came on, or one a
      // mode key started while the step was under way
      if (run && run.moves === moves && same(run.pos, e.to)) return;
      startRun(e.to, { settled: false });
      return;
    }
    if (run && same(run.pos, e.pos)) {
      run.settled = true;
      if (run.watch !== null) t.clearInterval(run.watch);
      run.watch = null;
      tick(run);
      maybeAdvance();
      return;
    }
    if (lastAction === "jump" || lastAction === "finish") startRun(e.pos, { settled: true });
  });

  const offKeys = h.keys((key, e, fromPresenter) => {
    if (!fromPresenter && blocked) retrySoon();
    switch (key) {
      case "n":
      case "a":
        if (!e.repeat) set(key === "n" ? "NARRATE" : "AUTO");
        return true;
      case "x":
        if (mode === "MANUAL") return false;
        if (!e.repeat) takeOver();
        return true;
      case "Escape": {
        const tk = h.talk();
        // Esc that closes the overview, or ends a blank screen, is left to the deck
        if (e.repeat || tk.overview || tk.blank || mode === "MANUAL") return false;
        takeOver();
        return true;
      }
      case "r":
        if (mode !== "MANUAL" || previous === "MANUAL") return false;
        if (!e.repeat) resume();
        return true;
    }
    return false;
  });

  const offPos = n.on((p) => {
    if (p && speaking?.key !== p.key && noteClears) {
      note = "";
      noteClears = false;
    }
    speaking = p ? said(p.key, p.sentence) : null;
    emit();
  });

  return {
    mode: () => mode,
    set,
    takeOver,
    resume,
    on(fn) {
      fns.push(fn);
      return () => {
        const i = fns.indexOf(fn);
        if (i >= 0) fns.splice(i, 1);
      };
    },
    status,
    dispose() {
      if (disposed) return;
      disposed = true;
      offEvents();
      offKeys();
      offPos();
      clearAdvance();
      if (retryTimer !== null) t.clearTimeout(retryTimer);
      endRun(0);
      fns.length = 0;
    },
  };
}
