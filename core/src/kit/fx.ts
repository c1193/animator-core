// Entrance / emphasis helpers. pop/stagger/wipe add tweens to YOUR timeline at YOUR time (they set
// the hidden start state immediately, so call them while mounting). highlight/glow return parts.
// glow is a radial-gradient circle (no blur); keep it rare (STYLE.md §8).
import { BEAT, EASE, channel, cssColor, gsap, htmlEl, n3, padTo, preroll, svgEl, tl0, uid, type Box, type Part, type Timeline } from "./util.ts";

type Target = HTMLElement | SVGElement;

/** Squash-stretch pop-in (HTML or SVG). Origin: `origin` in % of the element box (default bottom centre). */
export function pop(tl: Timeline, target: Target, at: number, o: { origin?: string; dur?: number } = {}): Timeline {
  const origin = o.origin ?? "50% 100%";
  gsap.set(target, { scaleX: 0, scaleY: 0, autoAlpha: 0, transformOrigin: origin });
  tl.to(target, { autoAlpha: 1, duration: 0.04, ease: "none" }, at);
  tl.to(target, { scaleX: 0.84, scaleY: 1.18, duration: 0.15, ease: "power2.out" }, at);
  tl.to(target, { scaleX: 1.1, scaleY: 0.9, duration: 0.1, ease: "power1.inOut" }, at + 0.15);
  tl.to(target, { scaleX: 1, scaleY: 1, duration: (o.dur ?? BEAT.pop) - 0.25, ease: "back.out(2.2)" }, at + 0.25);
  return tl;
}

/** Staggered entrance for a set (rise = 24 px up + fade; pop = squash pop; fade). 0.06–0.1 s rhythm. */
export function stagger(tl: Timeline, targets: Target[], at: number, o: { each?: number; kind?: "rise" | "pop" | "fade"; from?: "start" | "end" | "center" } = {}): Timeline {
  const each = o.each ?? BEAT.stagger;
  const order = targets.map((t, i) => ({ t, i }));
  const n = targets.length;
  const rank = (i: number) => (o.from === "end" ? n - 1 - i : o.from === "center" ? Math.abs(i - (n - 1) / 2) : i);
  for (const { t, i } of order) {
    const a = at + rank(i) * each;
    if (o.kind === "pop") pop(tl, t, a);
    else if (o.kind === "fade") {
      gsap.set(t, { autoAlpha: 0 });
      tl.to(t, { autoAlpha: 1, duration: 0.3, ease: "power1.out" }, a);
    } else {
      gsap.set(t, { autoAlpha: 0, y: 24 });
      tl.to(t, { autoAlpha: 1, y: 0, duration: BEAT.enter, ease: EASE.enter }, a);
    }
  }
  return tl;
}

/** Clip-path wipe reveal (HTML, or SVG in Chrome) from one side. */
export function wipe(tl: Timeline, target: Target, at: number, o: { dir?: "right" | "left" | "down" | "up"; dur?: number } = {}): Timeline {
  const dir = o.dir ?? "right";
  const set = (p: number) => {
    const h = n3((1 - p) * 100);
    const inset = { right: `inset(0 ${h}% 0 0)`, left: `inset(0 0 0 ${h}%)`, down: `inset(0 0 ${h}% 0)`, up: `inset(${h}% 0 0 0)` }[dir];
    (target as HTMLElement).style.clipPath = inset;
  };
  const c = channel(0, set);
  tl.to(c, { v: 1, duration: o.dur ?? BEAT.enter + 0.15, ease: EASE.enter }, at);
  return tl;
}

/** Highlighter-pen swipe behind a world box (amber by default), drawn left → right. */
export function highlight(box: Box, o: { at: number; color?: string; dur?: number; out?: number; skew?: number; duration?: number }): Part<HTMLDivElement> {
  const el = htmlEl("div", `position:absolute;left:${n3(box.x - 8)}px;top:${n3(box.y + box.h * 0.12)}px;width:${n3(box.w + 16)}px;height:${n3(box.h * 0.8)}px;`
    + `background:color-mix(in oklab, ${cssColor(o.color ?? "--auto")} 70%, transparent);border-radius:6px 14px 8px 12px;transform-origin:0 50%`, "k-highlight");
  gsap.set(el, { scaleX: 0, skewX: o.skew ?? -6 });
  const tl = tl0();
  tl.to(el, { scaleX: 1, duration: o.dur ?? 0.5, ease: "power2.out" }, o.at);
  if (o.out !== undefined) tl.to(el, { autoAlpha: 0, duration: 0.35, ease: "power1.in" }, o.out);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return { el, tl };
}

/** Soft light behind a hero: an SVG radial-gradient circle (opacity pulse), never a blur. */
export function glow(o: { x: number; y: number; r: number; color?: string; at: number; dur?: number; peak?: number; hold?: number; duration?: number }): Part<SVGGElement> {
  const id = uid("kx");
  const g = svgEl("g", { class: "k-glow" });
  const grad = svgEl("radialGradient", { id });
  const c = cssColor(o.color ?? "--warn");
  for (const [off, a] of [[0, 0.55], [0.45, 0.22], [1, 0]] as const) {
    const s = svgEl("stop", { offset: off });
    s.style.cssText = `stop-color:${c};stop-opacity:${a}`;
    grad.append(s);
  }
  const circle = svgEl("circle", { cx: n3(o.x), cy: n3(o.y), r: n3(o.r), fill: `url(#${id})` });
  g.append(grad, circle);
  const ch = channel(0, (v) => {
    g.setAttribute("opacity", n3(v));
    circle.setAttribute("r", n3(o.r * (0.7 + 0.3 * Math.min(1, v / (o.peak ?? 1)))));
  });
  const tl = tl0();
  const dur = o.dur ?? 0.5;
  tl.to(ch, { v: o.peak ?? 1, duration: dur, ease: EASE.enter }, o.at);
  if (o.hold !== undefined) tl.to(ch, { v: 0, duration: dur, ease: "power1.in" }, o.at + dur + o.hold);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return { el: g, tl };
}
