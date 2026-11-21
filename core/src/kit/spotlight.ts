// spotlight(): dims everything outside one box and draws a border on it (figures, recorded demos). Each stop
// moves the box, turns it on, or (box: null) fades it out. The state is a pure function of time: one linear
// clock channel whose setter evaluates the precomputed stops (the footage.ts pattern), so a move that starts
// before the previous one has landed, or a jump while the layer is invisible, reads the same on any seek path.
import { EASE, channel, clamp, cssColor, gsap, lerp, n3, padTo, preroll, svgEl, tl0, type Box, type Part } from "./util.ts";

export interface SpotStop { at: number; box: Box | null }     // null = spotlight off from `at`
export interface SpotlightOpts { dim?: number; radius?: number; move?: number; pad?: number; color?: string; duration?: number }

/** Hole rectangle (already padded) and layer opacity. */
interface State { x: number; y: number; w: number; h: number; o: number }
/** One stop's transition: from the state at `at` to its target, over `move` seconds. */
interface Seg { at: number; from: State; to: State }

/** A rounded rectangle as one closed subpath (the radius is clamped to half the box). */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  const R = n3(q);
  const arc = (ex: number, ey: number) => (q > 0 ? `A${R} ${R} 0 0 1 ${n3(ex)} ${n3(ey)}` : "");
  return `M${n3(x + q)} ${n3(y)}H${n3(x + w - q)}${arc(x + w, y + q)}V${n3(y + h - q)}${arc(x + w - q, y + h)}`
    + `H${n3(x + q)}${arc(x, y + h - q)}V${n3(y + q)}${arc(x + q, y)}Z`;
}

/**
 * Dims everything outside the current box and draws a 3 px border on it. Coordinates are in `size` space.
 * Defaults: dim 0.55 (fill --ink), radius 12, move 0.45 s (EASE.move, also the fade on and off), pad 8,
 * border --auto (the kit's highlight colour). Before the first stop, and from a null stop on, the layer's
 * opacity is 0; turning on again jumps the hole to the new box while invisible, then fades in there.
 * Stop times must increase. Append `el` to a layer of `size` (top-left at its origin) and place `tl` at 0.
 */
export function spotlight(size: { w: number; h: number }, stops: SpotStop[], o: SpotlightOpts = {}): Part<SVGSVGElement> {
  const dim = o.dim ?? 0.55;
  const radius = o.radius ?? 12;
  const move = o.move ?? 0.45;
  const pad = o.pad ?? 8;
  const ease = gsap.parseEase(EASE.move);
  const grow = (b: Box, op: number): State => ({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad, o: op });

  // before the first stop: off (the first box is reached by the jump-while-invisible rule below)
  const init: State = { x: 0, y: 0, w: 0, h: 0, o: 0 };
  const segs: Seg[] = [];
  const evalSeg = (s: Seg, t: number): State => {
    const k = move > 0 ? ease(clamp((t - s.at) / move)) : 1;
    return { x: lerp(s.from.x, s.to.x, k), y: lerp(s.from.y, s.to.y, k), w: lerp(s.from.w, s.to.w, k), h: lerp(s.from.h, s.to.h, k), o: lerp(s.from.o, s.to.o, k) };
  };
  const stateAt = (t: number): State => {
    let last: Seg | undefined;
    for (const s of segs) if (s.at <= t) last = s;
    return last ? evalSeg(last, t) : init;
  };

  let prev = -Infinity;
  for (const s of stops) {
    if (!(s.at > prev)) throw new Error(`spotlight: stop times must increase (got ${s.at} after ${prev})`);
    prev = s.at;
    const cur = stateAt(s.at);
    if (s.box) {
      const to = grow(s.box, 1);
      // invisible: jump to the new box and fade in there; visible: move from wherever the hole is now
      segs.push({ at: s.at, from: cur.o === 0 ? { ...to, o: 0 } : cur, to });
    } else {
      segs.push({ at: s.at, from: cur, to: { ...cur, o: 0 } });
    }
  }

  const el = svgEl("svg", { class: "k-spotlight", width: n3(size.w), height: n3(size.h), viewBox: `0 0 ${n3(size.w)} ${n3(size.h)}` });
  el.style.cssText = "position:absolute;left:0;top:0;pointer-events:none";
  const shade = svgEl("path", { class: "k-spot-dim", "fill-rule": "evenodd" });
  shade.style.cssText = `fill:var(--ink);fill-opacity:${n3(dim)}`;
  const border = svgEl("rect", { class: "k-spot-ring" });
  border.style.cssText = `fill:none;stroke:${cssColor(o.color ?? "--auto")};stroke-width:3`;
  el.append(shade, border);
  const outer = `M0 0H${n3(size.w)}V${n3(size.h)}H0Z`;
  const write = (s: State) => {
    el.style.opacity = n3(s.o);
    shade.setAttribute("d", outer + roundRect(s.x, s.y, s.w, s.h, radius));
    border.setAttribute("x", n3(s.x));
    border.setAttribute("y", n3(s.y));
    border.setAttribute("width", n3(s.w));
    border.setAttribute("height", n3(s.h));
    border.setAttribute("rx", n3(Math.max(0, Math.min(radius, s.w / 2, s.h / 2))));
  };

  const tl = tl0();
  const clock = channel(0, (t) => write(stateAt(t)));
  const end = stops.length ? stops[stops.length - 1]!.at + move : 0;
  if (end > 0) tl.fromTo(clock, { v: 0 }, { v: end, duration: end, ease: "none", immediateRender: false }, 0);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return { el, tl };
}
