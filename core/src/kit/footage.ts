// footage(): a declared video clip or still (video.yaml `media:`, spec P1 item 7) drawn into a canvas. Route B of
// the footage spike: the frames were extracted at the composition fps and decoded before mount, so the canvas is a
// pure function of time, drawn by a tweened setter (no onUpdate, no call()). Same result in the HyperFrames render,
// its snapshot and the `anim check` page.
import type { MediaHandle, SequenceCtx } from "../runtime/types.ts";
import { htmlEl, n3, tl0, type Part } from "./util.ts";

export type MediaCtx = Pick<SequenceCtx, "media" | "duration">;

export interface FootageOpts {
  /** Sequence time at which the clip's first frame (or `offset`) shows. Before it: that frame, held. */
  at: number;
  /** The canvas box in px (its parent's coordinates: world under `root`, screen under `root.parentElement`). */
  w: number;
  h: number;
  /** Top-left of the box (default 0, 0). */
  x?: number;
  y?: number;
  /** cover (default): fill the box, crop the centre. contain: whole picture, letterboxed (transparent bars). */
  fit?: "cover" | "contain";
  /** Seconds into the clip shown at `at` (default 0). */
  offset?: number;
}

/**
 * Frame index at clip time `c` (seconds from the clip's first frame): floor(c·fps + 1e-3), clamped to 0..n−1.
 * The +1e-3 frame absorbs GSAP's time rounding (~1e-7 s): with 1e-6 the footage spike rendered 1 frame in 3 late.
 */
export function frameAt(c: number, fps: number, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.floor(c * fps + 1e-3)));
}

/** drawImage source and destination rects for an iw×ih picture in a w×h box. */
function fitRects(iw: number, ih: number, w: number, h: number, fit: "cover" | "contain"): number[] {
  const wider = iw * h > ih * w;
  if (fit === "cover") {
    return wider
      ? [(iw - (ih * w) / h) / 2, 0, (ih * w) / h, ih, 0, 0, w, h]
      : [0, (ih - (iw * h) / w) / 2, iw, (iw * h) / w, 0, 0, w, h];
  }
  return wider
    ? [0, 0, iw, ih, 0, (h - (w * ih) / iw) / 2, w, (w * ih) / iw]
    : [0, 0, iw, ih, (w - (h * iw) / ih) / 2, 0, (h * iw) / ih, h];
}

/**
 * The media item `id` of this sequence in a w×h canvas. Append `el` (to `root` for world space, to
 * `root.parentElement` for screen space) and `place(tl, part, 0)`.
 * A video plays from `at` at the composition fps, shows its first frame before `at` and holds its last frame after
 * the end; its timeline stops at ctx.duration, so a clip longer than the sequence never stretches it.
 * A still is drawn once and its timeline is empty: move or zoom the canvas (or the camera) for Ken Burns.
 */
export function footage(ctx: MediaCtx, id: string, o: FootageOpts): Part<HTMLCanvasElement> {
  const m: MediaHandle | undefined = ctx.media[id];
  if (!m) {
    const declared = Object.keys(ctx.media);
    throw new Error(`footage: no media "${id}" in this sequence (declared: ${declared.length ? declared.join(", ") : "none"})`);
  }
  if (!(o.at >= 0)) throw new Error(`footage "${id}": at must be >= 0 (sequence time), got ${o.at}; use offset to start into the clip`);
  const el = htmlEl("canvas", `position:absolute;left:${n3(o.x ?? 0)}px;top:${n3(o.y ?? 0)}px;width:${n3(o.w)}px;height:${n3(o.h)}px`, "k-footage");
  el.width = Math.round(o.w);
  el.height = Math.round(o.h);
  const g = el.getContext("2d");
  if (!g) throw new Error(`footage "${id}": no 2D canvas context`);
  const rects = fitRects(m.w, m.h, el.width, el.height, o.fit ?? "cover");
  const draw = (img: HTMLImageElement) => {
    g.clearRect(0, 0, el.width, el.height);
    g.drawImage(img, rects[0]!, rects[1]!, rects[2]!, rects[3]!, rects[4]!, rects[5]!, rects[6]!, rects[7]!);
  };
  const tl = tl0();
  if (m.kind === "still") {
    draw(m.image!);
    return { el, tl };
  }

  const frames = m.frames!;
  const fps = m.fps!;
  const offset = o.offset ?? 0;
  let drawn = -1;
  const show = (c: number) => {
    const k = frameAt(c, fps, frames.length);
    if (k === drawn) return;
    draw(frames[k]!);
    drawn = k;
  };
  // clip time runs offset -> end over [at, at + end - offset]; the tween's end state holds the last frame
  const end = Math.min(frames.length / fps, offset + Math.max(0, ctx.duration - o.at));
  let now = offset;
  const clock = { get c() { return now; }, set c(v: number) { now = v; show(v); } };
  if (end > offset) tl.fromTo(clock, { c: offset }, { c: end, duration: end - offset, ease: "none", immediateRender: false }, o.at);
  show(offset);
  return { el, tl };
}
