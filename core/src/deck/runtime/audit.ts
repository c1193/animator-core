// Deck self-audit (browser side) of the frame on screen: the frame audit of the video path (core/src/runtime/audit.ts,
// reused unchanged; its downward text-overflow is dropped where it is only glyph boxes below the deck's tight
// line-heights, see glyphOverhang) plus the deck's own checks on the current slide, its page frame included:
// - text-too-small: visible text whose size on screen is below 28 px (the legibility floor at 1920×1080);
// - line-too-thin: a visible border, or an SVG stroke, thinner than 2 px on screen;
// - overlap: two visible text holders whose lines lie on top of each other.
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
const SMALL_OK = '[data-audit~="small-ok"]';
const OVERLAP_OK = '[data-audit~="overlap-ok"]';
/** The kit counter's clip windows (see core/src/runtime/audit.ts): only the text inside the window is on screen. */
const CLIP_OK = '[data-audit~="clip-ok"]';
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "TITLE", "DEFS", "NOSCRIPT"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
/** SVG elements that draw a stroke, and the containers whose content is never drawn as it is. */
const SHAPES = new Set(["path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text"]);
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
 * A glyph box is the font's full height: about 1.3 em for Anuphan and 1.6 em for IBM Plex Sans Thai.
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

/**
 * The frame audit's detail for a downward text-overflow of `el` (core/src/runtime/audit.ts words it so) when all that
 * overflows is the glyph boxes of its last line, hanging below a line-height tighter than the font: half of glyph
 * height minus line-height (capped at half a line), plus the audit's 1 px. No line is cut off. The deck's line-heights
 * (1.15 to 1.4) are below its fonts' glyph boxes; the video path's (--lh-th 1.65) are not, which is why the frame
 * audit counts every scroll overflow. `toViewport`: the element's px to viewport px. Undefined otherwise.
 */
function glyphOverhang(el: Element, cs: CSSStyleDeclaration, toViewport: number): string | undefined {
  if (el.namespaceURI !== HTML_NS || cs.display === "inline" || !cs.lineHeight.endsWith("px") || el.closest(CLIP_OK)) return undefined;
  const h = el as HTMLElement;
  const over = h.scrollHeight - h.clientHeight;
  const lh = parseFloat(cs.lineHeight);
  const glyph = Math.max(0, ...glyphRects(el).map((r) => r.height / toViewport));
  const allowance = Math.min((glyph - lh) / 2, lh / 2);
  if (over <= 1 || allowance <= 0 || over > allowance + 1) return undefined;
  return `${describe(el)}: scrollHeight ${h.scrollHeight} > clientHeight ${h.clientHeight}`;
}

/**
 * The element's own lines on screen: each glyph box cut to its line box (equal parts off the top and bottom, as a
 * line-height below the glyph height takes them: adjacent lines would otherwise "overlap"), to the clip-ok window it
 * sits in and to the stage. `toViewport`: the element's px to viewport px.
 */
function lineBoxes(el: Element, cs: CSSStyleDeclaration, toViewport: number, win: Element | null, stageBox: Box): Box[] {
  const lh = el.namespaceURI === HTML_NS && cs.lineHeight.endsWith("px") ? parseFloat(cs.lineHeight) * toViewport : Infinity;
  const winBox = win ? boxOf(win.getBoundingClientRect()) : undefined;
  const out: Box[] = [];
  for (const r of glyphRects(el)) {
    const cut = Math.max(0, (r.height - lh) / 2);
    let b: Box | undefined = { left: r.left, top: r.top + cut, right: r.right, bottom: r.bottom - cut };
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

/** The thinnest drawn border side of an HTML element, in its own px; undefined without one. */
function thinnestBorder(cs: CSSStyleDeclaration): number | undefined {
  let min: number | undefined;
  for (const side of ["top", "right", "bottom", "left"]) {
    const style = cs.getPropertyValue(`border-${side}-style`);
    const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
    if (style !== "none" && style !== "hidden" && w > 0 && (min === undefined || w < min)) min = w;
  }
  return min;
}

/** The stroke width of an SVG shape that draws one, in its own user units; undefined otherwise. */
function strokeWidth(el: Element, cs: CSSStyleDeclaration): number | undefined {
  if (el.namespaceURI !== SVG_NS || !SHAPES.has(el.localName)) return undefined;
  for (let e: Element | null = el.parentElement; e && e.namespaceURI === SVG_NS; e = e.parentElement) {
    if (NOT_DRAWN.has(e.localName)) return undefined;
  }
  if (cs.stroke === "none" || Number(cs.strokeOpacity) === 0) return undefined;
  const w = parseFloat(cs.strokeWidth);
  return w > 0 ? w : undefined;
}

/**
 * Checks the frame on screen. `slide` is the current slide's id (its `.seq` must be on the stage), `hold` 1-based.
 * The frame audit's issues come first, less the downward text-overflow that is only glyph boxes (glyphOverhang).
 */
export function deckAudit(stage: HTMLElement, slide: string, hold: number): DeckIssue[] {
  const root = [...stage.querySelectorAll<HTMLElement>(":scope > .seq")].find((s) => s.dataset.seq === slide);
  if (!root) throw new Error(`deckAudit: slide "${slide}" is not on the stage`);
  const view = stage.ownerDocument.defaultView!;
  const sb = stage.getBoundingClientRect();
  const stageBox = boxOf(sb);
  const stageScale = stage.offsetWidth > 0 ? sb.width / stage.offsetWidth : 1;
  const els = [root, ...root.querySelectorAll("*")];

  // the frame audit checks text whatever its opacity (a later hold's text too): so is the overhang
  const overhang = new Set<string>();
  for (const el of els) {
    if (!holdsText(el)) continue;
    const d = glyphOverhang(el, view.getComputedStyle(el), scaleOf(el, stage, stageScale) * stageScale);
    if (d) overhang.add(d);
  }
  const issues: DeckIssue[] = audit(0, stage)
    .filter((i) => !(i.kind === "text-overflow" && overhang.has(i.detail)))
    .map((i) => ({ slide, hold, kind: i.kind, detail: i.detail }));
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
    if (text && !el.closest(OVERLAP_OK)) {
      const win = el.closest(CLIP_OK);
      const lines = lineBoxes(el, cs, scale * stageScale, win, stageBox);
      if (lines.length) texts.push({ el, lines, win });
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
