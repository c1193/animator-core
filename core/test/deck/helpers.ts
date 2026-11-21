// Shared helpers for the live deck runtime tests (happy-dom preload from bunfig.toml).
// happy-dom has a ticker but these helpers never rely on it: a test moves time with goto/jump, finish,
// or the manual driver's release().
import { channel, gsap, type Timeline } from "../../src/kit/util.ts";
import type { DeckData, Driver, SlideData, SlideModule } from "../../src/deck/runtime/types.ts";

/** The document.fonts stub core/test/runtime.test.ts uses: every face is "loaded". */
export function stubFonts(): void {
  const fonts = { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) };
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true, writable: true });
}

/** A paused timeline `d` s long whose current time is written into `root.dataset.t` (through a channel). */
function clockTimeline(root: HTMLElement, d: number): Timeline {
  const tl = gsap.timeline({ paused: true });
  const c = channel(0, (v) => { root.dataset.t = String(v); });
  if (d > 0) tl.to(c, { v: d, duration: d, ease: "none" }, 0);
  return tl;
}

/** A slide whose timeline is max(holds) long, declares `holds` and shows its time in root.dataset.t. */
export function fakeModule(holds: number[]): SlideModule {
  return { mount: (root) => ({ tl: clockTimeline(root, Math.max(0, ...holds)), holds }) };
}

export interface ManualDriver {
  module: SlideModule;
  /** Every driver call of every mount, in order: "playTo 1", "settle 0.5", "cancel". */
  log: string[];
  /** The playTo in flight reaches its target (timeline time set to it) and resolves. */
  release(): void;
  /** The target of the playTo in flight, now or as soon as one starts. */
  playing(): Promise<number>;
}

/** Like fakeModule, plus its own driver whose playTo only ends when the test calls release() (or cancel()). */
export function manualDriverModule(holds: number[]): ManualDriver {
  const log: string[] = [];
  let pending: { t: number; tl: Timeline; resolve: () => void } | null = null;
  const waiters: ((t: number) => void)[] = [];
  const module: SlideModule = {
    mount(root) {
      const tl = clockTimeline(root, Math.max(0, ...holds));
      const driver: Driver = {
        playTo(t) {
          log.push(`playTo ${t}`);
          return new Promise((resolve) => {
            pending = { t, tl, resolve };
            for (const w of waiters.splice(0)) w(t);
          });
        },
        settle(t) {
          log.push(`settle ${t}`);
          tl.pause().time(t);
          return Promise.resolve();
        },
        cancel() {
          log.push("cancel");
          const p = pending;
          pending = null;
          p?.resolve();
        },
      };
      return { tl, holds, driver };
    },
  };
  return {
    module,
    log,
    release() {
      const p = pending;
      if (!p) throw new Error("manual driver: no playTo in flight");
      pending = null;
      p.tl.time(p.t);
      p.resolve();
    },
    playing: () => (pending ? Promise.resolve(pending.t) : new Promise((r) => waiters.push(r))),
  };
}

/**
 * A DeckData with defaults for every missing field: id "s<i>", layout "scene" (module key "scene:<id>"),
 * transition "cut" (no real-time fades unless a test asks for "swap"), no chrome, main slide, no params.
 */
export function deckData(slides: Partial<SlideData>[]): DeckData {
  return {
    title: "Test deck",
    size: { w: 1920, h: 1080 },
    aspect: "16:9",
    lang: "en",
    slides: slides.map((s, i) => ({ id: `s${i}`, layout: "scene", transition: "cut", chrome: false, appendix: false, params: {}, ...s })),
    segments: {},
  };
}
