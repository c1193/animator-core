// Entry point of the narration for a deck with meta.narration. The build bundles this file and calls attach() after
// the deck has started. It wires the clip player, the three modes and the control room together into one Presenter
// object, which it also exposes as __presenter on the deck window for test drivers and the browser console.
// attach() itself sends no request. The manifest (voice/manifest.json next to the page) is fetched on the first n or a
// press, which keeps a page loaded from disk, or a page under `anim deck check` (its server has no voice/), free of
// requests; on a file:// page those keys just show a note. The window is a parameter (the build's entry passes its
// own) and no global is read, so the tests can run all of it against a fake window.
import type { DeckData } from "../../runtime/types.ts";
import type { Manifest } from "../script.ts";
import { createModes, cuePoints, type DeckLike, type Modes, type Trace } from "./modes.ts";
import { mountPanel, type PanelDeck } from "./panel.ts";
import { createMaster, createNarration, storeOf, type Master, type Narration, type Timers } from "./player.ts";

export interface Presenter {
  modes: Modes;
  narration: Narration;
  /** narration volume from 0 to 1, saved in the deck window's localStorage */
  master: Master;
  /** the modes' log, at most TRACE_MAX entries, newest last */
  trace: Trace[];
  /** for a video slide, each caption's timing in clip seconds: when its block may start, and where the clip waits for it */
  cues(slideId: string): Record<string, { arrive: number; late?: number }>;
  /** playable cue blocks whose caption matches no mark on their slide (they play without waiting), as "<key>: <caption>" */
  lostCues(): string[];
}

/** The deck as attach() uses it. */
export type AttachDeck = DeckLike & PanelDeck;

const TRACE_MAX = 5000;

/** Clock and timers taken from the window. Animation frames are avoided: they pause while the deck window is covered. */
function windowTimers(win: Window): Timers {
  return {
    now: () => win.performance.now(),
    setTimeout: (fn, ms) => win.setTimeout(fn, ms),
    clearTimeout: (id) => win.clearTimeout(id),
    setInterval: (fn, ms) => win.setInterval(fn, ms),
    clearInterval: (id) => win.clearInterval(id),
  };
}

/**
 * Creates player and modes (without the panel) for deck `h` running in window `win`. Clips come from voice/ next to
 * the page, and a clip plays only if its manifest entry matches the script the deck was built from
 * (data.narration.sent). `master` is the volume; by default it is stored in `win`'s localStorage.
 */
export function createPresenter(h: DeckLike, data: Pick<DeckData, "slides" | "narration">, win: Window, master: Master = createMaster(storeOf(win))): Presenter {
  const timers = windowTimers(win);
  const http = win.location.protocol === "http:" || win.location.protocol === "https:";
  // clips can only be fetched over http; other schemes (file:, about:) may not even work as a URL base
  const voice = http ? new URL("voice/", win.location.href).href : "voice/";
  const narration = createNarration({
    load: http ? () => win.fetch(`${voice}manifest.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() as Promise<Manifest> : null)) : null,
    base: voice,
    audio: () => new (win as Window & { Audio: typeof Audio }).Audio(),
    timers,
    master,
    sent: data.narration?.sent ?? {},
  });
  const trace: Trace[] = [];
  const modes = createModes({
    h, slides: data.slides, narration, timers,
    trace(e) {
      trace.push(e);
      if (trace.length > TRACE_MAX) trace.splice(0, trace.length - TRACE_MAX);
    },
  });
  const cues = (id: string) => {
    const s = data.slides.find((x) => x.id === id);
    const p = s?.params as { marks?: Parameters<typeof cuePoints>[0]; video?: Parameters<typeof cuePoints>[1] } | undefined;
    return p?.marks && p.video ? Object.fromEntries(cuePoints(p.marks, p.video)) : {};
  };
  return {
    modes, narration, master, trace, cues,
    lostCues() {
      const lost: string[] = [];
      for (const s of data.slides) {
        if (s.layout !== "video") continue;
        const have = cues(s.id);
        for (const k of narration.keys()) {
          const cue = narration.clip(k)?.cue;
          if (k.startsWith(`${s.id}/`) && cue !== undefined && !(cue in have)) lost.push(`${k}: ${cue}`);
        }
      }
      return lost;
    },
  };
}

/**
 * Sets up the narration for deck `h` in the deck window `win`: player and modes, the control room in the presenter
 * popup, and `win.__presenter`. Returns a function that undoes all three.
 */
export function attach(h: AttachDeck, data: DeckData, win: Window): () => void {
  const p = createPresenter(h, data, win);
  const offPanel = mountPanel(h, p, data);
  const w = win as unknown as { __presenter?: Presenter };
  w.__presenter = p;
  return () => {
    offPanel();
    p.modes.dispose();
    p.narration.dispose();
    if (w.__presenter === p) delete w.__presenter;
  };
}
