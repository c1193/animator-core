// character(): wraps any SVG/emoji (or raster) art in a body with eyes.
// Sticker build: flat offset shadow + ink silhouette outline + art + eyes, all pre-baked shapes.
// Every animated value is an accessor channel, so any seek order gives the same DOM.
import { artLayers, type Art } from "./art.ts";
import {
  BEAT, EASE, channel, clamp, n3, padTo, preroll, rng, svgEl, tl0, xform,
  type Box, type Part, type Pt, type Timeline,
} from "./util.ts";

export type Mood = "neutral" | "happy" | "worried" | "alarmed" | "sleepy";

interface Face { open: number; big: number; pupil: number; py: number; happy: number; brow: number; tilt: number; lift: number; sweat: number }

/** Eye/brow channel targets per mood (STYLE.md §5). */
export const MOODS: Record<Mood, Face> = {
  neutral: { open: 1, big: 1, pupil: 1, py: 0, happy: 0, brow: 0, tilt: 0, lift: 0, sweat: 0 },
  happy: { open: 1, big: 1, pupil: 1, py: 0, happy: 1, brow: 0, tilt: 0, lift: 0, sweat: 0 },
  worried: { open: 0.9, big: 0.96, pupil: 0.8, py: 0.08, happy: 0, brow: 1, tilt: 17, lift: 0.05, sweat: 1 },
  alarmed: { open: 1.14, big: 1.16, pupil: 0.56, py: 0, happy: 0, brow: 1, tilt: -5, lift: 0.3, sweat: 0 },
  sleepy: { open: 0.3, big: 1, pupil: 1, py: 0.32, happy: 0, brow: 0, tilt: 0, lift: 0, sweat: 0 },
};

export interface CharacterOpts {
  /** World point of the character's base centre (where it stands). */
  x: number;
  y: number;
  /** Art height in px (default 180). */
  size?: number;
  /** Sticker outline width in px (default 4; 0 = none). Raster art never gets one. */
  outline?: number;
  /** Source hex → token recolour map for the art (e.g. {"#f3eef8": "--paper"}). */
  colors?: Record<string, string>;
  /** "contact" ellipse under the base, "offset" flat copy behind, both, or none. Default "both". */
  shadow?: "contact" | "offset" | "both" | "none";
  /** Eye placement as fractions of the art box, size = sclera radius px. `false` = no eyes (props). */
  eyes?: { x?: number; y?: number; gap?: number; size?: number } | false;
  mood?: Mood;
  look?: { dx: number; dy: number };
  enter?: { at: number; kind?: "pop" | "drop" | "none" };
  blinks?: number[];
  looks?: { at: number; dx: number; dy: number; dur?: number }[];
  moods?: { at: number; mood: Mood; dur?: number }[];
  hops?: number[];
  shakes?: { at: number; dur?: number; amp?: number }[];
  /** Deterministic idle bob between `from` and `to` (seconds), seeded. Nothing idles forever. */
  idle?: { from: number; to: number; amp?: number; period?: number; seed?: number };
  /** Minimum timeline length (pads). */
  duration?: number;
}

export interface Character extends Part<SVGGElement> {
  /** World box of the art (untransformed). */
  box: Box;
  /** World point of the eye centre (for gaze targets, bubbles). */
  face: Pt;
  blink(tl: Timeline, at: number): void;
  look(tl: Timeline, at: number, dx: number, dy: number, dur?: number): void;
  mood(tl: Timeline, at: number, m: Mood, dur?: number): void;
  hop(tl: Timeline, at: number): void;
  shake(tl: Timeline, at: number, dur?: number, amp?: number): void;
  /** Squash-stretch pop-in at `at` (body starts at scale 0 when enter.kind is "pop"). */
  pop(tl: Timeline, at: number): void;
  /** Shrinks to nothing (power2.in). */
  out(tl: Timeline, at: number, dur?: number): void;
}

const INK = "var(--ink)";

export function character(art: Art, opts: CharacterOpts): Character {
  const H = opts.size ?? 180;
  const outlineW = typeof art === "string" ? (opts.outline ?? 4) : 0;
  const layers = artLayers(art, H, outlineW, opts.colors ?? {});
  const W = layers.w;
  const shadowKind = opts.shadow ?? "both";

  const root = svgEl("g", { class: "k-char", transform: `translate(${n3(opts.x)} ${n3(opts.y)})` });
  const contact = svgEl("ellipse", { class: "k-contact", cx: 0, cy: 0, rx: n3(W * 0.42), ry: n3(Math.max(4, H * 0.06)) });
  contact.style.cssText = `fill:${INK};opacity:0.16`;
  const body = svgEl("g", { class: "k-body" });
  const offset = svgEl("g", { class: "k-shadow", transform: `translate(${n3(H * 0.04)} ${n3(H * 0.05)})` });
  offset.style.opacity = "0.14";
  offset.append(layers.shadow);
  if (shadowKind === "contact" || shadowKind === "both") root.append(contact);
  if ((shadowKind === "offset" || shadowKind === "both") && typeof art === "string") body.append(offset);
  body.append(layers.outline, layers.art);
  root.append(body);

  // ---- eyes ---------------------------------------------------------------
  const eyeOpt = opts.eyes === false ? undefined : (opts.eyes ?? {});
  const es = eyeOpt ? (eyeOpt.size ?? Math.max(9, H * 0.11)) : 0;
  const gap = eyeOpt ? (eyeOpt.gap ?? es * 2.5) : 0;
  const ex = eyeOpt ? ((eyeOpt.x ?? 0.5) - 0.5) * W : 0;
  const ey = eyeOpt ? -(1 - (eyeOpt.y ?? 0.45)) * H : 0;
  const face: Face = { ...MOODS[opts.mood ?? "neutral"] };
  const look = { x: opts.look?.dx ?? 0, y: opts.look?.dy ?? 0 };
  let blinkV = 0;
  const eyeParts: { blink: Element; mood: Element; sclera: Element; pupil: Element; arc: Element; brow: Element; side: number }[] = [];
  let sweat: SVGPathElement | undefined;

  const writeFace = () => {
    for (const e of eyeParts) {
      e.blink.setAttribute("transform", `scale(1 ${n3(1 - 0.92 * blinkV)})`);
      e.mood.setAttribute("transform", `scale(${n3(face.big)} ${n3(face.big * face.open)})`);
      e.sclera.setAttribute("opacity", n3(1 - face.happy));
      const px = clamp(look.x, -1, 1) * es * 0.38;
      const py = clamp(look.y, -1, 1) * es * 0.34 + face.py * es;
      e.pupil.setAttribute("transform", `translate(${n3(px)} ${n3(py)}) scale(${n3(face.pupil)})`);
      e.arc.setAttribute("opacity", n3(face.happy));
      e.brow.setAttribute("opacity", n3(face.brow));
      e.brow.setAttribute("transform", `translate(0 ${n3(-es * (1.45 + face.lift))}) rotate(${n3(-e.side * face.tilt)})`);
    }
    if (sweat) {
      sweat.setAttribute("opacity", n3(face.sweat));
      sweat.setAttribute("transform", `translate(${n3(gap / 2 + es * 1.25)} ${n3(-es * (0.9 - 0.35 * face.sweat))}) scale(${n3(0.6 + 0.4 * face.sweat)})`);
    }
  };

  if (eyeOpt) {
    const faceG = svgEl("g", { class: "k-face", transform: `translate(${n3(ex)} ${n3(ey)})` });
    const lw = Math.max(2, es * 0.2);
    for (const side of [-1, 1]) {
      const eye = svgEl("g", { class: "k-eye", transform: `translate(${n3((side * gap) / 2)} 0)` });
      const blink = svgEl("g", { class: "k-blink" });
      const mood = svgEl("g", { class: "k-eye-mood" });
      const sclera = svgEl("g", { class: "k-sclera" });
      const white = svgEl("ellipse", { cx: 0, cy: 0, rx: n3(es * 0.84), ry: n3(es) });
      white.style.cssText = `fill:var(--paper);stroke:${INK};stroke-width:${n3(lw)}`;
      const pupil = svgEl("g", { class: "k-pupil" });
      const dot = svgEl("circle", { cx: 0, cy: 0, r: n3(es * 0.5) });
      dot.style.fill = INK;
      const glint = svgEl("circle", { cx: n3(-es * 0.17), cy: n3(-es * 0.2), r: n3(es * 0.15) });
      glint.style.fill = "var(--paper)";
      pupil.append(dot, glint);
      sclera.append(white, pupil);
      mood.append(sclera);
      blink.append(mood);
      const arc = svgEl("path", { class: "k-happy", d: `M${n3(-es * 0.78)} ${n3(es * 0.28)} Q0 ${n3(-es * 0.9)} ${n3(es * 0.78)} ${n3(es * 0.28)}` });
      arc.style.cssText = `fill:none;stroke:${INK};stroke-width:${n3(es * 0.34)};stroke-linecap:round`;
      const brow = svgEl("path", { class: "k-brow", d: `M${n3(-es * 0.62)} 0 L${n3(es * 0.62)} 0` });
      brow.style.cssText = `fill:none;stroke:${INK};stroke-width:${n3(es * 0.3)};stroke-linecap:round`;
      eye.append(blink, arc, brow);
      faceG.append(eye);
      eyeParts.push({ blink, mood, sclera, pupil, arc, brow, side });
    }
    sweat = svgEl("path", {
      class: "k-sweat",
      d: `M0 ${n3(-es * 0.55)} C${n3(es * 0.42)} ${n3(-es * 0.05)} ${n3(es * 0.42)} ${n3(es * 0.42)} 0 ${n3(es * 0.42)} C${n3(-es * 0.42)} ${n3(es * 0.42)} ${n3(-es * 0.42)} ${n3(-es * 0.05)} 0 ${n3(-es * 0.55)}Z`,
    });
    sweat.style.cssText = `fill:var(--system-soft);stroke:${INK};stroke-width:${n3(lw * 0.8)}`;
    faceG.append(sweat);
    body.append(faceG);
  }

  // Accessor channels over the face state (GSAP tweens these; the setters write the DOM).
  const faceCh = {} as Face;
  for (const k of Object.keys(face) as (keyof Face)[]) {
    Object.defineProperty(faceCh, k, { enumerable: true, get: () => face[k], set: (v: number) => { face[k] = v; writeFace(); } });
  }
  const blinkCh = channel(0, (v) => { blinkV = v; writeFace(); });
  const lookCh = {
    get x() { return look.x; }, set x(v: number) { look.x = v; writeFace(); },
    get y() { return look.y; }, set y(v: number) { look.y = v; writeFace(); },
  };
  writeFace();

  // Body transform (origin = base centre) + the contact shadow shrinking as the body leaves the ground.
  const bodyX = xform(body, {}, (s) => {
    const lift = clamp(-(s.y + s.by) / (H * 0.6), 0, 1);
    const k = (1 - 0.45 * lift) * Math.min(1, Math.max(s.sx, 0));
    contact.setAttribute("transform", `scale(${n3(k)} ${n3(k)})`);
    contact.setAttribute("opacity", n3(1 - 0.5 * lift));
  });

  const tl = tl0();
  const enter = opts.enter ?? { at: 0, kind: "none" as const };
  const kind = enter.kind ?? "pop";

  const api: Character = {
    el: root,
    tl,
    box: { x: opts.x - W / 2, y: opts.y - H, w: W, h: H },
    face: { x: opts.x + ex, y: opts.y + ey },
    blink(t, at) {
      if (!eyeOpt) return;
      t.to(blinkCh, { v: 1, duration: 0.06, ease: "power2.in" }, at);
      t.to(blinkCh, { v: 0, duration: BEAT.blink - 0.06, ease: "power2.out" }, at + 0.06);
    },
    look(t, at, dx, dy, dur = 0.18) {
      if (!eyeOpt) return;
      t.to(lookCh, { x: dx, y: dy, duration: dur, ease: "power3.out" }, at);
    },
    mood(t, at, m, dur = BEAT.mood) {
      if (!eyeOpt) return;
      t.to(faceCh, { ...MOODS[m], duration: dur, ease: m === "alarmed" ? "back.out(2.2)" : EASE.enter }, at);
    },
    hop(t, at) {
      t.to(bodyX, { y: -H * 0.16, sx: 0.94, sy: 1.08, duration: 0.17, ease: "power2.out" }, at);
      t.to(bodyX, { y: 0, sx: 1, sy: 1, duration: 0.15, ease: "power2.in" }, at + 0.17);
      t.to(bodyX, { sx: 1.1, sy: 0.9, duration: 0.07, ease: "power1.out" }, at + 0.32);
      t.to(bodyX, { sx: 1, sy: 1, duration: 0.22, ease: EASE.pop }, at + 0.39);
    },
    shake(t, at, dur = 0.5, amp = H * 0.035) {
      const r = rng(Math.round(at * 1000) + 7);
      const steps = Math.max(3, Math.round(dur / 0.05));
      for (let i = 0; i < steps; i++) {
        const fall = 1 - i / steps;
        t.to(bodyX, { x: (r() * 2 - 1) * amp * fall, rot: (r() * 2 - 1) * 3 * fall, duration: dur / steps, ease: "sine.inOut" }, at + (i * dur) / steps);
      }
      t.to(bodyX, { x: 0, rot: 0, duration: 0.06, ease: "sine.out" }, at + dur);
    },
    pop(t, at) {
      t.to(bodyX, { sx: 0.8, sy: 1.24, duration: 0.15, ease: "power2.out" }, at);
      t.to(bodyX, { sx: 1.14, sy: 0.86, duration: 0.11, ease: "power1.inOut" }, at + 0.15);
      t.to(bodyX, { sx: 1, sy: 1, duration: 0.3, ease: "back.out(2.4)" }, at + 0.26);
    },
    out(t, at, dur = BEAT.exit) {
      t.to(bodyX, { sx: 1.1, sy: 0.9, duration: 0.08, ease: "power1.out" }, at);
      t.to(bodyX, { sx: 0, sy: 0, duration: dur, ease: EASE.exit }, at + 0.08);
    },
  };

  // ---- schedule ------------------------------------------------------------
  if (kind === "pop") {
    bodyX.sx = 0;
    bodyX.sy = 0;
    api.pop(tl, enter.at);
  } else if (kind === "drop") {
    bodyX.y = -H * 1.6;
    root.setAttribute("opacity", "0");
    const vis = channel(0, (v) => root.setAttribute("opacity", n3(v)));
    tl.to(vis, { v: 1, duration: 0.08, ease: "none" }, enter.at);
    tl.to(bodyX, { y: 0, duration: 0.34, ease: "power2.in" }, enter.at);
    tl.to(bodyX, { sx: 1.2, sy: 0.78, duration: 0.08, ease: "power1.out" }, enter.at + 0.34);
    tl.to(bodyX, { sx: 1, sy: 1, duration: 0.36, ease: "back.out(2.6)" }, enter.at + 0.42);
  }
  for (const b of opts.blinks ?? []) api.blink(tl, b);
  for (const l of opts.looks ?? []) api.look(tl, l.at, l.dx, l.dy, l.dur);
  for (const m of opts.moods ?? []) api.mood(tl, m.at, m.mood, m.dur);
  for (const h of opts.hops ?? []) api.hop(tl, h);
  for (const s of opts.shakes ?? []) api.shake(tl, s.at, s.dur, s.amp);
  if (opts.idle) {
    const { from, to } = opts.idle;
    const r = rng(opts.idle.seed ?? 1);
    const amp = (opts.idle.amp ?? H * 0.025) * (0.85 + 0.3 * r());
    const period = (opts.idle.period ?? 2.4) * (0.9 + 0.2 * r());
    const phase = r() * Math.PI * 2;
    // Fades in/out over 0.4 s so the bob never pops; a pure function of the phase channel.
    const span = Math.max(0, to - from);
    const ph = channel(0, (t) => {
      const env = Math.min(1, t / 0.4, Math.max(0, span - t) / 0.4);
      bodyX.by = -Math.abs(Math.sin((t / period) * Math.PI + phase)) * amp * env;
    });
    tl.to(ph, { v: span, duration: span, ease: "none" }, from);
  }
  padTo(tl, opts.duration ?? 0);
  return Object.assign(api, { tl: preroll(tl) });
}
