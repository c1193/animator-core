// Live deck motion and page geometry: one place for the numbers every layout, scene and the page frame share.
// Browser code (also importable from Node: plain data).
import type { Box } from "../../kit/util.ts";

/** Seconds and px. enter/rise/stagger = the classic entrance (fade + rise); swapOut/swapDelay = the slide change. */
export const MOTION = { enter: 0.45, rise: 24, stagger: 0.08, swapOut: 0.25, swapDelay: 0.15 } as const;

/**
 * Page frame geometry at 1920×1080, inside the 16:9 safe area (96 px left/right, 54 px top/bottom).
 * Builder tunes the numbers once; layouts and scenes only read them.
 * tag: the chip row above the title; title: up to two lines; footer: footer text, page number and logo;
 * content: what a slide with chrome may fill (ctx.content);
 * logo: the brand mark on the slides without chrome that show it (title, end): h tall, smaller if it would pass w.
 */
export const FRAME: { title: Box; tag: Box; footer: Box; content: Box; logo: Box } = {
  tag: { x: 96, y: 56, w: 1200, h: 48 },
  title: { x: 96, y: 112, w: 1728, h: 144 },
  content: { x: 96, y: 288, w: 1728, h: 672 },
  footer: { x: 96, y: 984, w: 1728, h: 40 },
  logo: { x: 96, y: 72, w: 480, h: 72 },
};
