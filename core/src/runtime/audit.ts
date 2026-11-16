// Self-audit (browser side): DOM checks on the frame currently on screen. Call after handle.seek(t).
// Exposed as window.__animtool.audit(t) by startComposition; core/src/check/run.ts drives it.
// Rules are tuned for a world + camera scene model (see each check). No renderer knowledge here.

export type IssueKind =
  | "overflow-stage" | "text-overflow" | "thai-word-broken" | "caption-outside-safe-area" | "caption-wraps" | "font-not-loaded";
export type Issue = { t: number; kind: IssueKind; detail: string };

/** Display font family: the contract with core/fonts/fonts.css (the plan's check is `16px "Anuphan"`). */
const DISPLAY_FAMILY = "Anuphan";
/** Layout values are integers or sub-pixel floats: allow 1 px of rounding everywhere. */
const TOL = 1;
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "TITLE", "DEFS", "NOSCRIPT"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
/**
 * Opt-out on an intentional clip window (kit counter() digit cells): text inside it skips text-overflow, and
 * only the part of its text inside the window's box counts for overflow-stage.
 */
const CLIP_OK = '[data-audit~="clip-ok"]';

interface Box { left: number; top: number; right: number; bottom: number }

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (b: Box) => `[${r1(b.left)}, ${r1(b.top)}, ${r1(b.right)}, ${r1(b.bottom)}]`;

function describe(el: Element): string {
  const seq = el.closest("[data-seq]")?.getAttribute("data-seq");
  const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
  const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return `${seq ? `${seq} ` : ""}${el.tagName.toLowerCase()}${cls} ${JSON.stringify(short)}`;
}

/**
 * Holds text itself: a non-blank text node child or a word span child. Word spans (span.tw) are not
 * text elements of their own: their parent covers them (and thai-word-broken checks them).
 */
function holdsText(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el.classList.contains("tw")) return false;
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") return true;
    if (n.nodeType === 1 && (n as Element).classList.contains("tw")) return true;
  }
  return false;
}

/** One inset() length as a fraction of `size` (px of the reference box); NaN when it cannot be resolved. */
function insetFraction(v: string, size: number): number {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return NaN;
  if (v.endsWith("%")) return n / 100;
  if (n === 0) return 0;
  return v.endsWith("px") && size > 0 ? n / size : NaN;
}

/** A computed `clip-path: inset(...)` whose opposite insets meet (top + bottom or left + right >= 100 %) hides everything. */
function clipHides(cs: CSSStyleDeclaration, el: Element): boolean {
  const m = /^inset\((.*)\)$/.exec((cs.getPropertyValue("clip-path") ?? "").trim());
  if (!m) return false;
  const parts = m[1]!.split(/\s+round\s+/)[0]!.trim().split(/\s+/);
  if (parts.length > 4) return false;
  const [t, r = t, b = t, l = r] = parts as [string, string?, string?, string?];
  const h = el as HTMLElement;
  const rect = el.getBoundingClientRect();
  const w = el.namespaceURI === HTML_NS ? h.offsetWidth : rect.width;
  const ht = el.namespaceURI === HTML_NS ? h.offsetHeight : rect.height;
  const eps = 1e-6;
  return insetFraction(t, ht) + insetFraction(b!, ht) >= 1 - eps || insetFraction(l!, w) + insetFraction(r!, w) >= 1 - eps;
}

/**
 * Visible on screen: not hidden, not display:none, and no ancestor (up to and including the stage) at opacity 0
 * or fully clipped away by an inset() clip-path (a wipe entrance that has not started).
 */
function isVisible(el: Element, stage: Element): boolean {
  const view = el.ownerDocument.defaultView!;
  if (view.getComputedStyle(el).visibility !== "visible") return false;
  for (let e: Element | null = el; e; e = e === stage ? null : e.parentElement) {
    const cs = view.getComputedStyle(e);
    if (cs.display === "none" || Number(cs.opacity) === 0 || clipHides(cs, e)) return false;
  }
  return true;
}

/** Union of the element's own text extents (ranges over its direct text nodes), in viewport pixels. */
function textBox(el: Element): Box | undefined {
  const doc = el.ownerDocument;
  let box: Box | undefined;
  const add = (r: DOMRect) => {
    if (r.width <= 0 && r.height <= 0) return;
    box = box
      ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") {
      const range = doc.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) add(r);
    } else if (n.nodeType === 1 && (n as Element).classList.contains("tw")) {
      for (const r of (n as Element).getClientRects()) add(r);
    }
  }
  return box;
}

const inside = (a: Box, b: Box) =>
  a.left >= b.left - TOL && a.top >= b.top - TOL && a.right <= b.right + TOL && a.bottom <= b.bottom + TOL;
const intersects = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const clipTo = (a: Box, b: Box): Box | undefined =>
  intersects(a, b)
    ? { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) }
    : undefined;

function px(style: CSSStyleDeclaration, name: string): number {
  const v = parseFloat(style.getPropertyValue(name).trim());
  return Number.isFinite(v) ? v : 0;
}

function fontIssues(doc: Document): string[] {
  const fonts = doc.fonts as FontFaceSet | undefined;
  if (!fonts) return ["document.fonts unavailable"];
  const out: string[] = [];
  const spec = `16px "${DISPLAY_FAMILY}"`;
  if (!fonts.check(spec)) out.push(`document.fonts.check('${spec}') is false`);
  if (typeof fonts.forEach === "function") {
    // check() is vacuously true when no face matches (e.g. fonts.css failed to load): require a loaded face.
    let display = false;
    fonts.forEach((f) => {
      const family = f.family.replace(/^["']|["']$/g, "");
      if (family === DISPLAY_FAMILY && f.status === "loaded") display = true;
      // A face still loading (or failed) at capture time renders as invisible or fallback text.
      if (f.status === "loading" || f.status === "error") out.push(`font face "${family}" ${f.weight} is ${f.status}`);
    });
    if (!display) out.push(`no loaded @font-face for "${DISPLAY_FAMILY}"`);
  }
  return out;
}

/**
 * Checks the current frame. `stage` is the full-frame element (default `#stage`).
 * - text-overflow / thai-word-broken: layout checks on text elements of ACTIVE sequences (and the caption),
 *   independent of opacity, so an element fading in at a cue is still checked.
 *   Scroll metrics are read on HTML elements only, and not inside a data-audit="clip-ok" window.
 * - overflow-stage: visible text clipped by the stage edge. Text entirely outside the stage is camera
 *   territory (the world is larger than the frame), not a defect. Text fully clipped away by an inset()
 *   clip-path is not visible; inside a clip-ok window only the part within the window counts.
 * - caption-outside-safe-area: the caption box and text inside the --safe-top/-right/-bottom/-left insets and, for a box
 *   reaching below --safe-rail-top, left of --safe-rail-right (skipped when empty).
 * - caption-wraps: a visible caption taller than one line, only on a plate that asked for one line
 *   (meta.captions.fit: shrink, marked data-fit="shrink" by the caption layer): minFontPx was not small enough for it.
 * - font-not-loaded: see fontIssues.
 */
export function audit(t: number, stage?: HTMLElement): Issue[] {
  const doc = stage?.ownerDocument ?? document;
  const root = stage ?? doc.getElementById("stage") ?? doc.body;
  const view = doc.defaultView!;
  const issues: Issue[] = [];
  const add = (kind: IssueKind, detail: string) => issues.push({ t, kind, detail });

  const sb = root.getBoundingClientRect();
  const stageBox: Box = { left: sb.left, top: sb.top, right: sb.right, bottom: sb.bottom };

  const active = [...root.querySelectorAll(".seq")].filter((s) => view.getComputedStyle(s).visibility === "visible");
  const caption = root.querySelector(".caption");
  const scopes: Element[] = caption ? [...active, caption] : active;
  const texts = new Set<Element>();
  for (const s of scopes) for (const el of [s, ...s.querySelectorAll("*")]) if (holdsText(el)) texts.add(el);

  for (const el of texts) {
    if (el.getClientRects().length === 0) continue; // display:none
    const cs = view.getComputedStyle(el);
    const clipWin = el.closest(CLIP_OK);
    // Scroll metrics mean something only on HTML boxes (SVG <text> has no scroll box), and clip windows clip by design.
    if (cs.display !== "inline" && el.namespaceURI === HTML_NS && !clipWin) {
      const h = el as HTMLElement;
      if (h.scrollWidth > h.clientWidth + TOL) add("text-overflow", `${describe(el)}: scrollWidth ${h.scrollWidth} > clientWidth ${h.clientWidth}`);
      if (h.scrollHeight > h.clientHeight + TOL) add("text-overflow", `${describe(el)}: scrollHeight ${h.scrollHeight} > clientHeight ${h.clientHeight}`);
    }
    if (isVisible(el, root)) {
      let box = textBox(el);
      if (box && clipWin) {
        const w = clipWin.getBoundingClientRect();
        box = clipTo(box, { left: w.left, top: w.top, right: w.right, bottom: w.bottom });
      }
      if (box && intersects(box, stageBox) && !inside(box, stageBox)) {
        add("overflow-stage", `${describe(el)}: text ${fmt(box)} clipped by stage ${fmt(stageBox)}`);
      }
    }
  }

  for (const scope of scopes) {
    for (const span of scope.querySelectorAll("span.tw:not(.tw-break)")) {
      const lines = span.getClientRects().length;
      if (lines > 1) add("thai-word-broken", `${describe(span.parentElement ?? span)}: word ${JSON.stringify(span.textContent)} spans ${lines} lines`);
    }
  }

  if (caption && (caption.textContent ?? "").trim() !== "") {
    const rs = view.getComputedStyle(doc.documentElement);
    const [top, right, bottom, left, railRight, railTop] =
      ["--safe-top", "--safe-right", "--safe-bottom", "--safe-left", "--safe-rail-right", "--safe-rail-top"].map((n) => px(rs, n)) as
        [number, number, number, number, number, number];
    const safe: Box = { left: stageBox.left + left, top: stageBox.top + top, right: stageBox.right - right, bottom: stageBox.bottom - bottom };
    const rail = { top: stageBox.top + railTop, right: stageBox.right - railRight };
    const cr = caption.getBoundingClientRect();
    const tb = textBox(caption);
    const box: Box = tb
      ? { left: Math.min(cr.left, tb.left), top: Math.min(cr.top, tb.top), right: Math.max(cr.right, tb.right), bottom: Math.max(cr.bottom, tb.bottom) }
      : { left: cr.left, top: cr.top, right: cr.right, bottom: cr.bottom };
    const inRail = box.bottom > rail.top + TOL && box.right > rail.right + TOL;
    if (!inside(box, safe) || inRail) {
      add("caption-outside-safe-area", `caption ${fmt(box)} outside safe area ${fmt(safe)}` +
        (railRight !== right ? ` or right rail (x <= ${r1(rail.right)} from y ${r1(rail.top)})` : ""));
    }
  }

  if (caption instanceof view.HTMLElement && caption.dataset.fit === "shrink" && (caption.textContent ?? "").trim() !== "" && isVisible(caption, root)) {
    // Layout metrics (clientHeight, untransformed): text height over the line box. --lh-th is unitless, which
    // getComputedStyle resolves to px; a bare number is a multiple of the font size.
    const cs = view.getComputedStyle(caption);
    const font = parseFloat(cs.fontSize);
    const line = cs.lineHeight.endsWith("px") ? parseFloat(cs.lineHeight) : parseFloat(cs.lineHeight) * font;
    const lines = Math.round((caption.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / line);
    if (lines > 1) {
      add("caption-wraps", `${describe(caption)}: ${lines} lines at ${r1(font)}px with fit: shrink (minFontPx is not small enough ` +
        "for this cue): shorten it, lower maxGraphemes or minFontPx");
    }
  }

  for (const d of fontIssues(doc)) add("font-not-loaded", d);
  return issues;
}
