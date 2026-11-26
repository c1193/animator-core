// Pieces of a flat diagram, the form between a paper slide and an iso scene: nodes on the table joined by square
// lines (elbow() in kit/path.ts), and a low iso pad for a figure that stands in for a node.
// - node: a paper card (paper.card) whose content sits in one row in its middle. Its `box` is the card; its `link` is
//   the card and its hard shadow, the box elbow() and connector() join.
// - pad: a thin square isoTile whose top face is centred on a given point; the figure on it joins its group.
// - reveal: the order of the form. A link is drawn first and the node it points at rises once the line has arrived,
//   so a reader's eye follows the line to the node.
// Positions and sizes are stage px; a node's size is the caller's (its content is too), a pad's box is iso maths.
// Entrances are the kit's (show.ts). Browser code, deterministic.
import { iso, isoTile, type IsoMaterial } from "../iso.ts";
import { toneFill, toneText } from "../label.ts";
import type { DrawnPath } from "../path.ts";
import { RISE, riser, type Shown } from "../show.ts";
import type { Box, Pt, Timeline } from "../util.ts";
import { SHEET_SHADOW, card, type Sheet } from "./paper.ts";

/** Room between the parts of a node's row, px. */
const ROW_GAP = 12;
/** Seconds reveal() gives a link to draw when it is not told (STYLE.md §6.2 draws paths in 0.6 to 0.9 s). */
const LINK_DUR = 0.6;

export interface NodeOpts {
  /** Top left corner and size, stage px. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** paper (default): paper with ink text. system: the system blue with paper text, for what is our system (STYLE.md §2). */
  tone?: "paper" | "system";
  /** A dashed outline: a node that may or may not be there (STYLE.md §7). */
  dashed?: boolean;
}

/** A node: a card whose `inner` is a row centred both ways. */
export interface NodeCard extends Sheet {
  /** The card on the stage, without its shadow, as every other `box` in the kit: for placing, stacking, highlighting. */
  box: Box;
  /**
   * The box elbow() and connector() join: the card and its hard shadow (paper.SHEET_SHADOW wider and taller). A line's
   * `gap` is then the air the eye sees at either end: from the outline on the left and at the top, from the shadow on
   * the right and at the foot. Lines join `link`; everything else uses `box`.
   */
  link: Box;
  /** The colour text on this node takes. */
  ink: string;
}

/**
 * A node of a diagram at (x, y), w × h: a paper.card in the node's tone, with an ink outline (dashed when `dashed`) and
 * the card's hard shadow. Append the content to `inner` (a picture, a line or two of text): it is laid out in a row,
 * 12 px apart, centred across and down. The TEXT presets set their own colour, so on a system node give text `ink`
 * (`${TEXT.strong};color:${n.ink}`). Join lines to `link`; place, stack and highlight by `box`. Hidden until `show`.
 */
export function node(o: NodeOpts): NodeCard {
  const tone = o.tone ?? "paper";
  const sheet = card({ x: o.x, y: o.y, w: o.w, h: o.h, fill: toneFill(tone), cls: "kp-node" });
  if (o.dashed) sheet.el.style.borderStyle = "dashed";
  const ink = toneText(tone);
  sheet.inner.style.cssText += `;display:flex;align-items:center;justify-content:center;gap:${ROW_GAP}px;color:${ink}`;
  const box = { x: o.x, y: o.y, w: o.w, h: o.h };
  return { ...sheet, box, link: { ...box, w: o.w + SHEET_SHADOW.x, h: o.h + SHEET_SHADOW.y }, ink };
}

export interface PadOpts {
  /** Side of the square in grid units, and px per grid unit (the `u` of an IsoFrame). */
  size: number;
  u: number;
  /** Height in grid units (default 0.14, a thin slab). */
  h?: number;
  /** Default paper. */
  material?: IsoMaterial;
}

/**
 * A square iso pad whose top face has its middle at `at` (stage px): a slab for a figure to stand on, so it reads as a
 * node of the diagram. `box` is the slab's box on the stage, without its shadow. Append the figure to `el` after the
 * pad (it is then drawn over it and enters with it).
 * Hidden until its `show`, which fades the group in while it rises (riser). It is hidden by opacity on purpose: the
 * iso block inside writes visibility="visible" on itself, which a hidden ancestor (hiddenUntil) cannot override, while
 * an ancestor at opacity 0 hides it on screen and for the deck's check alike.
 */
export function pad(at: Pt, o: PadOpts): Shown & { el: SVGGElement; box: Box } {
  const h = o.h ?? 0.14;
  // where the top face's middle falls on a grid with its origin at (0, 0): the grid is moved by the difference
  const top = iso({ ox: 0, oy: 0, u: o.u }, o.size / 2, o.size / 2, h);
  const slab = isoTile({ ox: at.x - top.x, oy: at.y - top.y, u: o.u }, { x: 0, y: 0, w: o.size, d: o.size, h, material: o.material ?? "paper" });
  const { el, show } = riser("kp-pad", slab.el);
  return { el, box: slab.box, show };
}

/**
 * Puts a link and the node it points at on `tl`: the link draws from `at` for `dur` s (default 0.6), and the node's
 * entrance starts as the line arrives. Gives back the time that entrance ends, so the next reveal can start there.
 * Make the link without `at` (elbow(a.link, b.link, { … })) and only append its `el`: reveal() is what draws it.
 */
export function reveal(tl: Timeline, link: Pick<DrawnPath, "draw">, node: Shown, at: number, o: { dur?: number } = {}): number {
  const dur = o.dur ?? LINK_DUR;
  link.draw(tl, at, dur);
  node.show(tl, at + dur);
  return at + dur + RISE.dur;
}
