// Stand-ins for the narration runtime's tests (core/src/deck/narration/runtime): a clock that moves only when a test
// moves it, audio elements that play on that clock, a deck handle that sends the events a test gives it, an in-memory
// store, and a manifest builder. Test code only; the runtime never imports this file.
import type { Manifest } from "../../../src/deck/narration/script.ts";
import type { AudioLike, Store, Timers } from "../../../src/deck/narration/runtime/player.ts";
import type { DeckLike } from "../../../src/deck/narration/runtime/modes.ts";
import type { DeckEvent } from "../../../src/deck/runtime/types.ts";

/** Lets every pending promise callback run (the awaits inside play() and its kin). */
export const flush = () => new Promise<void>((r) => setImmediate(r));

export interface FakeClock extends Timers {
  /** Fires the timers due in the next `ms`, earliest first, letting promises settle after each one; the clock then reads now + ms. */
  advance(ms: number): Promise<void>;
  pending(): number;
}

export function fakeClock(): FakeClock {
  let t = 0;
  let seq = 0;
  const q = new Map<number, { at: number; fn: () => void; every?: number }>();
  const clock: FakeClock = {
    now: () => t,
    setTimeout(fn, ms) {
      q.set(++seq, { at: t + Math.max(0, ms), fn });
      return seq;
    },
    clearTimeout: (id) => { q.delete(id); },
    setInterval(fn, ms) {
      const every = Math.max(1, ms);
      q.set(++seq, { at: t + every, fn, every });
      return seq;
    },
    clearInterval: (id) => { q.delete(id); },
    async advance(ms) {
      const end = t + ms;
      await flush();
      for (;;) {
        let next: [number, { at: number; fn: () => void; every?: number }] | undefined;
        for (const e of q) if (e[1].at <= end && (!next || e[1].at < next[1].at || (e[1].at === next[1].at && e[0] < next[0]))) next = e;
        if (!next) break;
        const [id, job] = next;
        t = Math.max(t, job.at);
        if (job.every) job.at += job.every;
        else q.delete(id);
        job.fn();
        await flush();
      }
      t = end;
      await flush();
    },
    pending: () => q.size,
  };
  return clock;
}

/** An audio element on the fake clock: from play() its currentTime runs with the clock up to its length, then it fires `ended`. */
export class FakeAudio implements AudioLike {
  static all: FakeAudio[] = [];
  /** null: the next play() starts; an error name: it is rejected with that error */
  static refuse: string | null = null;
  src = "";
  preload = "";
  volume = 1;
  paused = true;
  duration: number;
  /** true: it reports that it is waiting for data (readyState 1) */
  starved = false;
  get readyState(): number {
    return !this.src ? 0 : this.starved ? 1 : 4;
  }
  private t0 = 0;
  private base = 0;
  private fns = new Map<string, Set<() => void>>();
  private ender: number | null = null;
  private clock: FakeClock;
  private lengths: Record<string, number>;
  constructor(clock: FakeClock, lengths: Record<string, number>) {
    this.clock = clock;
    this.lengths = lengths;
    this.duration = NaN;
    FakeAudio.all.push(this);
  }
  get currentTime(): number {
    return this.paused ? this.base : Math.min(this.length(), this.base + (this.clock.now() - this.t0) / 1000);
  }
  set currentTime(v: number) {
    this.base = v;
    this.t0 = this.clock.now();
    if (!this.paused) this.arm();
  }
  private length(): number {
    const file = decodeURIComponent(this.src.slice(this.src.lastIndexOf("/") + 1));
    return this.lengths[file] ?? 1;
  }
  private arm(): void {
    if (this.ender !== null) this.clock.clearTimeout(this.ender);
    this.ender = this.clock.setTimeout(() => {
      this.ender = null;
      this.base = this.length();
      this.paused = true;
      this.fire("ended");
    }, Math.max(0, (this.length() - this.base) * 1000));
  }
  play(): Promise<void> {
    if (FakeAudio.refuse) {
      const name = FakeAudio.refuse;
      return Promise.reject(Object.assign(new Error(name), { name }));
    }
    if (!this.src) return Promise.reject(Object.assign(new Error("no src"), { name: "NotSupportedError" }));
    if (this.paused) {
      this.paused = false;
      this.t0 = this.clock.now();
      this.arm();
    }
    return Promise.resolve();
  }
  pause(): void {
    if (this.paused) return;
    this.base = this.currentTime;
    this.paused = true;
    if (this.ender !== null) this.clock.clearTimeout(this.ender);
    this.ender = null;
  }
  load(): void {}
  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
  addEventListener(type: string, fn: () => void): void {
    if (!this.fns.has(type)) this.fns.set(type, new Set());
    this.fns.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.fns.get(type)?.delete(fn);
  }
  fire(type: string): void {
    for (const fn of [...(this.fns.get(type) ?? [])]) fn();
  }
  /** The elements a listener would hear: playing, at a volume above 0. */
  static sounding(): FakeAudio[] {
    return FakeAudio.all.filter((a) => !a.paused && a.volume > 0);
  }
}

export function memoryStore(v: string | null = null): Store & { v: string | null } {
  const s = { v, get: () => s.v, set: (x: string) => { s.v = x; } };
  return s;
}

/**
 * A manifest of clips, each `len` seconds long with `sentences` sentences spread evenly over it, its file named after
 * its key. Every entry carries a `sent` made up from its key, and `sent` holds the same values by key: the script as
 * it is now, for the player's `sent` option. A test makes an entry stale by giving the player a copy of `sent` with
 * that key's value changed or removed.
 */
export function manifestOf(clips: Record<string, { len: number; sentences?: number; cue?: string }>): {
  manifest: Manifest; lengths: Record<string, number>; sent: Record<string, string>;
} {
  const manifest: Manifest = {};
  const lengths: Record<string, number> = {};
  const sent: Record<string, string> = {};
  for (const [key, c] of Object.entries(clips)) {
    const file = `${key.replaceAll("/", "-")}.mp3`;
    const n = c.sentences ?? 1;
    sent[key] = `sent:${key}`;
    manifest[key] = {
      file, sent: sent[key], duration: c.len, ...(c.cue === undefined ? {} : { cue: c.cue }),
      sentences: Array.from({ length: n }, (_, i) => ({ t: 0.06 + (i * c.len) / n, text: `${key} s${i}` })),
    };
    lengths[file] = c.len;
  }
  return { manifest, lengths, sent };
}

export interface FakeDeck extends DeckLike {
  events: (e: DeckEvent) => void;
  /** Offers `key` to every key claim, as a keydown would; true when one of them took it. */
  press(key: string, o?: { repeat?: boolean; fromPresenter?: boolean }): boolean;
  pos: { slide: number; hold: number; playing: boolean };
  t: number;
  blank: boolean;
  overview: boolean;
  calls: string[];
  /** pause(true) holds a play in flight and pause(false) lets it go, like the player's own pause(); k() is the K key. */
  held: boolean;
  k(): void;
  listeners: number;
  claims: number;
}

/** A deck of `slides`. advance() only records the call; a test sends the events that move `pos`. */
export function fakeDeck(slides: { id: string; holds: number; appendix?: boolean }[]): FakeDeck {
  const fns: ((e: DeckEvent) => void)[] = [];
  const claims: ((key: string, e: KeyboardEvent, fromPresenter: boolean) => boolean)[] = [];
  const d: FakeDeck = {
    slides: slides.map((s) => ({ id: s.id, holds: s.holds, appendix: !!s.appendix })),
    pos: { slide: 0, hold: 0, playing: false },
    t: 0, blank: false, overview: false, calls: [], held: false,
    get listeners() { return fns.length; },
    get claims() { return claims.length; },
    on(fn) {
      fns.push(fn);
      return () => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1); };
    },
    keys(fn) {
      claims.push(fn);
      return () => { const i = claims.indexOf(fn); if (i >= 0) claims.splice(i, 1); };
    },
    state: () => ({ slide: d.pos.slide, hold: d.pos.hold, playing: d.pos.playing, id: slides[d.pos.slide]!.id, paused: d.held }),
    talk: () => ({ started: null, slideSince: null, typed: "", blank: d.blank, overview: d.overview }),
    time: () => d.t,
    pause(on) {
      d.calls.push(`pause(${on})`);
      if (d.pos.playing) d.held = on;
    },
    k() { d.held = false; },
    advance() {
      d.calls.push("advance");
      return Promise.resolve();
    },
    events(e) {
      if (e.type === "move" && e.action !== "none") {
        d.pos = { ...e.to, playing: e.action === "play" };
        d.held = false;
      }
      if (e.type === "settled") d.pos = { ...e.pos, playing: false };
      for (const fn of [...fns]) fn(e);
    },
    press(key, o = {}) {
      const e = { repeat: !!o.repeat, preventDefault() {} } as unknown as KeyboardEvent;
      for (const fn of [...claims]) if (fn(key, e, !!o.fromPresenter)) return true;
      return false;
    },
  };
  return d;
}
