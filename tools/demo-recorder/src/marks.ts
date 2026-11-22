// The marks file the deck reads next to a clip (`<case>.marks.json`). Same shape as the deck's `Mark`: the recorder
// writes only `t`, `hold` and `spot`; captions and playback rates are the deck author's to add.

export const FPS = 30;

export interface Box { x: number; y: number; w: number; h: number }

export interface Mark {
  t: number;
  hold?: boolean;
  spot?: Box | null;
  caption?: string | null;
  rate?: number;
}

/**
 * Hold timing, in frames, around the first still frame `s` of a hold:
 * - the mark sits on frame s + LEAD, so the deck's spotlight (which starts moving 0.45 s before the hold) arrives
 *   over a still picture;
 * - TAIL more still frames follow, so the frames 0.3 s either side of the mark are the same picture (the deck warns
 *   about a hold "on a moving picture" when they differ).
 * A hold that ends the case stops the clip on its mark frame instead: the deck always holds on the clip's last
 * frame, and a tail would add a second, empty key press.
 */
export const LEAD = 15;
export const TAIL = 10;

/** Clip time of the centre of frame i, which the deck's frame snapping leaves unchanged. */
export function frameCentre(i: number): number {
  return Number(((i + 0.5) / FPS).toFixed(6));
}

/** The element box in whole clip pixels, rounded outwards so the spot always contains the element. */
export function spotOf(r: Box): Box {
  const x = Math.floor(r.x + 1e-6);
  const y = Math.floor(r.y + 1e-6);
  return { x, y, w: Math.ceil(r.x + r.w - 1e-6) - x, h: Math.ceil(r.y + r.h - 1e-6) - y };
}

export function insideFrame(b: Box, w: number, h: number): boolean {
  return b.w > 0 && b.h > 0 && b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h;
}

export interface HoldRecord {
  name: string;
  /** First frame of the still stretch the hold waited for. */
  stillFrom: number;
  /** The frame the mark sits on. */
  frame: number;
  spot: Box;
  /** The next step moves the page (click, type or wait), so the spotlight is released one frame after the hold. */
  release: boolean;
}

export function buildMarks(holds: HoldRecord[]): Mark[] {
  const marks: Mark[] = [];
  for (const h of holds) {
    marks.push({ t: frameCentre(h.frame), hold: true, spot: h.spot });
    if (h.release) marks.push({ t: frameCentre(h.frame + 1), spot: null });
  }
  return marks;
}
