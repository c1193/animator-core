// ring(): countdown / progress ring. Number ticks (with a small bump per step), arc sweeps, colour
// shifts ok → warn → bad through token colour-mixes. One value channel drives everything, so the
// ring is a pure function of timeline time (seek-safe with events suppressed).
import { EASE, channel, clamp, mixVar, n3, padTo, preroll, smooth, svgEl, tl0, xform, type Part, type Timeline } from "./util.ts";

export interface RingOpts {
  x: number;
  y: number;
  /** Outer radius px (default 64). */
  r?: number;
  /** Arc stroke width px (default r * 0.2). */
  width?: number;
  /** Full-ring value (e.g. 90 days). */
  max: number;
  /** Starting value. */
  value: number;
  /** "countdown": low = bad. "progress": high = good (colour fixed to --ok unless `tone`). */
  mode?: "countdown" | "progress";
  /** Fraction of max where warn / bad start (countdown). Default 0.5 / 0.2. */
  warnAt?: number;
  badAt?: number;
  /** Step-wise clock ticks instead of a smooth sweep (default true for countdown). */
  ticks?: boolean;
  /** Show the number (default true). */
  number?: boolean;
  /** Pop + arc sweep-in at `at`. */
  enter?: { at: number };
  /** Value changes: tween to `value` from `at` over `dur`. */
  steps?: { at: number; value: number; dur?: number; ease?: string }[];
  duration?: number;
}

export interface Ring extends Part<SVGGElement> {
  /** Adds a value change to `tl`. */
  to(tl: Timeline, at: number, value: number, dur?: number, ease?: string): void;
  /** Colour expression for a value (token mixes), exposed for matching chips/dots. */
  colorAt(value: number): string;
}

export function ring(o: RingOpts): Ring {
  const r = o.r ?? 64;
  const sw = o.width ?? r * 0.2;
  const mode = o.mode ?? "countdown";
  const ticks = o.ticks ?? mode === "countdown";
  const warnAt = o.warnAt ?? 0.5;
  const badAt = o.badAt ?? 0.2;
  const band = 0.08;

  const colorAt = (v: number): string => {
    if (mode === "progress") return "var(--ok)";
    const f = v / o.max;
    if (f >= warnAt + band) return "var(--ok)";
    if (f > warnAt) return mixVar("--ok", "--warn", 1 - (f - warnAt) / band);
    if (f >= badAt + band) return "var(--warn)";
    if (f > badAt) return mixVar("--warn", "--bad", 1 - (f - badAt) / band);
    return "var(--bad)";
  };

  const root = svgEl("g", { class: "k-ring", transform: `translate(${n3(o.x)} ${n3(o.y)})` });
  const body = svgEl("g", { class: "k-ring-body" });
  const ra = r - sw / 2 - 4; // arc radius inside the disc rim
  const disc = svgEl("circle", { r: n3(r) });
  disc.style.cssText = "fill:var(--paper);stroke:var(--ink);stroke-width:var(--line)";
  const shadow = svgEl("circle", { r: n3(r), cx: n3(r * 0.07), cy: n3(r * 0.1) });
  shadow.style.cssText = "fill:var(--ink);opacity:0.14";
  const track = svgEl("circle", { r: n3(ra) });
  track.style.cssText = `fill:none;stroke:var(--paper-shade);stroke-width:${n3(sw)}`;
  const face = svgEl("g", { class: "k-ring-ticks" });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r0 = ra - sw / 2 - 5, r1 = r0 - (i % 3 === 0 ? 9 : 5);
    const t = svgEl("line", { x1: n3(Math.sin(a) * r0), y1: n3(-Math.cos(a) * r0), x2: n3(Math.sin(a) * r1), y2: n3(-Math.cos(a) * r1) });
    t.style.cssText = "stroke:var(--ink-soft);stroke-width:2;stroke-linecap:round;opacity:0.5";
    face.append(t);
  }
  // pathLength=1: dash maths in fractions, identical in Chrome and happy-dom (no getTotalLength).
  const arc = svgEl("circle", { r: n3(ra), pathLength: 1, transform: "rotate(-90)" });
  arc.style.cssText = `fill:none;stroke-width:${n3(sw)};stroke-linecap:round;stroke-dasharray:0 1`;
  const numG = svgEl("g", { class: "k-ring-num" });
  const num = svgEl("text", { x: 0, y: n3(r * 0.13), "text-anchor": "middle", "dominant-baseline": "middle" });
  num.style.cssText = `font-family:var(--font-display);font-weight:700;font-size:${n3(r * 0.62)}px;fill:var(--ink)`;
  numG.append(num);
  body.append(shadow, disc, track, face, arc);
  if (o.number !== false) body.append(numG);
  root.append(body);

  let reveal = 1; // arc sweep-in multiplier (0..1)
  let value = o.value;
  const numX = xform(numG);
  const write = () => {
    const i = Math.floor(value + 1e-9);
    const fr = value - i;
    // ticks: hold, then snap to the next integer in the last 22 % of each step (clock-like)
    const s = ticks ? smooth((fr - 0.78) / 0.22) : fr;
    const shown = ticks ? i + s : value;
    const f = clamp(shown / o.max) * reveal;
    arc.style.strokeDasharray = f < 0.002 ? "0 1" : `${n3(f)} 1`;
    arc.style.stroke = colorAt(shown);
    arc.style.opacity = f < 0.002 ? "0" : "1";
    num.textContent = String(Math.round(shown));
    const bump = ticks && s > 0 && s < 1 ? Math.sin(Math.PI * s) : 0;
    numX.sx = 1 + 0.14 * bump;
    numX.sy = 1 + 0.14 * bump;
  };
  const valueCh = channel(o.value, (v) => { value = v; write(); });
  const revealCh = channel(1, (v) => { reveal = v; write(); });
  const bodyX = xform(body);

  const tl = tl0();
  const api: Ring = {
    el: root, tl, colorAt,
    to(t, at, v, dur = 1, ease = ticks ? "none" : EASE.move) {
      t.to(valueCh, { v, duration: dur, ease }, at);
    },
  };
  if (o.enter) {
    revealCh.v = 0;
    bodyX.sx = 0;
    bodyX.sy = 0;
    const a = o.enter.at;
    tl.to(bodyX, { sx: 1.12, sy: 1.12, duration: 0.2, ease: "power2.out" }, a);
    tl.to(bodyX, { sx: 1, sy: 1, duration: 0.3, ease: "back.out(2)" }, a + 0.2);
    tl.to(revealCh, { v: 1, duration: 0.8, ease: EASE.draw }, a + 0.15);
  }
  for (const s of o.steps ?? []) api.to(tl, s.at, s.value, s.dur, s.ease);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return api;
}
