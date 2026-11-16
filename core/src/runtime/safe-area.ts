// Safe-area insets per aspect, in px from each frame edge: the TS mirror of the --safe-* tokens in
// core/tokens/tokens.css (a test keeps the two equal). Sequences read it as ctx.safe instead of hard-coding numbers.
// Also the caption font size per aspect (--fs-caption), which the loader needs to validate meta.captions.minFontPx.
import type { Aspect } from "../spec/types.ts";

export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** right inset from `railTop` down (a platform button column); equals `right` when there is no rail */
  railRight: number;
  /** y where the right rail starts (0: the whole height) */
  railTop: number;
}

export const SAFE_AREA: Record<Aspect, SafeArea> = {
  "16:9": { top: 54, bottom: 54, left: 96, right: 96, railRight: 96, railTop: 0 },
  // organic union, medium confidence (tokens.css; the old ads union was top 288, bottom 672, left 120, right 192, rail 300)
  "9:16": { top: 240, bottom: 480, left: 70, right: 70, railRight: 230, railTop: 840 },
};

/** --fs-caption per aspect, px: the caption font size when meta.captions has no fontPx (a test keeps it equal to tokens.css). */
export const CAPTION_FONT_PX: Record<Aspect, number> = { "16:9": 44, "9:16": 52 };
