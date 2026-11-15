// Explainer Kit shared helpers. Browser code, deterministic: no Math.random, Date, timers or rAF.
// Every component returns a Part: its DOM plus a PAUSED timeline whose local time 0 is the moment
// the component is placed. Nest it with place(); never play() it.
import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { MorphSVGPlugin } from "gsap/MorphSVGPlugin";
import { MotionPathPlugin } from "gsap/MotionPathPlugin";

gsap.registerPlugin(DrawSVGPlugin, MotionPathPlugin, MorphSVGPlugin);

export { gsap, MotionPathPlugin, MorphSVGPlugin };

export const SVG_NS = "http://www.w3.org/2000/svg";

export type Timeline = gsap.core.Timeline;

export interface Part<E extends Element = Element> {
  el: E;
  /** Paused. Local time 0 = placement time. Its duration() is the component's length. */
  tl: Timeline;
}

/** World-space rectangle (px, untransformed world coordinates: never measured from the DOM). */
export interface Box { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

export const tl0 = (): Timeline => gsap.timeline({ paused: true });

/** Nests a part's (or any) paused timeline into `parent` at `at`. Unpauses first: a paused child shifts its start. */
export function place(parent: Timeline, part: { tl: Timeline } | Timeline, at: number): void {
  const t = "tl" in part ? part.tl : part;
  t.paused(false);
  parent.add(t, at);
}

/** Pads `tl` with an empty tween so duration() >= `d` (components with explicit lengths). */
export function padTo(tl: Timeline, d: number): Timeline {
  if (d > tl.duration() + 1e-9) tl.to({}, { duration: d - tl.duration() }, tl.duration());
  return tl;
}

/**
 * Renders every tween once to the end and back to 0. Lazy tweens (to(), morphs, motion paths)
 * record their start values now, from the mount-time state, so a renderer that first seeks to an
 * arbitrary frame sees exactly what a renderer that played from 0 sees.
 */
export function preroll(tl: Timeline): Timeline {
  tl.totalTime(tl.duration(), true).totalTime(0, true);
  return tl;
}

export function doc(): Document {
  return document;
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  d: Document = doc(),
): SVGElementTagNameMap[K] {
  const e = d.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function htmlEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  css = "",
  cls = "",
  d: Document = doc(),
): HTMLElementTagNameMap[K] {
  const e = d.createElement(tag);
  if (css) e.style.cssText = css;
  if (cls) e.className = cls;
  return e;
}

/** A full-world SVG layer (absolute, top-left, overflow visible) appended to `root`. */
export function svgLayer(root: HTMLElement, size: { w: number; h: number }, cls = "k-layer"): SVGSVGElement {
  const s = svgEl("svg", {
    class: cls, width: size.w, height: size.h, viewBox: `0 0 ${size.w} ${size.h}`, overflow: "visible",
  }, root.ownerDocument);
  s.style.cssText = "position:absolute;left:0;top:0;overflow:visible;pointer-events:none";
  root.append(s);
  return s;
}

/** Fixed-precision number for attributes: identical strings for identical states, whatever the seek path. */
export const n3 = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

/** Seeded PRNG (mulberry32). The ONLY randomness the kit allows. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let idCounter = 0;
/** Deterministic per-page ids (mount order is fixed, so ids are too). */
export function uid(prefix = "k"): string {
  idCounter += 1;
  return `${prefix}${idCounter}`;
}

/** CSS colour mix of two token colours; `t` = share of `b` (0..1). Resolved by the browser, tokens stay the source. */
export function mixVar(a: string, b: string, t: number): string {
  const p = Math.round(clamp(t) * 1000) / 10;
  if (p <= 0) return `var(${a})`;
  if (p >= 100) return `var(${b})`;
  return `color-mix(in oklab, var(${a}), var(${b}) ${p}%)`;
}

/** `var(--x)` for a token name, pass-through for anything else (already a CSS colour). */
export const cssColor = (c: string): string => (c.startsWith("--") ? `var(${c})` : c);

/** Sets CSS custom properties on `el` (project palette overrides for one sequence). */
export function theme(el: HTMLElement, vars: Record<string, string>): void {
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k.startsWith("--") ? k : `--${k}`, v);
}

/** Ease vocabulary (STYLE.md §6). Use these names, not ad-hoc eases. */
export const EASE = {
  enter: "power3.out",
  exit: "power2.in",
  pop: "back.out(1.6)",
  settle: "elastic.out(1, 0.55)",
  move: "power2.inOut",
  camera: "power2.inOut",
  whip: "expo.inOut",
  draw: "power2.inOut",
  roll: "power3.inOut",
  linear: "none",
} as const;

/** Rhythm vocabulary in seconds (STYLE.md §6). */
export const BEAT = {
  pop: 0.5,
  enter: 0.45,
  exit: 0.3,
  stagger: 0.08,
  hold: 0.6,
  blink: 0.16,
  mood: 0.28,
} as const;

/** Transform channels of an SVG group, written as one `transform` attribute by accessor setters. */
export interface Xf { x: number; y: number; sx: number; sy: number; rot: number }

/**
 * A tweenable proxy for an SVG element's transform (origin = the element's local 0,0).
 * GSAP tweens the accessors, the setters write the attribute: the state is a pure function of
 * timeline time with or without events, and nothing depends on getBBox (absent in happy-dom).
 * `extra` channels are added to x/y (e.g. an idle bob layered on a hop).
 */
export function xform(
  el: Element,
  init: Partial<Xf> = {},
  after?: (s: Xf & { bx: number; by: number }) => void,
): Xf & { bx: number; by: number } {
  const s = { x: 0, y: 0, sx: 1, sy: 1, rot: 0, bx: 0, by: 0, ...init };
  const write = () => {
    const parts: string[] = [];
    const tx = s.x + s.bx;
    const ty = s.y + s.by;
    if (tx !== 0 || ty !== 0) parts.push(`translate(${n3(tx)} ${n3(ty)})`);
    if (s.rot !== 0) parts.push(`rotate(${n3(s.rot)})`);
    if (s.sx !== 1 || s.sy !== 1) parts.push(`scale(${n3(s.sx)} ${n3(s.sy)})`);
    if (parts.length) el.setAttribute("transform", parts.join(" "));
    else el.removeAttribute("transform");
    after?.(s);
  };
  const proxy = {} as Xf & { bx: number; by: number };
  for (const k of Object.keys(s) as (keyof typeof s)[]) {
    Object.defineProperty(proxy, k, {
      enumerable: true,
      get: () => s[k],
      set: (v: number) => { s[k] = v; write(); },
    });
  }
  write();
  return proxy;
}

/** A tweenable scalar whose setter runs `apply(v)` (counters, rings, dash progress, moods). */
export function channel(init: number, apply: (v: number) => void): { v: number } {
  let cur = init;
  const c = { get v() { return cur; }, set v(x: number) { cur = x; apply(x); } };
  apply(init);
  return c;
}

/** Camera grammar (STYLE.md §6): one name per move type, so every sequence moves the same way. */
export const SHOT = {
  /** Push in for detail. */
  push: { dur: 1.6, ease: "power2.inOut" },
  /** Pull out to reveal (slower than a push: the eye needs time to take in more). */
  pull: { dur: 2.0, ease: "power2.inOut" },
  /** Lateral move along the plate. */
  truck: { dur: 1.4, ease: "sine.inOut" },
  /** Fast re-target between two subjects (a cut you can follow). */
  whip: { dur: 0.5, ease: "expo.inOut" },
  /** Snap-zoom accent on one hit. */
  snap: { dur: 0.35, ease: "power3.out" },
  /** Imperceptible drift during a hold (keeps a still frame alive). */
  drift: { dur: 3, ease: "none" },
} as const;

export type ShotKind = keyof typeof SHOT;

/** `ctx.camera.to` with the named grammar. Returns the end time (add >= BEAT.hold before the next move). */
export function shot(
  camera: { to(tl: Timeline, at: number, pose: { x: number; y: number; zoom: number }, duration: number, ease?: string): void },
  tl: Timeline,
  at: number,
  pose: { x: number; y: number; zoom: number },
  kind: ShotKind = "push",
  dur?: number,
): number {
  const s = SHOT[kind];
  const d = dur ?? s.dur;
  camera.to(tl, at, pose, d, s.ease);
  return at + d;
}
