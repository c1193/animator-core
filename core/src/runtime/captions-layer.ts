// Burned-in captions: one `.caption` element whose content is a pure function of timeline time.
// A driver tween's setter applies the cue active at t, so it stays correct for any seek order and
// for seeks that suppress events (no onUpdate / call() involved).
// The element is its own backing plate (tokens --caption-plate/-ink/-pad-x/-pad-y/-radius), sized to
// its text and hidden (visibility, never display:none) whenever no cue is active.
// meta.captions may move and size the plate per video (CaptionLayout): written inline on the plate, never by
// redefining the --safe-* tokens, which the audit reads to judge where the plate may go.
// fit: "shrink" lowers the font of a cue too wide for one line (see shrinkToLine). Every measurement here runs after
// startComposition has awaited the bundled fonts (compose.ts fontsLoaded, before this layer exists), so the check page
// and every render worker measure the same glyphs.
import { gsap } from "gsap";
import type { CaptionCue } from "../captions/chunk.ts";
import type { Aspect, CaptionLayout } from "../spec/types.ts";
import { SAFE_AREA } from "./safe-area.ts";
import { renderSegments } from "./thai-spans.ts";

/** Default meta.captions.minFontPx: 80 % of the effective font size, rounded up to whole px (68 -> 55, 52 -> 42). */
export const defaultMinFontPx = (fontPx: number): number => Math.ceil(fontPx * 0.8);

/**
 * The plate's text on one line at its current font size, px: the plate's computed width at `width: max-content` without
 * max-width, minus the side padding. The computed style is the path wrapWidth reads: the used layout width (border-box),
 * untransformed (camera or render scaling never enter it), and exact to 1/64 px where offsetWidth rounds to whole px
 * (Chrome: 553.688 vs 554). Not `fit-content`: the rail plate's left/right would clamp it to the band, so a too-wide cue
 * would never look too wide. The plate's own width and max-width are put back before returning (synchronous: nothing
 * paints in between). NaN without layout (happy-dom): no shrink.
 */
export function lineWidth(plate: HTMLElement): number {
  const s = plate.style;
  const { width, maxWidth } = s;
  s.width = "max-content";
  s.maxWidth = "none";
  const cs = plate.ownerDocument.defaultView!.getComputedStyle(plate);
  const w = parseFloat(cs.width) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  s.width = width;
  s.maxWidth = maxWidth;
  return w;
}

export interface CaptionsLayer {
  /** Full-stage, non-interactive layer holding the single `.caption` element. */
  el: HTMLElement;
  caption: HTMLElement;
  /** Paused, `duration` long; nest it at 0. */
  timeline: gsap.core.Timeline;
  /** Shows the state for time t (call once after the layer is in the document). */
  apply(t: number): void;
}

/**
 * Where the plate goes (CSS declarations). Without a layout: the tokens, centred between --safe-left and
 * --safe-rail-right on --safe-bottom. `frame` centres it on the frame instead.
 * The plate never leaves the room its alignment has:
 * - rail: the band between --safe-left and --safe-rail-right, which --caption-max-w fills (tokens test).
 * - frame: centred, so it is 2 x the distance from the centre to the nearest of the side insets and the right rail
 *   (9:16: 2 * ((1080 - 230) - 540) = 620). The rail counts whatever bottomPx says: at the default bottom the plate
 *   reaches below --safe-rail-top, and a plate raised above it (a large bottomPx) is still capped, conservatively.
 *   Without maxWidthPx the token still sets the width where it is narrower (16:9: 1440 under a 1728 cap), via CSS
 *   min(), which Chrome computes to px.
 * A maxWidthPx can only shrink that room, never grow it. The word-break check reads the computed max-width, so it
 * wraps where the plate really does.
 */
function plateBox(size: { w: number; h: number }, aspect: Aspect | undefined, layout: CaptionLayout): string[] {
  const frame = layout.align === "frame";
  let maxWidth = "var(--caption-max-w)";
  if (frame || layout.maxWidthPx !== undefined) {
    if (!aspect) throw new Error("captions: align: frame and maxWidthPx need the composition aspect (its safe area caps the plate)");
    const safe = SAFE_AREA[aspect];
    const room = frame ? size.w - 2 * Math.max(safe.left, safe.right, safe.railRight) : size.w - safe.left - safe.railRight;
    maxWidth = layout.maxWidthPx !== undefined ? `${Math.min(layout.maxWidthPx, room)}px` : `min(var(--caption-max-w), ${room}px)`;
  }
  return [
    "position:absolute",
    ...(frame ? ["left:0px", "right:0px", "margin:0px auto"] : ["left:var(--safe-left)", "right:var(--safe-rail-right)", "margin:0 auto"]),
    `bottom:${layout.bottomPx !== undefined ? `${layout.bottomPx}px` : "var(--safe-bottom)"}`,
    "width:fit-content", `max-width:${maxWidth}`,
  ];
}

export function createCaptionsLayer(
  doc: Document,
  cues: CaptionCue[],
  opts: {
    duration: number; size: { w: number; h: number }; aspect?: Aspect; layout?: CaptionLayout;
    /** fit: shrink's one-line width of the plate's text at its current font size (default lineWidth; a test seam) */
    measureLine?: (plate: HTMLElement) => number;
  },
): CaptionsLayer {
  const layout = opts.layout ?? {};
  const fit = layout.fit === "shrink";
  const measureLine = opts.measureLine ?? lineWidth;
  const fontDecl = layout.fontPx !== undefined ? `${layout.fontPx}px` : "var(--fs-caption)";
  const el = doc.createElement("div");
  el.className = "captions-layer";
  el.style.cssText = `position:absolute;left:0;top:0;width:${opts.size.w}px;height:${opts.size.h}px;pointer-events:none`;
  const caption = doc.createElement("div");
  caption.className = "caption";
  // Layout from tokens.css: a plate shrink-wrapped to its text, at most --caption-max-w wide (padding
  // included: border-box), on the bottom safe inset and centred between the left inset and the right rail
  // (16:9: the frame centre; 9:16: x 460, clear of the button rail), unless meta.captions says otherwise
  // (plateBox). Hidden until a cue is applied.
  caption.style.cssText = [
    ...plateBox(opts.size, opts.aspect, layout), "box-sizing:border-box",
    "padding:var(--caption-pad-y) var(--caption-pad-x)", "border-radius:var(--caption-radius)",
    "background-color:var(--caption-plate)", "text-align:center", "font-family:var(--font-body)",
    `font-size:${fontDecl}`, "line-height:var(--lh-th)",
    "color:var(--caption-ink)", "visibility:hidden",
  ].join(";");
  if (fit) caption.dataset.fit = "shrink"; // the audit's caption-wraps applies to this plate only
  el.append(caption);

  // Wrap width for the word-break check: the plate's widest text box (max-width minus side padding).
  // Not clientWidth: the box hugs whatever is on screen now. NaN without layout/tokens: no break check.
  const wrapWidth = (): number | undefined => {
    const cs = doc.defaultView?.getComputedStyle(caption);
    if (!cs) return undefined;
    const w = parseFloat(cs.maxWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return w > 0 ? w : undefined;
  };

  /**
   * fit: shrink, with the cue rendered at the full size: when its one-line width (measureLine) does not fit `wrap`, sets
   * the largest whole-px font size below the full one at which it fits, never below minFontPx (default
   * defaultMinFontPx). Each candidate is measured, since glyph advances do not scale exactly with the font. Nothing
   * fits down to the minimum: the plate stays at the minimum and wraps there. A pure function of the cue and the fonts,
   * so the check page and the render agree. Returns whether the size changed.
   */
  const shrinkToLine = (wrap: number): boolean => {
    const w = measureLine(caption);
    if (!(w > 0) || w <= wrap) return false;
    const full = parseFloat(caption.ownerDocument.defaultView!.getComputedStyle(caption).fontSize);
    if (!(full > 0)) return false;
    const lo = layout.minFontPx ?? defaultMinFontPx(full);
    const hi = Math.ceil(full) - 1;
    if (lo > hi) return false; // no room below the full size: wraps as with fit off
    const fits = (px: number) => {
      caption.style.fontSize = `${px}px`;
      return measureLine(caption) <= wrap;
    };
    let px = Math.min(hi, Math.max(lo, Math.floor((full * wrap) / w))); // the proportional estimate
    if (fits(px)) {
      while (px < hi && fits(px + 1)) px++;
    } else {
      while (px > lo) if (fits(--px)) break;
    }
    caption.style.fontSize = `${px}px`;
    return true;
  };

  let shown = -2; // index of the cue on screen; -1 = none, -2 = never applied
  const apply = (t: number) => {
    // Half-open [start, end): contiguous cues hand over exactly at the shared boundary.
    const i = cues.findIndex((c) => c.start <= t && t < c.end);
    if (i === shown) return;
    shown = i;
    if (fit) caption.style.fontSize = fontDecl; // every cue (and the empty plate) starts at the full size: no shrink carries over
    if (i < 0) {
      caption.replaceChildren();
      caption.style.visibility = "hidden"; // no empty plate
      return;
    }
    const segments = cues[i]!.segments;
    const maxWidth = wrapWidth();
    renderSegments(caption, segments, { maxWidth });
    // Re-render after a shrink: which words get tw-break depends on the font size.
    if (fit && maxWidth !== undefined && shrinkToLine(maxWidth)) renderSegments(caption, segments, { maxWidth });
    caption.style.visibility = "visible";
  };

  // GSAP rounds tweened values to 1e-6 s; frame times are 1/fps apart, so this never decides a frame.
  let time = 0;
  const driver = {
    get t() { return time; },
    set t(v: number) { time = v; apply(v); },
  };
  const timeline = gsap.timeline({ paused: true });
  timeline.fromTo(driver, { t: 0 }, { t: opts.duration, duration: opts.duration, ease: "none", immediateRender: false }, 0);
  return { el, caption, timeline, apply };
}
