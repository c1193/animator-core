// Paper pieces for scenes: sheets of paper outlined in ink, each casting a flat offset shadow onto the table. A card
// (any content), a note (lines of text that never wrap, with or without a coloured bar at its left), a pill, a
// banner, a bill whose foot is torn like a receipt, the rows and rules that go on a bill, and a roster (a picture
// beside each entry).
// Positions and sizes are stage px. Every height is known before anything is mounted: text sits on lineBox() lines,
// so noteH, rosterH, billH and the `h` each piece gives back are plain arithmetic, never a DOM measure.
// Entrances: card, note, roster, bill and pill start hidden and rise in through `show(tl, at)`, the kit's entrance
// (show.ts); a banner is wiped in by its `show`; a rule is drawn by its `draw(tl, at)`; a row has no entrance of its
// own (bring rows in with hideRows and rowsIn). A bar or a fill takes a token name ("--auto") or any CSS colour.
// The line boxes are the deck face's (Kanit, lineBox(px)); on the video path's body face a 28 px line needs 47 px, not
// 42, and the pieces take no other line box. So a video sequence that uses them first sets --font-body and
// --font-display to the deck's face on its root. Browser code, deterministic.
import { toneFill, toneText, type TextCtx, type Tone } from "../label.ts";
import { RISE, SHADOW, fader, hard, rises, type Shown } from "../show.ts";
import { lineBox, textLine } from "../type.ts";
import { EASE, channel, cssColor, gsap, htmlEl, n3, svgEl, type Timeline } from "../util.ts";

/** Width of a piece's ink outline in px: the kit's `--line`. The height maths below count it. */
const EDGE = 3;
/** Room between the outline and the first and last line of a plate. */
const PAD = 7;
/** Room between the outline (or the bar) and the text, at the left and the right. */
const INSET = 14;
/** Width of the coloured bar down a plate's left side. */
const BAR = 14;
/**
 * How far the hard shadow under a sheet (card, note, roster, bill) reaches past its outline: px to the right and down.
 * A line drawn to a sheet keeps its gap from this edge (diagram.node's `link` box).
 */
export const SHEET_SHADOW = { x: 6, y: 7 } as const;
/** The hard shadow under a pill falls straight down, this many px. */
const PILL_DROP = 6;
/** Corner radius of a note and a roster, smaller plates than a card (STYLE.md §3: the radius follows the hierarchy). */
const PLATE_RADIUS = 14;
/** Size of the text on paper, px (the deck's floor). */
const BODY_PX = 28;
/** A pill's text sits this far inside its outline, above and below. */
const PILL_PAD = 3;
/** A banner's band and chip: this much room above and below the text. */
const BANNER_PAD = 3;
/** Diameter of a numbered disc in a note. */
const DISC = 34;
/** Gap between two entries of a roster. */
const ENTRY_GAP = 4;
/**
 * A bill: the torn foot's depth, the narrowest a tooth may be (a bill too narrow for three such teeth still gets
 * three), and the margin either side of the rows.
 */
const TEAR = 10;
const TOOTH = 22;
const BILL_INSET = 20;

/** `font` shorthand and colour for one line at `px`, on the line box of that size. */
const font = (px: number, weight: number, face: "body" | "display", color: string) =>
  `font:${weight} ${px}px/${lineBox(px)}px var(--font-${face});color:${color}`;
/** Secondary ink: the deck's where it is set, the kit's elsewhere (as TEXT.soft). */
const SOFT_INK = "var(--deck-ink-soft, var(--ink-soft))";
/** The ink outline as longhands (`style` solid or dashed). */
const outline = (style = "solid") => `border-width:var(--line);border-style:${style};border-color:var(--ink)`;

/** A sheet of paper on the stage: `el` is placed at its box, `inner` takes its content, `w` × `h` is that box. */
export interface Sheet extends Shown { el: HTMLDivElement; inner: HTMLDivElement; w: number; h: number }

export interface CardOpts {
  /** Top left corner and size, stage px. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The bar down the left side: a token name or a CSS colour. None by default. */
  bar?: string;
  /** Paper colour (default `--paper`). */
  fill?: string;
  /** Corner radius in px (default `--radius-card`). */
  radius?: number;
  /** Extra classes on `el`, after `kp-card`. */
  cls?: string;
}

/**
 * A plain sheet with its top left corner at (x, y), sized w by h: ink outline, hard shadow, an optional bar on its
 * left. `inner` is the area inside the outline less the padding (and the bar), for the caller's content. Hidden until
 * `show`.
 */
export function card(o: CardOpts): Sheet {
  const radius = o.radius === undefined ? "var(--radius-card)" : `${n3(o.radius)}px`;
  const left = (o.bar ? BAR : 0) + INSET;
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;width:${n3(o.w)}px;height:${n3(o.h)}px;box-sizing:border-box;`
    + `padding:${PAD}px ${INSET}px ${PAD}px ${left}px;${outline()};border-radius:${radius};`
    + `background:${cssColor(o.fill ?? "--paper")};box-shadow:${hard(SHEET_SHADOW.x, SHEET_SHADOW.y)}`, `kp-card${o.cls ? ` ${o.cls}` : ""}`);
  if (o.bar) {
    // inside the outline, its outer corners rounded to follow the sheet's: nothing on the sheet needs clipping
    const r = `calc(${radius} - var(--line))`;
    el.append(htmlEl("div", `position:absolute;left:0;top:0;bottom:0;width:${BAR}px;background:${cssColor(o.bar)};border-radius:${r} 0 0 ${r}`, "kp-bar"));
  }
  const inner = htmlEl("div", "position:relative;height:100%", "kp-inner");
  el.append(inner);
  const { show } = rises(el);
  return { el, inner, w: o.w, h: o.h, show };
}

export interface NoteOpts {
  x: number;
  y: number;
  w: number;
  /** One string per line; a line never wraps. */
  lines: string[];
  bar?: string;
  /** A first line in bold soft ink, above the lines (and above every column). */
  head?: string;
  /** Number the lines: line i starts with i in paper digits on an ink disc. The digits are text, so a scene lists "1",
   *  "2", … in its texts. */
  nums?: boolean;
  /** Lines in this many columns, filled row by row (default 1). */
  cols?: number;
  /** Text size in px (default 28); the line box is lineBox(px). */
  px?: number;
  fill?: string;
}

/**
 * Height in px of a note of `lines` lines (with a head line when `head`, in `cols` columns, text at `px`): one line
 * box per row plus the padding and the outline. note() makes its sheet exactly this tall.
 */
export function noteH(lines: number, o: { head?: boolean; px?: number; cols?: number } = {}): number {
  const rows = Math.ceil(lines / (o.cols ?? 1)) + (o.head ? 1 : 0);
  return rows * lineBox(o.px ?? BODY_PX) + 2 * (PAD + EDGE);
}

/**
 * A note with its top left corner at (x, y), `w` px across: its lines on paper, one line box each. `rows` are the line
 * elements (the head is not one of them).
 */
export function note(ctx: TextCtx, o: NoteOpts): Sheet & { rows: HTMLDivElement[] } {
  const px = o.px ?? BODY_PX;
  const cols = o.cols ?? 1;
  if (!(cols >= 1 && Number.isInteger(cols))) throw new Error(`note: cols must be a whole number from 1, got ${cols}`);
  const h = noteH(o.lines.length, { head: o.head !== undefined, px, cols });
  const sheet = card({ x: o.x, y: o.y, w: o.w, h, bar: o.bar, fill: o.fill, radius: PLATE_RADIUS, cls: "kp-note" });
  if (o.head !== undefined) {
    const head = textLine(ctx, o.head, font(px, 700, "display", SOFT_INK));
    head.className = "kp-note-head";
    sheet.inner.append(head);
  }
  // several columns: a grid under the head (so a long head never widens a column), filled across and then down; its
  // columns fit their content but give way when the note is too narrow, and a line that cannot fit then spills out of
  // its own box, where the deck's check sees it
  const body = cols > 1
    ? htmlEl("div", `display:grid;grid-template-columns:repeat(${cols}, minmax(0, max-content));column-gap:36px`, "kp-note-cols")
    : sheet.inner;
  if (body !== sheet.inner) sheet.inner.append(body);
  const rows = o.lines.map((text, i) => {
    if (!o.nums) {
      const line = textLine(ctx, text, font(px, 600, "body", "var(--ink)"));
      line.className = "kp-note-line";
      body.append(line);
      return line;
    }
    const line = htmlEl("div", `display:flex;align-items:center;gap:10px;height:${lineBox(px)}px`, "kp-note-line");
    const disc = htmlEl("div", `flex:none;display:flex;align-items:center;justify-content:center;width:${DISC}px;height:${DISC}px;`
      + "border-radius:50%;background:var(--ink)", "kp-num");
    // the digit keeps its full line box, taller than the disc and centred on it
    disc.append(textLine(ctx, String(i + 1), font(px, 700, "display", "var(--paper)")));
    const words = textLine(ctx, text, `min-width:0;${font(px, 600, "body", "var(--ink)")}`);
    line.append(disc, words);
    body.append(line);
    return line;
  });
  return { ...sheet, rows };
}

/** A pill's tail: the side of the square that is turned into a point, and how far it sits outside the body. */
const TAIL = { side: 22, out: 13 } as const;
/**
 * px from the body's outline to the tip of its tail, rounded up (14.56): the turned square's half diagonal, from a
 * centre 1 px inside the outline.
 */
const TAIL_REACH = Math.ceil(TAIL.out - EDGE - TAIL.side / 2 + TAIL.side / Math.SQRT2);

/** Where a pill sits across: by its left edge `x`, or centred on `cx`. Exactly one of them. */
export type PillAt = { x: number; cx?: never } | { cx: number; x?: never };

export type PillOpts = PillAt & {
  /** Top of the pill's body. */
  y: number;
  /** paper (default): ink text on paper; system and ink: paper text on that fill. */
  tone?: "paper" | "system" | "ink";
  /** Dashed outline: something that may happen rather than something that will (STYLE.md §7). */
  dashed?: boolean;
  /** A point under (down) or over (up) the middle of the body, `reach` px past its outline. */
  tail?: "down" | "up";
};

/**
 * A pill with rounded ends around a single 28 px line. `h` is its body's height; `reach` is how far the tail's tip
 * lies past the body's outline (0 without a tail), for spacing what the tail points at.
 */
export function pill(ctx: TextCtx, text: string, o: PillOpts): Shown & { el: HTMLDivElement; h: number; reach: number } {
  // the type rules out both and neither; this catches a caller the type check never sees (plain JS)
  if ((o.x === undefined) === (o.cx === undefined)) throw new Error("pill: give exactly one of x and cx");
  const tone = o.tone ?? "paper";
  const lb = lineBox(BODY_PX);
  const h = lb + 2 * (PILL_PAD + EDGE);
  // centred on cx by a zero-wide flex box, so the entrance's transform stays the only one on `el`
  const el = htmlEl("div", o.cx !== undefined
    ? `position:absolute;left:${n3(o.cx)}px;top:${n3(o.y)}px;width:0;display:flex;justify-content:center`
    : `position:absolute;left:${n3(o.x!)}px;top:${n3(o.y)}px;display:flex`, "kp-pill");
  const body = htmlEl("div", `position:relative;flex:none;display:flex;align-items:center;box-sizing:border-box;height:${h}px;padding:0 22px;`
    + `${outline(o.dashed ? "dashed" : "solid")};border-radius:var(--radius-chip);background:${toneFill(tone)};`
    + `box-shadow:${hard(0, PILL_DROP)};white-space:nowrap`, "kp-pill-body");
  body.append(textLine(ctx, text, font(BODY_PX, 600, "display", toneText(tone))));
  if (o.tail) {
    const s = TAIL.side;
    // placed from the body's padding edge, inside the outline: its far side lies TAIL.out - EDGE past the outline
    const at = o.tail === "down"
      ? `bottom:-${TAIL.out}px;border-width:0 var(--line) var(--line) 0`
      : `top:-${TAIL.out}px;border-width:var(--line) 0 0 var(--line)`;
    body.append(htmlEl("div", `position:absolute;left:calc(50% - ${s / 2}px);width:${s}px;height:${s}px;box-sizing:border-box;`
      + `background:${toneFill(tone)};border-style:solid;border-color:var(--ink);transform:rotate(45deg);${at}`, "kp-pill-tail"));
  }
  el.append(body);
  const { show } = rises(el);
  return { el, h, reach: o.tail ? TAIL_REACH : 0, show };
}

export interface BannerOpts {
  /** Top left corner. */
  x: number;
  y: number;
  name: string;
  /** A short second word on a chip beside the band (a date, a span of weeks). */
  chip?: string;
  /** The band's fill and text colour, as label() pairs them (default ink: paper text). */
  tone?: Tone;
}

/**
 * A band with notched ends naming what is under it, with an optional chip beside it. `h` is its height. It is
 * revealed from the left over RISE.dur (a wipe, as label()'s banner), not risen.
 */
export function banner(ctx: TextCtx, o: BannerOpts): Shown & { el: HTMLDivElement; h: number } {
  const tone = o.tone ?? "ink";
  const lb = lineBox(BODY_PX);
  const h = lb + 2 * BANNER_PAD;
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;display:flex;align-items:center;gap:8px;height:${h}px`, "kp-banner");
  const band = htmlEl("div", `display:flex;align-items:center;height:${h}px;padding:0 1.05em;background:${toneFill(tone)};`
    + `font-size:${BODY_PX}px;white-space:nowrap;clip-path:polygon(0 0,100% 0,calc(100% - 0.55em) 50%,100% 100%,0 100%,0.55em 50%)`, "kp-banner-band");
  band.append(textLine(ctx, o.name, font(BODY_PX, 700, "display", toneText(tone))));
  el.append(band);
  if (o.chip !== undefined) {
    // an ink chip, or a paper one beside an ink band, so the two never merge
    const dark = tone !== "ink";
    const chip = htmlEl("div", `display:flex;align-items:center;box-sizing:border-box;height:${h}px;padding:0 12px;${outline()};`
      + `border-radius:var(--radius-chip);background:${dark ? "var(--ink)" : "var(--paper)"}`, "kp-banner-chip");
    chip.append(textLine(ctx, o.chip, font(BODY_PX, 700, "display", dark ? "var(--paper)" : "var(--ink)")));
    el.append(chip);
  }
  const seen = fader(el, 0);
  // the share of the banner still covered, from the right; the margins leave room for the band's notch and the chip
  const wipe = channel(0, (p) => { el.style.clipPath = `inset(-30% ${n3((1 - p) * 110)}% -40% -10%)`; });
  return {
    el, h,
    show(tl, at) {
      tl.to(seen, { v: 1, duration: RISE.dur / 3, ease: EASE.enter }, at);
      tl.to(wipe, { v: 1, duration: RISE.dur, ease: EASE.enter }, at);
    },
  };
}

export interface BillOpts {
  x: number;
  y: number;
  w: number;
  /** px the rows take: the sum of their row heights and their rules' `h`. The bill's height follows (billH). */
  content: number;
  /** px at the top that lie behind the piece the bill hangs from (default 0). */
  tuck?: number;
  /** Room above the first row, under the tuck (default 12). */
  top?: number;
  /** Room below the last row, above the torn foot (default 12). */
  under?: number;
  /** An uncertain charge: the sides are dashed (STYLE.md §7). */
  dashed?: boolean;
}

/**
 * Height of a bill whose rows take `content` px (the sum of their row heights and rule heights): the tuck, the room
 * above the rows, the rows, `under` px below them (default 12) and the torn foot. bill() is exactly this tall; call it
 * to lay pieces out before the bill exists.
 */
export function billH(content: number, o: { tuck?: number; top?: number; under?: number } = {}): number {
  return (o.tuck ?? 0) + (o.top ?? 12) + content + (o.under ?? 12) + TEAR;
}

/** The outline of a bill w × h, drawn half an outline inside its box: the sides and top, then the torn foot. */
function billEdges(w: number, h: number): { sheet: string; sides: string[]; foot: string; teeth: number } {
  const e = EDGE / 2;
  // the teeth share the width between the two outlines' centres
  const teeth = Math.max(3, Math.floor((w - 2 * e) / TOOTH));
  const tw = (w - 2 * e) / teeth;
  const yb = h - e - TEAR;
  // from the right corner to the left: down to the paper's last edge, back up, once per tooth
  let zig = "";
  for (let i = 0; i < teeth; i++) zig += `L${n3(w - e - (i + 0.5) * tw)} ${n3(h - e)}L${n3(w - e - (i + 1) * tw)} ${n3(yb)}`;
  return {
    sheet: `M${n3(e)} ${n3(e)}H${n3(w - e)}V${n3(yb)}${zig}Z`,
    // each side from the foot up and along the top to the middle, so a dash starts where the paper is torn
    sides: [`M${n3(e)} ${n3(yb)}V${n3(e)}H${n3(w / 2)}`, `M${n3(w - e)} ${n3(yb)}V${n3(e)}H${n3(w / 2)}`],
    foot: `M${n3(w - e)} ${n3(yb)}${zig}`,
    teeth,
  };
}

/**
 * A bill with its top left corner at (x, y), `w` px across: a sheet with teeth torn along its foot, as tall as its
 * rows need (`h` on the result, = billH(content, …)). `inner` is a column for rows (row(), rule()), starting `top` px
 * under the tuck. A dashed bill keeps its torn foot solid: dashes across the teeth would break up.
 */
export function bill(o: BillOpts): Sheet {
  const tuck = o.tuck ?? 0;
  const top = o.top ?? 12;
  const h = billH(o.content, { tuck, top, under: o.under });
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;width:${n3(o.w)}px;height:${n3(h)}px`, "kp-bill");
  const svg = svgEl("svg", { width: n3(o.w), height: n3(h), viewBox: `0 0 ${n3(o.w)} ${n3(h)}` });
  svg.style.cssText = "position:absolute;left:0;top:0;overflow:visible";
  const edges = billEdges(o.w, h);
  const shadow = svgEl("path", { d: edges.sheet, transform: `translate(${SHEET_SHADOW.x} ${SHEET_SHADOW.y})`, class: "kp-bill-shadow" });
  shadow.style.cssText = `fill:${SHADOW};stroke:none`;
  const paper = svgEl("path", { d: edges.sheet, class: "kp-bill-paper" });
  svg.append(shadow, paper);
  const ink = "fill:none;stroke:var(--ink);stroke-width:var(--line);stroke-linejoin:round";
  if (o.dashed) {
    paper.style.cssText = "fill:var(--paper);stroke:none";
    for (const d of edges.sides) {
      const side = svgEl("path", { d, class: "kp-bill-side" });
      side.style.cssText = `${ink};stroke-dasharray:12 9`;
      svg.append(side);
    }
    const foot = svgEl("path", { d: edges.foot, class: "kp-bill-foot" });
    foot.style.cssText = `${ink};stroke-linecap:round`;
    svg.append(foot);
  } else {
    paper.style.cssText = `fill:var(--paper);stroke:var(--ink);stroke-width:var(--line);stroke-linejoin:round`;
  }
  const inner = htmlEl("div", `position:absolute;left:${BILL_INSET}px;right:${BILL_INSET}px;top:${n3(tuck + top)}px;`
    + "display:flex;flex-direction:column", "kp-bill-rows");
  el.append(svg, inner);
  const { show } = rises(el);
  return { el, inner, w: o.w, h, show };
}

/**
 * A bill row `h` px tall that lays `parts` left to right, 8 px apart, along a shared baseline. To push an amount over to
 * the bill's right side, set `margin-left:auto` on it. Parts may shrink: a row too long for its bill squeezes its parts,
 * and the deck's check reports the text that no longer fits.
 */
export function row(h: number, ...parts: HTMLElement[]): HTMLDivElement {
  const r = htmlEl("div", `display:flex;align-items:baseline;gap:8px;height:${n3(h)}px;white-space:nowrap`, "kp-row");
  for (const p of parts) p.style.minWidth = "0";
  r.append(...parts);
  return r;
}

export interface Rule {
  el: HTMLDivElement;
  /** The height it takes in a column, margins included. */
  h: number;
  /** Draws it from the left, starting at `at`, over RISE.dur. Until then it is not drawn. */
  draw(tl: Timeline, at: number): void;
}

/**
 * A horizontal line inside a bill: a thin 2 px one in half-strength ink between groups of rows, or with `strong` a
 * full-ink line as thick as the outline, drawn over a total. `above` and `below` are its margins (default 8 each).
 */
export function rule(o: { strong?: boolean; above?: number; below?: number } = {}): Rule {
  const t = o.strong ? EDGE : 2;
  const above = o.above ?? 8;
  const below = o.below ?? 8;
  const el = htmlEl("div", `flex:none;height:${t}px;margin:${n3(above)}px 0 ${n3(below)}px;border-radius:${t}px;`
    + `background:${o.strong ? "var(--ink)" : "color-mix(in srgb, var(--ink) 48%, transparent)"}`, "kp-rule");
  gsap.set(el, { scaleX: 0, transformOrigin: "0% 50%" });
  return {
    el, h: t + above + below,
    draw(tl, at) { tl.to(el, { scaleX: 1, duration: RISE.dur, ease: EASE.draw }, at); },
  };
}

/**
 * One entry of a roster: a built picture (an `<svg>` or an `<img>`, sized by its maker) and its one or more lines.
 * The picture should be at most lines × lineBox(28) px tall (42 for a one-line entry) and `picW` wide, or it reaches
 * past its entry.
 */
export interface RosterRow { pic: Element; lines: string[] }

/** Height in px of a roster whose entries take these numbers of lines. roster() makes its sheet exactly this tall. */
export function rosterH(lines: number[]): number {
  const total = lines.reduce((s, n) => s + n, 0);
  return total * lineBox(BODY_PX) + Math.max(0, lines.length - 1) * ENTRY_GAP + 2 * (PAD + EDGE);
}

export interface RosterOpts {
  x: number;
  y: number;
  w: number;
  rows: RosterRow[];
  bar: string;
  /** Width of the picture column in px (default 42, a one-line entry's height); each picture is centred in it, so
   *  the text lines up. */
  picW?: number;
}

/**
 * A plate that lists entries, each a picture beside its lines (28 px, one line box each), with the bar on its left.
 * `rows` are the entries' elements, for a scene that brings them in one by one.
 */
export function roster(ctx: TextCtx, o: RosterOpts): Sheet & { rows: HTMLDivElement[] } {
  const h = rosterH(o.rows.map((r) => r.lines.length));
  const sheet = card({ x: o.x, y: o.y, w: o.w, h, bar: o.bar, radius: PLATE_RADIUS, cls: "kp-roster" });
  sheet.inner.style.cssText += `;display:flex;flex-direction:column;gap:${ENTRY_GAP}px`;
  const rows = o.rows.map((r) => {
    const entry = htmlEl("div", `display:flex;align-items:center;gap:10px;height:${r.lines.length * lineBox(BODY_PX)}px`, "kp-roster-row");
    const pic = htmlEl("div", `flex:none;width:${o.picW ?? lineBox(BODY_PX)}px;display:flex;justify-content:center`, "kp-roster-pic");
    pic.append(r.pic);
    // the text column may shrink, so a line too long for the plate overflows its own box and the check reports it
    const text = htmlEl("div", "flex:1;min-width:0", "kp-roster-text");
    for (const t of r.lines) text.append(textLine(ctx, t, font(BODY_PX, 600, "body", "var(--ink)")));
    entry.append(pic, text);
    sheet.inner.append(entry);
    return entry;
  });
  return { ...sheet, rows };
}
