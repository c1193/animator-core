// Line boxes for text the kit sets in px: one nowrap line per div, its height known from maths, never measured.
// A face's glyph box is its full height (ascent + descent), the room Thai marks take above and below a line. A line
// box shorter than that lets the marks hang out of it, and the deck's check reports the line as overflowing or as
// overlapping the line under it. So a line set at `px` takes lineBox(px) px, the glyph box rounded up to a whole px.
import type { TextCtx } from "./label.ts";
import { htmlEl } from "./util.ts";

/**
 * Glyph box of each bundled face, in em: Kanit (the deck face, both --font-display and --font-body in deck.css),
 * IBM Plex Sans Thai and Anuphan (the video path's body and display faces). The deck's check measures the same boxes
 * from the fonts themselves.
 */
export const GLYPH_EM = { kanit: 1.495, plex: 1.65, anuphan: 1.3 } as const;

/**
 * The line box, in whole px, of one line of text set at `px` in `face` (default Kanit): the glyph box, rounded up.
 * Kanit: 28 → 42, 30 → 45, 36 → 54, 40 → 60. A product a millionth of a px over a whole px (float noise) stays on it.
 */
export function lineBox(px: number, face: keyof typeof GLYPH_EM = "kanit"): number {
  return Math.ceil(px * GLYPH_EM[face] - 1e-6);
}

/** A `font` shorthand with its line box, and a colour: one preset of TEXT. */
const preset = (weight: number, px: number, family: string, color: string) =>
  `font:${weight} ${px}px/${lineBox(px)}px var(${family});color:${color}`;

/**
 * Text presets for scenes, as CSS for textLine(). The line boxes are Kanit's (the deck face): for text in the video
 * path's faces, set the line height with lineBox(px, "plex") or lineBox(px, "anuphan") instead.
 * body: running text on paper; soft: the same, secondary (the deck's soft ink, the kit's outside a deck); strong: a
 * line that leads a note; name: a name on a node or a banner; big: the head of a sheet.
 */
export const TEXT = {
  body: preset(600, 28, "--font-body", "var(--ink)"),
  soft: preset(600, 28, "--font-body", "var(--deck-ink-soft, var(--ink-soft))"),
  strong: preset(700, 28, "--font-display", "var(--ink)"),
  name: preset(700, 30, "--font-display", "var(--ink)"),
  big: preset(700, 40, "--font-display", "var(--ink)"),
} as const;

/**
 * One line of text that never wraps, set with `css` (a TEXT preset, or any CSS with a px line height). The string
 * goes through ctx.text.th like every on-screen string, so it must be listed in the scene's texts.
 */
export function textLine(ctx: TextCtx, text: string, css: string): HTMLDivElement {
  const line = htmlEl("div", `white-space:nowrap;${css}`);
  ctx.text.th(line, text);
  return line;
}
