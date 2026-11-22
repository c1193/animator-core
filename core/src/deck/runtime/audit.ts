// Deck self-audit (browser side) of the frame on screen: the frame audit of the video path (core/src/runtime/audit.ts,
// reused unchanged and unfiltered) plus the deck's own checks on the current slide, its page frame included:
// - text-too-small: visible text whose size on screen is below 28 px (the legibility floor at 1920×1080);
// - line-too-thin: a visible border, or an SVG stroke, thinner than 2 px on screen. Not lines: a border side whose colour
//   is fully transparent, a seam (a filled shape's stroke in its own fill colour, which only closes the gaps between
//   faces), and the strokes inside the kit's iso parts (frozen kit: their 1.6 px rim is an accepted exception);
// - overlap: two visible text holders whose glyph boxes lie on top of each other;
// - text-overflow (the frame audit's kind, one more case): text of a classic layout that runs past its layout box
//   (`.deck-layout`, which sits at the slide's content box): a list too long for the page, a statement that does not
//   fit. Scene slides and art scenes are not held to this: they own their part of the stage.
// Glyph boxes are the face's full height (1.495 em for Kanit, the deck face; 1.65 em for IBM Plex Sans Thai and 1.3 em
// for Anuphan, the video path's faces): the room Thai marks above and below a line take. So a line-height below that
// is reported twice over: the frame audit's text-overflow (the last line's glyphs hang out of the box) and overlap
// (against the text set right above or below it).
// Sizes on screen are relative to the stage (its fit to the window aside): font-size or line width × the element's
// own and its ancestors' transforms (a camera zoom, a scaled group). data-audit~="small-ok" on an element or an
// ancestor exempts it from the first two (a figure's own pixels); data-audit~="overlap-ok" from the third.
// window.__deck.audit() runs it on the current hold; core/src/deck/check.ts drives it.
import { audit, type Issue } from "../../runtime/audit.ts";

export type DeckIssueKind = Issue["kind"] | "text-too-small" | "line-too-thin" | "overlap";
/** `hold` is 1-based, as in the URL hash and in the still's name (<NN>-<id>-h<hold>.png). */
export interface DeckIssue { slide: string; hold: number; kind: DeckIssueKind; detail: string }

/** The floors at 1920×1080 (deck --fs-chip is 28 px), and the rounding a value exactly on a floor may carry. */
const MIN_TEXT_PX = 28;
const MIN_LINE_PX = 2;
const EPS = 0.01;
/** Text may touch: lines overlap when they intersect by more than this, across and down. */
const OVERLAP_PX = 2;
/** A classic layout's box: its text stays inside it (a line may pass an edge by OVERLAP_PX at most). */
const LAYOUT = ".deck-layout";
const SMALL_OK = '[data-audit~="small-ok"]';
const OVERLAP_OK = '[data-audit~="overlap-ok"]';
/** The kit counter's clip windows (see core/src/runtime/audit.ts): only the text inside the window is on screen. */
const CLIP_OK = '[data-audit~="clip-ok"]';
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "TITLE", "DEFS", "NOSCRIPT"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
/** SVG elements that draw a stroke, and the containers whose content is never drawn as it is. */
const SHAPES = new Set(["path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text"]);
/** Filled shapes whose stroke may be a seam (a line or polyline is a stroke first, whatever its fill). */
const FILLED = new Set(["path", "polygon", "rect", "circle", "ellipse"]);
/** The kit's iso parts (core/src/kit/iso.ts), each drawn whole by the kit; not .k-iso-scene, which holds any part. */
const KIT_ISO = ".k-iso-block, .k-iso-tile, .k-building, .k-server, .k-desk, .k-factory, .k-tree";
const NOT_DRAWN = new Set(["defs", "clipPath", "mask", "marker", "pattern", "symbol"]);

interface Box { left: number; top: number; right: number; bottom: number }

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (b: Box) => `[${r1(b.left)}, ${r1(b.top)}, ${r1(b.right)}, ${r1(b.bottom)}]`;
const boxOf = (r: { left: number; top: number; right: number; bottom: number }): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const clip = (a: Box, b: Box): Box | undefined => {
  const c = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return c.right > c.left && c.bottom > c.top ? c : undefined;
};

/** As the frame audit names an element: slide, tag, classes and the start of its text. */
function describe(el: Element): string {
  const seq = el.closest("[data-seq]")?.getAttribute("data-seq");
  const cls = el.getAttribute("class")?.trim() ? `.${el.getAttribute("class")!.trim().split(/\s+/).join(".")}` : "";
  const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return `${seq ? `${seq} ` : ""}${el.tagName.toLowerCase()}${cls} ${JSON.stringify(short)}`;
}

/** Holds text itself: a non-blank text node child or a word span (span.tw) child, as in the frame audit. */
function holdsText(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el.classList.contains("tw")) return false;
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") return true;
    if (n.nodeType === 1 && (n as Element).classList.contains("tw")) return true;
  }
  return false;
}

/** One inset() length as a fraction of `size`; NaN when it cannot be resolved. */
function insetFraction(v: string, size: number): number {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return NaN;
  if (v.endsWith("%")) return n / 100;
  if (n === 0) return 0;
  return v.endsWith("px") && size > 0 ? n / size : NaN;
}

/** A `clip-path: inset(...)` whose opposite insets meet hides everything (a wipe that has not started). */
function clipHides(cs: CSSStyleDeclaration, el: Element): boolean {
  const m = /^inset\((.*)\)$/.exec((cs.getPropertyValue("clip-path") ?? "").trim());
  if (!m) return false;
  const parts = m[1]!.split(/\s+round\s+/)[0]!.trim().split(/\s+/);
  if (parts.length > 4) return false;
  const [t, r = t, b = t, l = r] = parts as [string, string?, string?, string?];
  const rect = el.getBoundingClientRect();
  const w = el.namespaceURI === HTML_NS ? (el as HTMLElement).offsetWidth : rect.width;
  const h = el.namespaceURI === HTML_NS ? (el as HTMLElement).offsetHeight : rect.height;
  return insetFraction(t, h) + insetFraction(b!, h) >= 1 - 1e-6 || insetFraction(l!, w) + insetFraction(r!, w) >= 1 - 1e-6;
}

/** On screen: visible, laid out, and no ancestor up to the stage display:none, at opacity 0 or wiped away. */
function isVisible(el: Element, stage: Element): boolean {
  const view = el.ownerDocument.defaultView!;
  if (view.getComputedStyle(el).visibility !== "visible" || el.getClientRects().length === 0) return false;
  for (let e: Element | null = el; e; e = e === stage ? null : e.parentElement) {
    const cs = view.getComputedStyle(e);
    if (cs.display === "none" || Number(cs.opacity) === 0 || clipHides(cs, e)) return false;
  }
  return true;
}

/** Area scale of a 2D matrix (the geometric mean of its axes). */
const matScale = (m: { a: number; b: number; c: number; d: number }) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

/** Scale of an element's own px on screen, relative to the stage: its and its ancestors' transforms below the stage. */
function scaleOf(el: Element, stage: HTMLElement, stageScale: number): number {
  const view = el.ownerDocument.defaultView!;
  if (el.namespaceURI === SVG_NS) {
    const ctm = (el as SVGGraphicsElement).getScreenCTM?.();
    return ctm ? matScale(ctm) / stageScale : 1;
  }
  let s = 1;
  for (let e: Element | null = el; e && e !== stage; e = e.parentElement) {
    const cs = view.getComputedStyle(e);
    if (cs.transform && cs.transform !== "none") s *= matScale(new view.DOMMatrix(cs.transform));
    if (cs.scale && cs.scale !== "none") {
      const [x = 1, y = x] = cs.scale.split(/\s+/).map(Number);
      s *= Math.sqrt(Math.abs(x * y));
    }
  }
  return s;
}

/**
 * The glyph boxes of the element's own text (direct text nodes and word spans), one per line fragment, in viewport px.
 * A glyph box is the font's full height (ascent + descent), whatever the line-height.
 */
function glyphRects(el: Element): DOMRect[] {
  const rects: DOMRect[] = [];
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(n);
      rects.push(...range.getClientRects());
    } else if (n.nodeType === 1 && (n as Element).classList.contains("tw")) {
      rects.push(...(n as Element).getClientRects());
    }
  }
  return rects.filter((r) => r.width > 0 && r.height > 0);
}

/** The element's own lines on screen: its glyph boxes, cut to the clip-ok window it sits in and to the stage. */
function lineBoxes(el: Element, win: Element | null, stageBox: Box): Box[] {
  const winBox = win ? boxOf(win.getBoundingClientRect()) : undefined;
  const out: Box[] = [];
  for (const r of glyphRects(el)) {
    let b: Box | undefined = boxOf(r);
    if (winBox) b = clip(b, winBox);
    if (b) b = clip(b, stageBox);
    if (b) out.push(b);
  }
  return out;
}

/** The first pair of boxes, one from each list, that intersect by more than OVERLAP_PX both ways. */
function overlapOf(a: Box[], b: Box[]): Box | undefined {
  for (const x of a) {
    for (const y of b) {
      const c = clip(x, y);
      if (c && c.right - c.left > OVERLAP_PX && c.bottom - c.top > OVERLAP_PX) return c;
    }
  }
  return undefined;
}

/** A computed colour with alpha 0: transparent, rgba(…, 0), or the slash form (rgb(… / 0), color(… / 0)). */
const clear = (c: string) => c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);

/** The thinnest drawn border side of an HTML element, in its own px; undefined without one. A clear side is not drawn. */
function thinnestBorder(cs: CSSStyleDeclaration): number | undefined {
  let min: number | undefined;
  for (const side of ["top", "right", "bottom", "left"]) {
    const style = cs.getPropertyValue(`border-${side}-style`);
    const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
    if (style === "none" || style === "hidden" || !(w > 0) || clear(cs.getPropertyValue(`border-${side}-color`))) continue;
    if (min === undefined || w < min) min = w;
  }
  return min;
}

/**
 * The stroke width of an SVG shape that draws one as a line, in its own user units; undefined otherwise: no stroke, a
 * seam (a filled shape stroked in its fill colour), or a stroke inside one of the kit's iso parts.
 */
function strokeWidth(el: Element, cs: CSSStyleDeclaration): number | undefined {
  if (el.namespaceURI !== SVG_NS || !SHAPES.has(el.localName)) return undefined;
  for (let e: Element | null = el.parentElement; e && e.namespaceURI === SVG_NS; e = e.parentElement) {
    if (NOT_DRAWN.has(e.localName)) return undefined;
  }
  if (cs.stroke === "none" || Number(cs.strokeOpacity) === 0) return undefined;
  if (FILLED.has(el.localName) && cs.fill !== "none" && cs.fill === cs.stroke) return undefined;
  if (el.closest(KIT_ISO)) return undefined;
  const w = parseFloat(cs.strokeWidth);
  return w > 0 ? w : undefined;
}

/**
 * Checks the frame on screen. `slide` is the current slide's id (its `.seq` must be on the stage), `hold` 1-based.
 * The frame audit's issues come first.
 */
export function deckAudit(stage: HTMLElement, slide: string, hold: number): DeckIssue[] {
  const root = [...stage.querySelectorAll<HTMLElement>(":scope > .seq")].find((s) => s.dataset.seq === slide);
  if (!root) throw new Error(`deckAudit: slide "${slide}" is not on the stage`);
  const view = stage.ownerDocument.defaultView!;
  const sb = stage.getBoundingClientRect();
  const stageBox = boxOf(sb);
  const stageScale = stage.offsetWidth > 0 ? sb.width / stage.offsetWidth : 1;
  const els = [root, ...root.querySelectorAll("*")];

  const issues: DeckIssue[] = audit(0, stage).map((i) => ({ slide, hold, kind: i.kind, detail: i.detail }));
  const add = (kind: DeckIssueKind, detail: string) => issues.push({ slide, hold, kind, detail });

  const texts: { el: Element; lines: Box[]; win: Element | null }[] = [];
  for (const el of els) {
    if (!isVisible(el, stage)) continue;
    const cs = view.getComputedStyle(el);
    const scale = scaleOf(el, stage, stageScale);
    const small = el.closest(SMALL_OK) !== null;
    const text = holdsText(el);
    if (text && !small) {
      const px = parseFloat(cs.fontSize) * scale;
      if (px < MIN_TEXT_PX - EPS) {
        add("text-too-small", `${describe(el)}: ${r1(px)} px on screen (font-size ${cs.fontSize}${scale === 1 ? "" : ` × ${r1(scale * 100) / 100}`}) < ${MIN_TEXT_PX} px`);
      }
    }
    if (!small) {
      const border = el.namespaceURI === HTML_NS ? thinnestBorder(cs) : undefined;
      const stroke = strokeWidth(el, cs);
      const line = border ?? stroke;
      if (line !== undefined && line * scale < MIN_LINE_PX - EPS) {
        add("line-too-thin", `${describe(el)}: ${border !== undefined ? "border" : "stroke"} ${r1(line * scale)} px on screen < ${MIN_LINE_PX} px`);
      }
    }
    if (text) {
      const win = el.closest(CLIP_OK);
      const lines = lineBoxes(el, win, stageBox);
      const layout = el.closest(LAYOUT);
      if (layout && lines.length) {
        const box = boxOf(layout.getBoundingClientRect());
        const out = lines.find((l) => l.left < box.left - OVERLAP_PX || l.top < box.top - OVERLAP_PX || l.right > box.right + OVERLAP_PX || l.bottom > box.bottom + OVERLAP_PX);
        if (out) add("text-overflow", `${describe(el)}: text ${fmt(out)} runs past the slide's content box ${fmt(box)}`);
      }
      if (lines.length && !el.closest(OVERLAP_OK)) texts.push({ el, lines, win });
    }
  }

  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i]!;
      const b = texts[j]!;
      // nested text is one block; two lines of the same clip window are a counter's strip, one shown at a time
      if (a.el.contains(b.el) || b.el.contains(a.el) || (a.win && a.win === b.win)) continue;
      const hit = overlapOf(a.lines, b.lines);
      if (hit) add("overlap", `${describe(a.el)} and ${describe(b.el)}: text on text at ${fmt(hit)}`);
    }
  }
  return issues;
}
