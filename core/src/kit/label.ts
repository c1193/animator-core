// label(): short on-screen text as a pill, banner, sticky note, number badge, chip or stamp.
// Every string goes through ctx.text.th (pre-segmented nowrap spans): a missing string throws.
import type { SequenceCtx } from "../runtime/types.ts";
import { BEAT, EASE, channel, gsap, htmlEl, n3, padTo, preroll, tl0, type Part, type Timeline } from "./util.ts";

export type LabelVariant = "pill" | "banner" | "sticky" | "badge" | "chip" | "stamp";
export type Tone = "paper" | "ink" | "ok" | "warn" | "bad" | "system" | "auto" | "addon" | "night";
export type Anchor = "center" | "top" | "bottom" | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type TextCtx = Pick<SequenceCtx, "text">;

/** Fills that need paper text; the rest take ink text (STYLE.md §2 contrast rule). */
const DARK: ReadonlySet<Tone> = new Set<Tone>(["ink", "system", "addon", "night"]);

export const toneFill = (t: Tone) => `var(--${t})`;
export const toneText = (t: Tone) => (DARK.has(t) ? "var(--paper)" : "var(--ink)");

const SHADOW = "color-mix(in srgb, var(--ink) 16%, transparent)";

const ANCHOR: Record<Anchor, [number, number]> = {
  center: [-50, -50], top: [-50, 0], bottom: [-50, -100], left: [0, -50], right: [-100, -50],
  "top-left": [0, 0], "top-right": [-100, 0], "bottom-left": [0, -100], "bottom-right": [-100, -100],
};

export interface LabelOpts {
  x: number;
  y: number;
  variant?: LabelVariant;
  tone?: Tone;
  anchor?: Anchor;
  size?: "lg" | "md" | "sm";
  /** Dashed outline = a possibility, not a fact (STYLE.md §7). */
  dashed?: boolean;
  /** Callout pointer on one side (pill only). */
  tail?: "down" | "up" | "left" | "right";
  /** Degrees. Sticky notes and stamps only; everything else stays level. */
  rotate?: number;
  /** Wrap width for sticky notes (px); single-line variants pass it to th() as the break limit. */
  maxWidth?: number;
  enter?: { at: number; kind?: "pop" | "slide" | "wipe" | "thunk" | "none" };
  exit?: { at: number };
  duration?: number;
}

export interface Label extends Part<HTMLDivElement> {
  body: HTMLDivElement;
  text: HTMLSpanElement;
  /** Small scale bump to re-point attention (no colour flash). */
  pulse(tl: Timeline, at: number): void;
  out(tl: Timeline, at: number): void;
}

const FS = { lg: "var(--fs-title)", md: "var(--fs-label)", sm: "var(--fs-chip)" };

function variantCss(v: LabelVariant, tone: Tone, size: "lg" | "md" | "sm", dashed: boolean): string {
  const fill = toneFill(tone);
  const ink = toneText(tone);
  const border = `var(--line) ${dashed ? "dashed" : "solid"} var(--ink)`;
  switch (v) {
    case "pill":
      return `display:inline-flex;align-items:center;padding:0.04em 0.74em 0.08em;border:${border};border-radius:var(--radius-chip);`
        + `background:${fill};color:${ink};font:600 ${FS[size]}/var(--lh-th) var(--font-display);white-space:nowrap;box-shadow:0 6px 0 0 ${SHADOW}`;
    case "banner":
      return `display:inline-flex;align-items:center;padding:0.06em 1.25em 0.1em;background:${tone === "paper" ? "var(--system)" : fill};`
        + `color:${tone === "paper" ? "var(--paper)" : ink};font:700 ${FS[size]}/var(--lh-th) var(--font-display);white-space:nowrap;`
        + "clip-path:polygon(0 0,100% 0,calc(100% - 0.55em) 50%,100% 100%,0 100%,0.55em 50%)";
    case "sticky":
      return `display:block;padding:0.75em 0.85em 0.95em;background:color-mix(in oklab, var(--${tone === "paper" ? "warn" : tone}) 52%, var(--paper));`
        + `color:var(--ink);font:600 var(--fs-row)/var(--lh-th) var(--font-body);white-space:normal;box-shadow:7px 9px 0 0 ${SHADOW}`;
    case "badge":
      return `display:inline-flex;align-items:center;justify-content:center;min-width:1.65em;height:1.65em;padding:0 0.42em;box-sizing:border-box;`
        + `border:${border};border-radius:var(--radius-chip);background:${tone === "paper" ? "var(--bad)" : fill};color:${tone === "paper" ? "var(--ink)" : ink};`
        + `font:700 ${FS[size === "md" ? "sm" : size]}/1.65 var(--font-display);white-space:nowrap;box-shadow:0 4px 0 0 ${SHADOW}`;
    case "chip":
      return `display:inline-flex;align-items:center;padding:0 0.62em;border:var(--line-thin) ${dashed ? "dashed" : "solid"} color-mix(in srgb, var(--ink) 30%, transparent);`
        + `border-radius:var(--radius-chip);background:${tone === "paper" ? "var(--paper-shade)" : fill};color:${tone === "paper" ? "var(--ink-soft)" : ink};`
        + "font:600 var(--fs-chip)/var(--lh-th) var(--font-body);white-space:nowrap";
    case "stamp": {
      const c = tone === "paper" ? "var(--bad)" : fill;
      return `display:inline-flex;align-items:center;padding:0.02em 0.5em 0.06em;border:5px solid ${c};outline:2px solid ${c};outline-offset:4px;`
        + `border-radius:10px;color:${c};font:700 ${FS[size]}/var(--lh-th) var(--font-display);white-space:nowrap;background:color-mix(in srgb, var(--paper) 55%, transparent)`;
    }
  }
}

function tailEl(dir: "down" | "up" | "left" | "right", fill: string): HTMLDivElement {
  const s = 22;
  const pos = {
    down: `left:calc(50% - ${s / 2}px);bottom:-${s / 2 + 2}px;border-width:0 var(--line) var(--line) 0`,
    up: `left:calc(50% - ${s / 2}px);top:-${s / 2 + 2}px;border-width:var(--line) 0 0 var(--line)`,
    left: `top:calc(50% - ${s / 2}px);left:-${s / 2 + 2}px;border-width:0 0 var(--line) var(--line)`,
    right: `top:calc(50% - ${s / 2}px);right:-${s / 2 + 2}px;border-width:var(--line) var(--line) 0 0`,
  }[dir];
  return htmlEl("div", `position:absolute;width:${s}px;height:${s}px;box-sizing:border-box;background:${fill};border-style:solid;border-color:var(--ink);transform:rotate(45deg);${pos}`, "k-tail");
}

export function label(ctx: TextCtx, text: string, opts: LabelOpts): Label {
  const v = opts.variant ?? "pill";
  const tone = opts.tone ?? "paper";
  const size = opts.size ?? (v === "chip" ? "sm" : "md");
  const anchor = opts.anchor ?? "center";
  const [ax, ay] = ANCHOR[anchor];

  const el = htmlEl("div", `position:absolute;left:${n3(opts.x)}px;top:${n3(opts.y)}px;transform:translate(${ax}%, ${ay}%);`, `k-label k-${v}`);
  const body = htmlEl("div", `position:relative;${variantCss(v, tone, size, !!opts.dashed)}`, "k-label-body");
  const span = htmlEl("span", "", "k-label-text");
  if (v === "sticky") {
    body.style.width = `${opts.maxWidth ?? 300}px`;
    body.style.boxSizing = "border-box";
    body.append(htmlEl("div", "position:absolute;left:calc(50% - 48px);top:-16px;width:96px;height:30px;background:color-mix(in srgb, var(--paper) 72%, transparent);transform:rotate(-3deg)", "k-tape"));
  }
  if (opts.tail && v === "pill") body.append(tailEl(opts.tail, toneFill(tone)));
  body.append(span);
  el.append(body);
  // Thai-safe text (throws if not pre-segmented). Single-line variants only break an over-wide word.
  ctx.text.th(span, text, opts.maxWidth ? { maxWidth: opts.maxWidth } : undefined);

  const originX = 50 + ax + 50; // anchor point inside the box, in %
  const originY = 50 + ay + 50;
  const tl = tl0();
  const rot = v === "sticky" || v === "stamp" ? (opts.rotate ?? (v === "stamp" ? -8 : -2)) : 0;
  // Baseline: GSAP owns every property an entrance, pulse or exit may tween, from mount.
  gsap.set(body, { rotation: rot, x: 0, y: 0, scaleX: 1, scaleY: 1, autoAlpha: 1, transformOrigin: `${originX}% ${originY}%` });

  const enter = opts.enter ?? { at: 0, kind: "none" as const };
  const kind = enter.kind ?? (v === "stamp" ? "thunk" : "pop");
  const a = enter.at;
  if (kind === "pop") {
    gsap.set(body, { scaleX: 0, scaleY: 0, autoAlpha: 0 });
    tl.to(body, { autoAlpha: 1, duration: 0.05, ease: "none" }, a);
    tl.to(body, { scaleX: 0.86, scaleY: 1.16, duration: 0.15, ease: "power2.out" }, a);
    tl.to(body, { scaleX: 1.08, scaleY: 0.92, duration: 0.1, ease: "power1.inOut" }, a + 0.15);
    tl.to(body, { scaleX: 1, scaleY: 1, duration: 0.27, ease: "back.out(2.2)" }, a + 0.25);
  } else if (kind === "slide") {
    gsap.set(body, { y: 26, autoAlpha: 0 });
    tl.to(body, { y: 0, autoAlpha: 1, duration: BEAT.enter, ease: EASE.enter }, a);
  } else if (kind === "thunk") {
    gsap.set(body, { scale: 1.9, autoAlpha: 0 });
    tl.to(body, { scale: 1, autoAlpha: 1, duration: 0.16, ease: "power4.in" }, a);
    tl.to(body, { scale: 0.94, duration: 0.06, ease: "power1.out" }, a + 0.16);
    tl.to(body, { scale: 1, duration: 0.2, ease: EASE.pop }, a + 0.22);
  } else if (kind === "wipe") {
    // Reveal from the anchor side through a clip channel (extends past the box: keeps the hard shadow).
    const fromRight = anchor.endsWith("right");
    const clip = channel(0, (p) => {
      const hidden = n3((1 - p) * 110);
      el.style.clipPath = fromRight ? `inset(-30% -10% -40% ${hidden}%)` : `inset(-30% ${hidden}% -40% -10%)`;
    });
    tl.to(clip, { v: 1, duration: BEAT.enter + 0.1, ease: EASE.enter }, a);
    gsap.set(body, { x: fromRight ? 18 : -18 });
    tl.to(body, { x: 0, duration: BEAT.enter + 0.1, ease: EASE.enter }, a);
  }

  const api: Label = {
    el, tl, body, text: span,
    pulse(t, at) {
      t.to(body, { scaleX: 1.1, scaleY: 1.1, duration: 0.12, ease: "power2.out" }, at);
      t.to(body, { scaleX: 1, scaleY: 1, duration: 0.3, ease: EASE.pop }, at + 0.12);
    },
    out(t, at) {
      t.to(body, { scaleX: 0.82, scaleY: 0.82, autoAlpha: 0, duration: BEAT.exit, ease: EASE.exit }, at);
    },
  };
  if (opts.exit) api.out(tl, opts.exit.at);
  padTo(tl, opts.duration ?? 0);
  preroll(tl);
  return api;
}
