// The narration's sound, played in the deck window. `anim deck narrate` leaves one mp3 per clip (a hold, or one block
// of a video hold cut at its cue lines) and a manifest.json beside them; the page reads both from the voice/ folder of
// its own server. At most one clip sounds at any moment. Browser code that touches nothing global: the caller passes
// in the manifest fetch, a maker of audio elements, the clock and its timers, and the volume, so tests run it on fakes.
// The `ended` event of the element ends a clip. The manifest's duration is never used for that, because a browser
// counts a clip a little longer than its decoded length. Timers, not animation frames: frames stop while a window is
// hidden, and in a talk the deck window often sits behind other windows.
// A clip plays only when it was voiced from the script as it stands now. The page is given, by clip key, the hash
// that narrate writes into each manifest entry as `sent`. An entry whose `sent` differs, has none, or belongs to no
// clip of the current script is stale: listed by stale(), never played, never preloaded.
import type { Manifest, ManifestClip } from "../script.ts";

/** What this file uses of an HTMLAudioElement. */
export interface AudioLike {
  src: string;
  preload: string;
  currentTime: number;
  volume: number;
  readonly paused: boolean;
  /** as on HTMLMediaElement: under 3 means the element is short of data */
  readonly readyState: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}
/** A clock in ms and the timers that run on it: the window's in a page, a fake in tests. */
export interface Timers {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  setInterval(fn: () => void, ms: number): number;
  clearInterval(id: number): void;
}
/** One saved text value (the volume). */
export interface Store { get(): string | null; set(v: string): void }

/** The narration's volume from 0 to 1, a linear gain on every clip. */
export interface Master { value(): number; set(v: number): void; on(fn: (v: number) => void): () => void }

/** The localStorage key under which a window keeps the narration volume. */
export const VOLUME_KEY = "deck-narration.volume";
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A volume that starts from what `store` holds (else `initial`) and saves every change there. */
export function createMaster(store: Store | null, initial = 0.5): Master {
  let v = initial;
  try {
    const s = store?.get();
    if (s !== null && s !== undefined && s.trim() !== "" && Number.isFinite(Number(s))) v = clamp01(Number(s));
  } catch {
    // a store that cannot be read counts as empty
  }
  const fns: ((v: number) => void)[] = [];
  return {
    value: () => v,
    set(n) {
      if (!Number.isFinite(n) || clamp01(n) === v) return;
      v = clamp01(n);
      try {
        store?.set(String(v));
      } catch {
        // not saved, but the page keeps using the new value
      }
      for (const fn of [...fns]) {
        try {
          fn(v);
        } catch {
          // a listener that throws does not stop the others
        }
      }
    },
    on(fn) {
      fns.push(fn);
      return () => {
        const i = fns.indexOf(fn);
        if (i >= 0) fns.splice(i, 1);
      };
    },
  };
}

/**
 * The volume's slot in `win`'s localStorage, under VOLUME_KEY. Null when the window has no localStorage or will not
 * hand it out (some browsers refuse it to a page opened from a file).
 */
export function storeOf(win: Pick<Window, "localStorage">): Store | null {
  try {
    const ls = win.localStorage;
    return ls ? { get: () => ls.getItem(VOLUME_KEY), set: (v) => ls.setItem(VOLUME_KEY, v) } : null;
  } catch {
    return null;
  }
}

/**
 * How a play() came out: `ended` (played to its end), `stopped` (cut by stop() or by the next play()), `missing` (the
 * manifest has no such clip, or its file failed to load or stalled), `blocked` (the browser would not start sound: the
 * deck window has had no key press since it loaded), `stale` (voiced from other words than the build's script:
 * refused, nothing played).
 */
export type Played = "ended" | "stopped" | "missing" | "blocked" | "stale";
export interface Spoken { key: string; sentence: number }

export interface Narration {
  /** Fetches the manifest until a fetch succeeds, then never again; false: this page has no narration (yet). */
  ready(): Promise<boolean>;
  loaded(): boolean;
  /** The page can fetch a manifest at all (it is served over http); false on a page opened from its folder. */
  served(): boolean;
  /** The clip can be played: the manifest has it and it is not stale. */
  has(key: string): boolean;
  /** The keys of the clips that can be played. */
  keys(): string[];
  clip(key: string): ManifestClip | undefined;
  /** The manifest's stale clips (voiced from other words than the build's script), sorted: never played. */
  stale(): string[];
  /** Cuts whatever sounds (a 40 ms fade), then plays `key` from the start of its sentence `fromSentence`. */
  play(key: string, fromSentence?: number): Promise<Played>;
  /** Fades out the clip that sounds over `fadeMs` (40 when not given); its play() comes back "stopped" at once. */
  stop(fadeMs?: number): void;
  playing(): boolean;
  /** The clip that sounds and its sentence being said (the latest one that has begun); null in silence. */
  position(): Spoken | null;
  /** Calls `fn` on every change of position(). */
  on(fn: (p: Spoken | null) => void): () => void;
  /** Begins fetching the file of `key` ahead of time, so its play() starts without waiting for the network. */
  preload(key: string): void;
  volume(): number;
  setVolume(v: number): void;
  dispose(): void;
}

export interface NarrationOptions {
  /** fetches manifest.json; null on a page that cannot fetch it (opened from a file) */
  load: (() => Promise<Manifest | null>) | null;
  /** the URL the manifest's file names are relative to, with a trailing "/" */
  base: string;
  audio: () => AudioLike;
  timers: Timers;
  /** the volume; when absent, one of this narration's own that starts at 0.5 and is saved nowhere */
  master?: Master;
  /**
   * The script as it stands now: clip key → the `sent` hash that clip's manifest entry must carry (narrate's hash of
   * the text the voice is given today). An entry that does not match is stale.
   */
  sent: Readonly<Record<string, string>>;
}

/** ms between two looks at the clip that plays (which sentence it is in, whether it still moves) */
const WATCH_MS = 50;
/** ms between two volume steps of a fade */
const FADE_STEP_MS = 10;
/**
 * ms a clip may sit still before it counts as missing, but only while it reports being short of data (readyState
 * under 3). A clip that has its data and still moves slowly is on a sound device that drains slowly: it is late, not
 * missing, and is never cut.
 */
const STALL_MS = 6000;
/** at most this many clips preloaded at a time */
const PRELOADS = 3;

/** The manifest as fetched, kept only as an object of clips that each have a file and a list of sentences. */
function clean(raw: unknown): Manifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Manifest = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const c = v as Partial<ManifestClip> | null;
    if (!c || typeof c.file !== "string" || !Array.isArray(c.sentences)) continue;
    out[k] = { ...c, sentences: c.sentences.filter((s) => s && typeof s.t === "number" && typeof s.text === "string") } as ManifestClip;
  }
  return Object.keys(out).length ? out : null;
}

export function createNarration(o: NarrationOptions): Narration {
  const vol = o.master ?? createMaster(null);
  const t = o.timers;
  /** the clips that may be played; null until a manifest has loaded */
  let manifest: Manifest | null = null;
  let staleKeys = new Set<string>();
  let loading: Promise<boolean> | null = null;
  /** counts every play() and stop(): a play that finds another count when its wait is over was overtaken */
  let gen = 0;
  interface Current { key: string; a: AudioLike; clip: ManifestClip; sentence: number; gain: number; finish(r: Played): void }
  let cur: Current | null = null;
  /** the fades still running: a new clip waits for them, so two clips never sound together */
  let fading: Promise<void> = Promise.resolve();
  const fadingEls = new Set<{ a: AudioLike; gain: number }>();
  const pre = new Map<string, AudioLike>();
  const fns: ((p: Spoken | null) => void)[] = [];

  const get = (key: string): ManifestClip | undefined => (manifest && Object.hasOwn(manifest, key) ? manifest[key] : undefined);
  const position = (): Spoken | null => (cur ? { key: cur.key, sentence: cur.sentence } : null);
  function emit(): void {
    const p = position();
    for (const fn of [...fns]) {
      try {
        fn(p);
      } catch {
        // a listener that throws does not stop the sound
      }
    }
  }
  const apply = (a: AudioLike, gain: number) => {
    try {
      a.volume = clamp01(vol.value() * gain);
    } catch {
      // the element keeps the volume it had
    }
  };
  const offVol = vol.on(() => {
    if (cur) apply(cur.a, cur.gain);
    for (const f of fadingEls) apply(f.a, f.gain);
  });

  function release(a: AudioLike): void {
    try {
      a.pause();
      a.removeAttribute("src");
      a.load();
    } catch {
      // the element is let go either way
    }
  }

  function fresh(c: ManifestClip): AudioLike {
    const a = o.audio();
    a.preload = "auto";
    a.src = o.base + encodeURIComponent(c.file);
    return a;
  }

  /** Turns `a` down from gain `from` to silence over `ms`, then lets it go. */
  function fadeOut(a: AudioLike, from: number, ms: number): Promise<void> {
    if (ms <= 0 || a.paused) {
      release(a);
      return Promise.resolve();
    }
    const f = { a, gain: from };
    fadingEls.add(f);
    const t0 = t.now();
    return new Promise((resolve) => {
      const id = t.setInterval(() => {
        const k = Math.min(1, (t.now() - t0) / ms);
        f.gain = from * (1 - k);
        apply(a, f.gain);
        if (k < 1) return;
        t.clearInterval(id);
        fadingEls.delete(f);
        release(a);
        resolve();
      }, FADE_STEP_MS);
    });
  }

  function stop(fadeMs = 40): void {
    gen++;
    const c = cur;
    if (!c) return;
    cur = null;
    c.finish("stopped");
    const f = fadeOut(c.a, c.gain, fadeMs);
    const before = fading;
    fading = Promise.all([before, f]).then(() => undefined);
    emit();
  }

  function play(key: string, fromSentence = 0): Promise<Played> {
    stop(40);
    const my = gen;
    const clip = get(key);
    if (!clip) return Promise.resolve(staleKeys.has(key) ? "stale" : "missing");
    const wait = fading;
    return wait.then(() => {
      if (my !== gen) return "stopped" as Played;
      const a = pre.get(key) ?? fresh(clip);
      pre.delete(key);
      const from = Math.max(0, Math.min(Math.floor(fromSentence), clip.sentences.length - 1));
      return new Promise<Played>((resolve) => {
        let watch = 0;
        let last = -1;
        let moved = t.now();
        const onEnded = () => { if (cur === entry) end("ended"); };
        const onError = () => { if (cur === entry) end("missing"); };
        const entry: Current = {
          key, a, clip, sentence: from, gain: 1,
          finish(r) {
            t.clearInterval(watch);
            a.removeEventListener("ended", onEnded);
            a.removeEventListener("error", onError);
            resolve(r);
          },
        };
        /** The clip came to an end of its own (not a stop): let go at once, with no fade. */
        function end(r: Played): void {
          cur = null;
          entry.finish(r);
          release(a);
          emit();
        }
        cur = entry;
        a.addEventListener("ended", onEnded);
        a.addEventListener("error", onError);
        try {
          a.currentTime = from > 0 ? clip.sentences[from]!.t : 0;
        } catch {
          // an element that cannot seek yet plays from its start
        }
        apply(a, 1);
        watch = t.setInterval(() => {
          if (cur !== entry) return;
          const now = a.currentTime;
          if (now > last + 1e-3 || a.readyState >= 3) {
            last = now;
            moved = t.now();
          } else if (t.now() - moved > STALL_MS) {
            end("missing");
            return;
          }
          let s = 0;
          while (s + 1 < clip.sentences.length && clip.sentences[s + 1]!.t <= now) s++;
          if (s !== entry.sentence) {
            entry.sentence = s;
            emit();
          }
        }, WATCH_MS);
        emit();
        let p: Promise<void>;
        try {
          p = a.play();
        } catch (e) {
          p = Promise.reject(e);
        }
        // once this clip has been cut, its refusal (an AbortError) means nothing
        Promise.resolve(p).catch((e: unknown) => {
          if (cur === entry) end((e as { name?: string } | null)?.name === "NotAllowedError" ? "blocked" : "missing");
        });
      });
    });
  }

  return {
    ready() {
      if (manifest) return Promise.resolve(true);
      if (!o.load) return Promise.resolve(false);
      loading ??= o.load().then(
        (m) => {
          loading = null;
          const all = clean(m);
          if (!all) return false;
          const ok: Manifest = {};
          const old = new Set<string>();
          for (const [k, c] of Object.entries(all)) {
            if (typeof c.sent === "string" && Object.hasOwn(o.sent, k) && c.sent === o.sent[k]) ok[k] = c;
            else old.add(k);
          }
          manifest = ok;
          staleKeys = old;
          return true;
        },
        () => {
          loading = null;
          return false;
        },
      );
      return loading;
    },
    loaded: () => manifest !== null,
    served: () => o.load !== null,
    has: (key) => get(key) !== undefined,
    keys: () => (manifest ? Object.keys(manifest) : []),
    clip: get,
    stale: () => [...staleKeys].sort(),
    play,
    stop,
    playing: () => cur !== null,
    position,
    on(fn) {
      fns.push(fn);
      return () => {
        const i = fns.indexOf(fn);
        if (i >= 0) fns.splice(i, 1);
      };
    },
    preload(key) {
      const c = get(key);
      if (!c || pre.has(key) || cur?.key === key) return;
      pre.set(key, fresh(c));
      for (const [k, a] of pre) {
        if (pre.size <= PRELOADS) break;
        pre.delete(k);
        release(a);
      }
    },
    volume: () => vol.value(),
    setVolume: (v) => vol.set(v),
    dispose() {
      stop(0);
      for (const a of pre.values()) release(a);
      pre.clear();
      offVol();
      fns.length = 0;
    },
  };
}
