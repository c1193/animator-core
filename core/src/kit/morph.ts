// morph(): shape-to-shape transforms (the Manim moment: "a file becomes data").
// MorphSVGPlugin does the hard part (normalizeStrings: matching segment counts, start points and
// winding); the kit interpolates the matched pairs itself from ONE progress channel. The path's
// d string is therefore a pure function of that channel: no representation flips between steps,
// so any seek order gives byte-identical DOM. Fills cross-fade between token colours the same way.
import { EASE, MorphSVGPlugin, channel, cssColor, mixVar, n3, padTo, preroll, svgEl, tl0, xform, type Part, type Timeline } from "./util.ts";

export interface MorphStep {
  /** Target path data (any shape; MorphSVG normalises point counts). */
  d: string;
  /** Sequence time the morph starts. */
  at: number;
  dur?: number;
  /** Fill token/colour at the end of this step. */
  fill?: string;
  ease?: string;
}

export interface MorphOpts {
  /** Starting fill (default --paper) and stroke (default --ink). */
  fill?: string;
  stroke?: string;
  width?: number;
  steps: MorphStep[];
  /** Pop-in at this time (default: visible from the start). */
  enter?: { at: number };
  /** Fade out at this time. */
  exit?: { at: number };
  duration?: number;
}

export interface Morph extends Part<SVGGElement> {
  path: SVGPathElement;
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** A matched pair from MorphSVGPlugin.normalizeStrings, pre-split for fast numeric interpolation. */
function pair(a: string, b: string): (t: number) => string {
  const [na, nb] = MorphSVGPlugin.normalizeStrings(a, b, { shapeIndex: "auto", map: "complexity" }) as [string, string];
  const parts = na.split(NUM);
  const va = (na.match(NUM) ?? []).map(Number);
  const vb = (nb.match(NUM) ?? []).map(Number);
  if (va.length !== vb.length || nb.split(NUM).join("|") !== parts.join("|")) {
    return (t) => (t < 0.5 ? na : nb); // structure mismatch (should not happen after normalisation)
  }
  return (t) => {
    let out = parts[0]!;
    for (let i = 0; i < va.length; i++) out += n3(va[i]! + (vb[i]! - va[i]!) * t) + parts[i + 1]!;
    return out;
  };
}

const tokenOf = (c: string) => (c.startsWith("--") ? c : undefined);
const fillBetween = (a: string, b: string, t: number) => {
  const ta = tokenOf(a), tb = tokenOf(b);
  return ta && tb ? mixVar(ta, tb, t) : cssColor(t < 0.5 ? a : b);
};

export function morph(d0: string, o: MorphOpts): Morph {
  const g = svgEl("g", { class: "k-morph" });
  const mover = svgEl("g", { class: "k-morph-move" });
  const path = svgEl("path", { d: d0 });
  path.style.cssText = `stroke:${cssColor(o.stroke ?? "--ink")};stroke-width:${n3(o.width ?? 4)};stroke-linejoin:round`;
  mover.append(path);
  g.append(mover);
  const mv = xform(mover);

  const shapesSeq = [d0, ...o.steps.map((s) => s.d)];
  const fills: string[] = [o.fill ?? "--paper"];
  for (const s of o.steps) fills.push(s.fill ?? fills[fills.length - 1]!);
  const lerps = o.steps.map((_, k) => pair(shapesSeq[k]!, shapesSeq[k + 1]!));
  // p in [0, n]: integer k = shape k at rest (the END form of step k-1, so resting never re-serialises)
  const write = (p: number) => {
    const n = lerps.length;
    const k = Math.min(n - 1, Math.max(0, Math.ceil(p) - 1));
    const t = n === 0 ? 0 : Math.min(1, Math.max(0, p - k));
    path.setAttribute("d", n === 0 ? d0 : lerps[k]!(t));
    path.style.fill = n === 0 ? cssColor(fills[0]!) : fillBetween(fills[k]!, fills[k + 1]!, t);
  };
  const prog = channel(0, write);

  const tl = tl0();
  if (o.enter) {
    mv.sx = 0;
    mv.sy = 0;
    tl.to(mv, { sx: 1, sy: 1, duration: 0.45, ease: "back.out(2)" }, o.enter.at);
  }
  o.steps.forEach((s, k) => {
    tl.to(prog, { v: k + 1, duration: s.dur ?? 0.9, ease: s.ease ?? EASE.move }, s.at);
  });
  if (o.exit) {
    const op = channel(1, (v) => g.setAttribute("opacity", n3(v)));
    tl.to(op, { v: 0, duration: 0.3, ease: EASE.exit }, o.exit.at);
  }
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return { el: g, tl, path };
}

/** Path data helpers for common morph shapes. */
export const shapes = {
  rect(x: number, y: number, w: number, h: number, r = 0): string {
    const q = Math.min(r, w / 2, h / 2);
    if (q <= 0) return `M${n3(x)} ${n3(y)}H${n3(x + w)}V${n3(y + h)}H${n3(x)}Z`;
    return `M${n3(x + q)} ${n3(y)}H${n3(x + w - q)}Q${n3(x + w)} ${n3(y)} ${n3(x + w)} ${n3(y + q)}V${n3(y + h - q)}Q${n3(x + w)} ${n3(y + h)} ${n3(x + w - q)} ${n3(y + h)}H${n3(x + q)}Q${n3(x)} ${n3(y + h)} ${n3(x)} ${n3(y + h - q)}V${n3(y + q)}Q${n3(x)} ${n3(y)} ${n3(x + q)} ${n3(y)}Z`;
  },
  /** A sheet of paper with a folded top-right corner. */
  sheet(x: number, y: number, w: number, h: number, fold = Math.min(w, h) * 0.26): string {
    return `M${n3(x)} ${n3(y)}H${n3(x + w - fold)}L${n3(x + w)} ${n3(y + fold)}V${n3(y + h)}H${n3(x)}Z`;
  },
  circle(cx: number, cy: number, r: number): string {
    return `M${n3(cx - r)} ${n3(cy)}A${n3(r)} ${n3(r)} 0 1 0 ${n3(cx + r)} ${n3(cy)}A${n3(r)} ${n3(r)} 0 1 0 ${n3(cx - r)} ${n3(cy)}Z`;
  },
};
