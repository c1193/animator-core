// Burned-in captions: one `.caption` element whose content is a pure function of timeline time.
// A driver tween's setter applies the cue active at t, so it stays correct for any seek order and
// for seeks that suppress events (no onUpdate / call() involved).
// The element is its own backing plate (tokens --caption-plate/-ink/-pad-x/-pad-y/-radius), sized to
// its text and hidden (visibility, never display:none) whenever no cue is active.
import { gsap } from "gsap";
import type { CaptionCue } from "../captions/chunk.ts";
import { renderSegments } from "./thai-spans.ts";

export interface CaptionsLayer {
  /** Full-stage, non-interactive layer holding the single `.caption` element. */
  el: HTMLElement;
  caption: HTMLElement;
  /** Paused, `duration` long; nest it at 0. */
  timeline: gsap.core.Timeline;
  /** Shows the state for time t (call once after the layer is in the document). */
  apply(t: number): void;
}

export function createCaptionsLayer(
  doc: Document,
  cues: CaptionCue[],
  opts: { duration: number; size: { w: number; h: number } },
): CaptionsLayer {
  const el = doc.createElement("div");
  el.className = "captions-layer";
  el.style.cssText = `position:absolute;left:0;top:0;width:${opts.size.w}px;height:${opts.size.h}px;pointer-events:none`;
  const caption = doc.createElement("div");
  caption.className = "caption";
  // Layout from tokens.css: a plate shrink-wrapped to its text, at most --caption-max-w wide (padding
  // included: border-box), centred above the bottom safe inset. Hidden until a cue is applied.
  caption.style.cssText = [
    "position:absolute", "left:0", "right:0", "margin:0 auto", "bottom:var(--safe-y)",
    "width:fit-content", "max-width:var(--caption-max-w)", "box-sizing:border-box",
    "padding:var(--caption-pad-y) var(--caption-pad-x)", "border-radius:var(--caption-radius)",
    "background-color:var(--caption-plate)", "text-align:center", "font-family:var(--font-body)",
    "font-size:var(--fs-caption)", "line-height:var(--lh-th)", "color:var(--caption-ink)",
    "visibility:hidden",
  ].join(";");
  el.append(caption);

  // Wrap width for the word-break check: the plate's widest text box (max-width minus side padding).
  // Not clientWidth: the box hugs whatever is on screen now. NaN without layout/tokens: no break check.
  const wrapWidth = (): number | undefined => {
    const cs = doc.defaultView?.getComputedStyle(caption);
    if (!cs) return undefined;
    const w = parseFloat(cs.maxWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return w > 0 ? w : undefined;
  };

  let shown = -2; // index of the cue on screen; -1 = none, -2 = never applied
  const apply = (t: number) => {
    // Half-open [start, end): contiguous cues hand over exactly at the shared boundary.
    const i = cues.findIndex((c) => c.start <= t && t < c.end);
    if (i === shown) return;
    shown = i;
    if (i < 0) {
      caption.replaceChildren();
      caption.style.visibility = "hidden"; // no empty plate
      return;
    }
    renderSegments(caption, cues[i]!.segments, { maxWidth: wrapWidth() });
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
