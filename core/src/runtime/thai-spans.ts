// Thai text → nowrap word spans. Segments come pre-computed (PyThaiNLP newmm);
// this file never splits text itself.
import type { TextHelper } from "./types.ts";

const isBlank = (s: string) => s.trim() === "";

/** Untransformed layout width (getBoundingClientRect would include camera zoom). */
const layoutWidth = (s: HTMLElement) => s.offsetWidth;

/**
 * One `<span class="tw">` (white-space:nowrap) per non-whitespace segment; whitespace stays text nodes.
 * A span wider than `maxWidth` gets class "tw-break" (white-space:normal) so it may break instead of overflowing.
 * Replaces `el`'s content. Measure only works once `el` is laid out (in the document, fonts loaded).
 */
export function renderSegments(
  el: HTMLElement,
  segments: string[],
  opts: { maxWidth?: number; measure?: (s: HTMLElement) => number } = {},
): void {
  const doc = el.ownerDocument;
  const spans: HTMLElement[] = [];
  el.replaceChildren();
  for (const seg of segments) {
    if (isBlank(seg)) {
      el.append(doc.createTextNode(seg));
      continue;
    }
    const span = doc.createElement("span");
    span.className = "tw";
    span.style.whiteSpace = "nowrap";
    span.textContent = seg;
    el.append(span);
    spans.push(span);
  }
  const { maxWidth } = opts;
  if (maxWidth === undefined || !(maxWidth > 0)) return;
  const measure = opts.measure ?? layoutWidth;
  // Measure after all spans are in place: one layout pass.
  for (const span of spans) {
    if (measure(span) > maxWidth) {
      span.classList.add("tw-break");
      span.style.whiteSpace = "normal";
      span.style.overflowWrap = "anywhere";
    }
  }
}

/** `ctx.text`: looks every string up in the pre-computed segment map. */
export function createTextHelper(segments: Record<string, string[]>): TextHelper {
  return {
    th(el, text, opts) {
      const segs = Object.hasOwn(segments, text) ? segments[text] : undefined;
      if (!segs) throw new Error(`text not pre-segmented: ${JSON.stringify(text)} (add it to the sequence's texts export)`);
      if (segs.join("") !== text) throw new Error(`segments do not rejoin to text: ${JSON.stringify(text)}`);
      renderSegments(el, segs, { maxWidth: opts?.maxWidth });
    },
  };
}
