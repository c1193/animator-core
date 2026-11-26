// Live deck motion and page geometry: one place for the numbers every layout, scene and the page frame share.
// Browser code, also importable from Node: plain data, plus the kit's entrance numbers (which load the kit's gsap).
import { RISE } from "../../kit/show.ts";
import { BEAT, type Box } from "../../kit/util.ts";

/**
 * Seconds and px. enter/rise/stagger = the classic entrance (fade + rise), the kit's own (RISE, BEAT), so classic
 * layouts and scenes enter alike; swapOut = the slide change: the old slide fades out over swapOut, then the new one
 * is shown at once (no fade: its own build is its entrance) and starts its build. Two slides' text is never on screen
 * at once.
 */
export const MOTION = { enter: BEAT.enter, rise: RISE.px, stagger: BEAT.stagger, swapOut: 0.25 } as const;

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
  title: { x: 96, y: 108, w: 1728, h: 180 },
  content: { x: 96, y: 288, w: 1728, h: 672 },
  footnote: { x: 96, y: 916, w: 1728, h: 48 },
  contentNoted: { x: 96, y: 288, w: 1728, h: 604 },
  footer: { x: 96, y: 984, w: 1728, h: 40 },
  logo: { x: 96, y: 72, w: 480, h: 72 },
};

/**
 * Long lists, so that the counts the loader accepts (bullets 1–8, agenda 2–12) fit FRAME.content at the core tokens.
 * bulletsCompact: a bullets slide with more rows than this (items + sub lines) takes the compact step (styles.css);
 * agendaSplit: an agenda with this many items or more is set on two sheets side by side, the left one filled first.
 * Measured in Chrome with single-line items (2026-11-22): 6 full-size bullets and 7 full-size agenda rows fit, 8
 * compact bullets with 2 sub lines fit, 12 split agenda rows fit. Where the slide is mounted laid out, a list that is
 * still taller than ctx.content takes one more step (`is-tight`, fitSteps in layouts/shared.ts). More text than that
 * runs past ctx.content and the check reports it (text-overflow: past the slide's content box).
 */
export const LISTS = { bulletsCompact: 6, agendaSplit: 8 } as const;

/**
 * Where a layout that flows down from the top of its content box comes to rest when it is shorter than the box:
 * `share` of the free height goes above it (a little above the middle: the title weighs on the top of the page),
 * the rest below. `layouts` are the ones that flow from the top; the others place their own content (the statement
 * and the stats are centred by styles.css, title and end are set from the bottom).
 */
export const REST = { share: 0.4, layouts: ["bullets", "agenda", "columns", "table", "timeline", "figure"] } as const;

/**
 * The px the classic layouts compute in code (positions the arrows and the spotlight need, the figure fit, the
 * counter's size, picture sizes); everything else inside a layout is styles.css.
 * columns: space between columns (an arrow, when asked, is drawn in it) and the icon's height;
 * arrow: an arrow in such a gap (columns, timeline blocks): its box height, its inset from each end, its stroke;
 * stats: the number's font size at most and at least (the half-size prefix and suffix are then 28 px), the space
 *   between cards, a card's inner padding plus outline on each side, and the widest a card may be; `top`: a card's
 *   padding above the value line; a card's icon stands `iconUp` px above the card's inner top edge at least, is
 *   raised until what it paints ends `iconClear` px above the ink of the value lines, and keeps `iconBite` px of
 *   itself in the card (stats.ts then moves the value lines down instead);
 * icon: the height of an item's icon in bullets (full size, compact), agenda rows, on a stat card, on a timeline phase,
 *   on a video slide's intro card; `wide`: in a bullet's pin column and beside a timeline block's number badge, an icon
 *   is at most that many times as wide as its height: a wider picture is drawn less tall (on a stat card it keeps to a
 *   square);
 * timeline: bar thickness, space between equal blocks, the most tick labels on a scale, the share of the sheet the
 *   phase labels take, the sheet's inner padding plus outline, the height of one tier of milestone flags, the
 *   ruler's height (styles.css draws it), how far under a block's top the arrows between blocks run (level with
 *   the blocks' number badges), and the width of a block that its icon may not take (styles.css: the number badge
 *   with its left margin, 72 px, the icon's inset from the right edge, 22 px, and 12 px between the two);
 * figure: room kept under the plate for the caption, the paper frame around the picture (padding plus outline), the
 *   spotlight's pad around a spot, the widest a spot label may be and its distance from the spot;
 * table: the font step-down when a table would pass ctx.content (px per step, and the floor: the legibility rule);
 * video: the paper frame around a `plain` clip (padding plus outline), the room kept under a `plain` or `browser`
 *   clip for its caption when the slide has captions (`note`, of which `gap` is the space above the caption sheet;
 *   styles.css: one line at --fs-deck-body), how far above the stage's bottom edge a `bleed` clip's caption ends
 *   (`bottom`) or under its top edge it starts (`top`, captionAt: top), the spotlight's pad around a spot, the
 *   spotlight's dim (the ink's alpha outside the spot, which the intro card's scrim shares), and the intro card: the
 *   widest it may be (`card`) and the least room it leaves to the clip's sides (`inset`).
 */
export const GEOMETRY = {
  columns: { gap: 72, icon: 88 },
  arrow: { h: 48, inset: 8, stroke: 5 },
  stats: { size: 128, floor: 56, gap: 48, pad: 35, max: 600, top: 18, iconUp: 34, iconClear: 6, iconBite: 24 },
  icon: { bullet: 56, bulletCompact: 44, agenda: 48, stat: 88, phase: 44, intro: 96, wide: 2 },
  timeline: { bar: 32, gap: 72, ticks: 8, labels: 0.26, pad: 27, flag: 62, ruler: 26, step: 75, iconClear: 106 },
  figure: { caption: 88, frame: 15, pad: 8, label: 480, gap: 28 },
  table: { step: 2, floor: 28 },
  video: { frame: 15, note: 96, gap: 22, bottom: 72, top: 72, pad: 8, dim: 0.55, card: 1180, inset: 48 },
} as const;
