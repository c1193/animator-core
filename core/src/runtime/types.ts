// Scene contract shared by the browser runtime and sequence modules.
// Browser code: no HyperFrames references here (only the generated entry registers the timeline).
import type { gsap } from "gsap";
import type { CaptionCue } from "../captions/chunk.ts";
import type { Aspect, CaptionLayout } from "../spec/types.ts";
import type { Issue } from "./audit.ts";
import type { SafeArea } from "./safe-area.ts";

/** World point to centre on, and zoom. */
export interface Pose { x: number; y: number; zoom: number }

export interface Camera {
  /** Adds a move to `tl` at `at` (seconds, relative to `tl`). */
  to(tl: gsap.core.Timeline, at: number, pose: Pose, duration: number, ease?: string): void;
  /** Jumps to `pose` now (writes the transform immediately). */
  set(pose: Pose): void;
}

export interface TextHelper {
  /** Renders pre-segmented `text` into `el`; throws /not pre-segmented/ if `text` is not in the segment map. */
  th(el: HTMLElement, text: string, opts?: { maxWidth?: number }): void;
}

export interface Beat {
  id: string;
  start: number;
  end: number;
  params: Record<string, unknown>;
  /** a soundbite beat (spec P1 item 9): show its picture with footage(ctx, soundbite.media, { at: start }) */
  soundbite?: { media: string };
}

/** A declared media item, preloaded and decoded before `mount` (draw it with the kit's `footage()`). */
export interface MediaHandle {
  kind: "video" | "still";
  /** video: one decoded image per composition frame, from the clip's `from` */
  frames?: HTMLImageElement[];
  /** still: the decoded image */
  image?: HTMLImageElement;
  /** video: frames per second (the composition fps) */
  fps?: number;
  /** video: seconds, frames.length / fps */
  duration?: number;
  /** pixel size of the frames or the still */
  w: number;
  h: number;
}

export interface SequenceCtx {
  /** Seconds; the returned timeline must be this long (±1/fps). */
  duration: number;
  /** Cue name → seconds from sequence start. The runtime adds the `cue:<name>` labels itself. */
  cues: Record<string, number>;
  /** Relative to sequence start. The runtime adds the `beat:<id>` labels itself. */
  beats: Beat[];
  aspect: Aspect;
  size: { w: number; h: number };
  /**
   * Safe-area insets in px from each frame edge (the --safe-* tokens): keep text and key information inside
   * them, and from y = railTop down also left of w - railRight. Backgrounds and footage may bleed.
   */
  safe: SafeArea;
  /** This sequence's `media:` from video.yaml by id, every item already decoded. */
  media: Record<string, MediaHandle>;
  text: TextHelper;
  /** Bound to the world element passed to `mount`. */
  camera: Camera;
  gsap: typeof gsap;
}

export interface SequenceModule {
  /** Every on-screen string the sequence renders with `ctx.text.th`, for pre-segmentation. */
  texts?: string[];
  /**
   * `root` is the sequence's camera-bound world element (class "world"); its parent is the
   * sequence's absolutely positioned, clipped root. Return a paused timeline `ctx.duration` long.
   * No DOM access at module top level.
   */
  mount(root: HTMLElement, ctx: SequenceCtx): gsap.core.Timeline;
}

/**
 * One declared media item as the page receives it (built by core/src/media/extract.ts). URLs are relative to the
 * composition dir. `w`/`h`: pixel size of the frames or the still.
 */
export type MediaAsset =
  | { kind: "video"; frames: string[]; fps: number; w: number; h: number }
  | { kind: "still"; url: string; w: number; h: number };

export interface CompositionSequence {
  id: string;
  start: number;
  duration: number;
  transitionOut: "cut" | "fade";
  cues: Record<string, number>;
  beats: Beat[];
  /** the sequence's declared media (absent when it has none) */
  media?: Record<string, MediaAsset>;
}

export interface CompositionData {
  fps: number;
  size: { w: number; h: number };
  aspect: Aspect;
  duration: number;
  sequences: CompositionSequence[];
  captions: CaptionCue[];
  /** meta.captions plate layout (absent: the token layout) */
  captionLayout?: CaptionLayout;
  segments: Record<string, string[]>;
}

export interface ComposedHandle {
  master: gsap.core.Timeline;
  duration: number;
  /** Seeks the master like a HyperFrames render does (events not suppressed). */
  seek(t: number): void;
  /** Self-audit of the frame on screen; call after seek(t). `t` is only recorded in the issues. */
  audit(t: number): Issue[];
}
