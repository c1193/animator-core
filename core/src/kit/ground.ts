// background() / grain(): the static ground the diorama sits on. Rendered ONCE: a radial light pool
// in token colours + a pre-generated grain PNG (core/kit/assets/grain-256.png, seeded). Nothing here
// animates per frame except an optional day/night cross-fade (a plain opacity channel).
import grainUrl from "../../kit/assets/grain-256.png";
import { channel, htmlEl, n3, padTo, preroll, tl0, type Part, type Timeline } from "./util.ts";

export { grainUrl };

export interface BackgroundOpts {
  /** Light pool centre as fractions of the frame and its radius (fraction of width). */
  pool?: { x?: number; y?: number; r?: number };
  /** Grain opacity 0..1 (default 0.6); 0 = no grain. */
  grain?: number;
  /** Day → night cross-fades: amount 0 (day) .. 1 (night) reached at `at` + `dur`. */
  night?: { at: number; amount: number; dur?: number }[];
  duration?: number;
}

export interface Background extends Part<HTMLDivElement> {
  /** Adds a day/night cross-fade to `tl`. */
  nightTo(tl: Timeline, at: number, amount: number, dur?: number): void;
}

/** A grain overlay div (absolute, full size of its parent). Static: put it inside anything flat. */
export function grain(opacity = 0.6): HTMLDivElement {
  return htmlEl("div", `position:absolute;inset:0;background-image:url(${grainUrl});background-size:256px 256px;opacity:${n3(opacity)};pointer-events:none`, "k-grain");
}

/**
 * Screen-space ground for a sequence. Inserted into the sequence's clipped root (root.parentElement)
 * BEHIND the camera-bound world, so camera moves never re-rasterise it. Falls back to prepending
 * into `root` when it has no parent (tests).
 */
export function background(root: HTMLElement, size: { w: number; h: number }, opts: BackgroundOpts = {}): Background {
  const px = (opts.pool?.x ?? 0.5) * 100;
  const py = (opts.pool?.y ?? 0.42) * 100;
  const pr = (opts.pool?.r ?? 0.62) * 100;
  const el = htmlEl("div", `position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;overflow:hidden;pointer-events:none`, "k-background");
  const day = htmlEl("div",
    `position:absolute;inset:0;background:radial-gradient(ellipse ${n3(pr)}% ${n3(pr * 1.15)}% at ${n3(px)}% ${n3(py)}%, var(--ground-pool) 0%, var(--ground) 56%, var(--ground-edge) 100%)`,
    "k-day");
  const night = htmlEl("div",
    `position:absolute;inset:0;opacity:0;background:radial-gradient(ellipse ${n3(pr)}% ${n3(pr * 1.15)}% at ${n3(px)}% ${n3(py)}%, color-mix(in oklab, var(--night), var(--system) 22%) 0%, var(--night) 70%)`,
    "k-night");
  el.append(day, night);
  const g = opts.grain ?? 0.6;
  if (g > 0) el.append(grain(g));
  const parent = root.parentElement;
  if (parent) parent.insertBefore(el, root);
  else root.prepend(el);

  const nightCh = channel(0, (v) => { night.style.opacity = n3(v); });
  const tl = tl0();
  const api: Background = {
    el, tl,
    nightTo(t, at, amount, dur = 1.2) {
      t.to(nightCh, { v: amount, duration: dur, ease: "power2.inOut" }, at);
    },
  };
  for (const n of opts.night ?? []) api.nightTo(tl, n.at, n.amount, n.dur);
  padTo(tl, opts.duration ?? 0);
  preroll(tl);
  return api;
}
