// Live deck motion and page geometry: one place for the numbers every layout, scene and the page frame share.
// Browser code (also importable from Node: plain data).
import type { Box } from "../../kit/util.ts";

/**
 * Seconds and px. enter/rise/stagger = the classic entrance (fade + rise); swapOut = the slide change: the old slide
 * fades out over swapOut, then the new one is shown at once (no fade: its own build is its entrance) and starts its
 * build. Two slides' text is never on screen at once.
 */
export const MOTION = { enter: 0.45, rise: 24, stagger: 0.08, swapOut: 0.25 } as const;

/**
 * Page frame geometry at 1920×1080, inside the 16:9 safe area (96 px left/right, 54 px top/bottom).
 * Builder tunes the numbers once; layouts and scenes only read them.
 * tag: the chip row above the title; title: up to two lines (at --lh-deck-display); footer: footer text, page number
 * and logo;
 * content: what a slide with chrome may fill (ctx.content);
 * footnote: a slide's footnote, one line at --fs-deck-small above the footer (whose text centres on the footer slot,
 * so its glyphs start about 3 px above it); contentNoted: ctx.content on a slide with a footnote, ending as far above
 * the footnote as content ends above the footer;
 * logo: the brand mark on the slides without chrome that show it (title, end): h tall, smaller if it would pass w.
 */
export const FRAME: { title: Box; tag: Box; footer: Box; content: Box; footnote: Box; contentNoted: Box; logo: Box } = {
  tag: { x: 96, y: 56, w: 1200, h: 48 },
  title: { x: 96, y: 108, w: 1728, h: 162 },
  content: { x: 96, y: 288, w: 1728, h: 672 },
  footnote: { x: 96, y: 916, w: 1728, h: 48 },
  contentNoted: { x: 96, y: 288, w: 1728, h: 604 },
  footer: { x: 96, y: 984, w: 1728, h: 40 },
  logo: { x: 96, y: 72, w: 480, h: 72 },
};

/**
 * Long lists, so that the counts the loader accepts (bullets 1–8, agenda 2–12) fit FRAME.content at the core tokens.
 * Measured in Chrome with single-line items (at --lh-deck-body, 2026-11-22): full-size bullets fit 6 rows (64 px
 * spare), full-size agenda rows fit 7 (20 px spare).
 * bulletsCompact: a bullets slide with more rows than this (items + sub lines) takes the compact step (styles.css),
 * which fits 8 items with 2 sub lines (14 px spare) or 7 items with 3 (38 px; 7 with 4 run 8 px past);
 * agendaSplit: an agenda with this many items or more is set in two columns, the left one filled first (12 items
 * with a tag each fit, 175 px spare). More text than that (sub-line-heavy bullets, wrapped
 * agenda labels) runs past ctx.content: the check (runtime/audit.ts) reports it once it reaches the footer's text
 * (overlap) or the stage edge (overflow-stage), not while it only passes ctx.content.
 */
export const LISTS = { bulletsCompact: 6, agendaSplit: 8 } as const;

/**
 * The px the classic layouts compute in code (positions the arrows and the spotlight need, the figure fit, the
 * counter's size); everything else inside a layout is styles.css. Provisional: tuned on the stills (Task 20).
 * columns: space between columns (an arrow, when asked, is drawn in it) and the icon size;
 * arrow: an arrow in such a gap (columns, timeline blocks): its box height, its inset from each end, its stroke;
 * stats: the number's font size (the kit counter takes px; styles.css reads it back as --l-stat-size);
 * timeline: bar thickness, space between equal blocks, the most tick labels on a scale;
 * figure: room kept under the plate for the caption, the spotlight's pad around a spot, the widest a spot label
 * may be and its distance from the spot;
 * table: the font step-down when a table would pass ctx.content (px per step, and the floor: the legibility rule).
 */
export const GEOMETRY = {
  columns: { gap: 96, icon: 72 },
  arrow: { h: 48, inset: 16, stroke: 3 },
  stats: { size: 144 },
  timeline: { bar: 16, gap: 96, ticks: 8 },
  figure: { caption: 88, pad: 8, label: 480, gap: 24 },
  table: { step: 2, floor: 28 },
} as const;
