// Scene contract shared by the browser runtime and sequence modules.
// Browser code: no HyperFrames references here (only the generated entry registers the timeline).
import type { gsap } from "gsap";
import type { CaptionCue } from "../captions/chunk.ts";
import type { Aspect } from "../spec/types.ts";
import type { Issue } from "./audit.ts";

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

export interface Beat { id: string; start: number; end: number; params: Record<string, unknown> }

export interface SequenceCtx {
  /** Seconds; the returned timeline must be this long (±1/fps). */
  duration: number;
  /** Cue name → seconds from sequence start. The runtime adds the `cue:<name>` labels itself. */
  cues: Record<string, number>;
  /** Relative to sequence start. The runtime adds the `beat:<id>` labels itself. */
  beats: Beat[];
  aspect: Aspect;
  size: { w: number; h: number };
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

export interface CompositionSequence {
  id: string;
  start: number;
  duration: number;
  transitionOut: "cut" | "fade";
  cues: Record<string, number>;
  beats: Beat[];
}

export interface CompositionData {
  fps: number;
  size: { w: number; h: number };
  aspect: Aspect;
  duration: number;
  sequences: CompositionSequence[];
  captions: CaptionCue[];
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
