// The fake cursor's motion, as pure functions of frame numbers so two recordings draw the same cursor.
import type { CursorVisual } from "./runtime.ts";

export interface Point { x: number; y: number }

/** Frames per typed character: 10 characters a second at 30 fps. */
export const CHAR_FRAMES = 3;
/** Frames the button is held down; the click fires when it is released. */
export const PRESS_FRAMES = 4;
/** Frames the press ripple takes to grow and fade. */
const RING_FRAMES = 12;
/** Frames the cursor takes to fade in on its first move. */
const FADE_FRAMES = 6;
const PRECISION = 100; // positions are rounded to 1/100 px so the page sees the same numbers every run

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** Glide length in frames: longer for longer distances, between 0.35 s and 0.8 s. */
export function glideFrames(from: Point, to: Point): number {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  const seconds = Math.min(0.8, Math.max(0.35, 0.3 + d / 2400));
  return Math.round(seconds * 30);
}

const round = (v: number) => Math.round(v * PRECISION) / PRECISION;

/**
 * Positions for frames 1..n of a glide from `from` to `to` (the last one is `to`), along a slight arc (a quadratic
 * curve whose control point sits off the straight line), eased in and out.
 */
export function glidePath(from: Point, to: Point, n: number): Point[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  const bend = Math.min(80, d * 0.12);
  const c = d > 0 ? { x: (from.x + to.x) / 2 + (dy / d) * bend, y: (from.y + to.y) / 2 - (dx / d) * bend } : from;
  const out: Point[] = [];
  for (let i = 1; i <= n; i++) {
    const t = easeInOutCubic(i / n);
    const u = 1 - t;
    out.push(i === n ? { ...to } : { x: round(u * u * from.x + 2 * u * t * c.x + t * t * to.x), y: round(u * u * from.y + 2 * u * t * c.y + t * t * to.y) });
  }
  return out;
}

/** Where the cursor first appears: down and to the right of its first target, inside the frame. */
export function entryPoint(target: Point, w: number, h: number): Point {
  return { x: Math.min(w - 40, Math.max(40, target.x + 260)), y: Math.min(h - 60, Math.max(40, target.y + 200)) };
}

/** The cursor's state over time; `visual(frame)` is what the page draws on that clip frame. */
export class Cursor {
  pos: Point | null = null;
  private fadeFrom = -1;
  private pressAt = -Infinity;

  /** Starts showing the cursor at `p`, fading in from clip frame `frame`. */
  appear(p: Point, frame: number): void {
    this.pos = { ...p };
    this.fadeFrom = frame;
  }
  press(frame: number): void {
    this.pressAt = frame;
  }
  visual(frame: number): CursorVisual | null {
    if (!this.pos) return null;
    const opacity = Math.min(1, Math.max(0, (frame - this.fadeFrom + 1) / FADE_FRAMES));
    const k = frame - this.pressAt;
    const scale = k >= 0 && k < PRESS_FRAMES ? 0.86 : 1;
    let ring: CursorVisual["ring"] = null;
    if (k >= 0 && k < RING_FRAMES) {
      const p = (k + 1) / RING_FRAMES;
      ring = { r: round(10 + 24 * easeInOutCubic(p)), a: round(0.9 * (1 - p)) };
    }
    return { x: this.pos.x, y: this.pos.y, opacity: round(opacity), scale, ring };
  }
}
