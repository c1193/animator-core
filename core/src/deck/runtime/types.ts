// Live deck contract shared by the browser runtime, the classic layouts and scenes.
// Browser code. Every slide kind (classic layout, scene, video) is a SlideModule: mount() returns a paused
// timeline plus its holds, and the player knows only timelines and holds (a video slide brings its own Driver).
import type { Box, Timeline } from "../../kit/util.ts";
import type { SafeArea } from "../../runtime/safe-area.ts";
import type { Camera, TextHelper } from "../../runtime/types.ts";
import type { Pos } from "./nav.ts";

/**
 * What the deck tells its listeners (DeckHandle.on). Positions are 0-based.
 * - move: a navigation request (not a digit, blank, overview, K or a key's repeat), sent before its action starts.
 *   `from` is the position before it (during a play: that play's target), `to` the one after; action "none": it moved
 *   nothing (at an end, or swallowed by the blank screen or the overview). `source` is "key" for a press (a key in
 *   either window, a click, an overview row, DeckHandle.dispatch), "api" for goto, next, prev and advance.
 * - play: a play starts now (after the incoming slide's swap fade).
 * - settled: the frame of `pos` is on screen. Never sent for a step that a later one superseded.
 */
export type DeckEvent =
  | { type: "move"; from: Pos; to: Pos; action: "play" | "jump" | "finish" | "none"; source: "key" | "api" }
  | { type: "play"; to: Pos }
  | { type: "settled"; pos: Pos };

export interface Driver {
  /** Plays from the current time to `t` (seconds of the slide timeline), then resolves. */
  playTo(t: number): Promise<void>;
  /** Shows the state at `t` with no animation; resolves when that frame is on screen. */
  settle(t: number): Promise<void>;
  /** Stops any playTo in flight where it is (its promise resolves). */
  cancel(): void;
  /** Optional pause/resume of a playTo in flight (video slides). */
  togglePause?(): void;
}
export interface SlideCtx {
  size: { w: number; h: number };
  aspect: "16:9";
  safe: SafeArea;
  /** The area a slide may fill: below the page frame, or the safe area when the slide has chrome: false. */
  content: Box;
  text: TextHelper;
  camera: Camera;
  gsap: typeof import("gsap").gsap;
  params: Record<string, unknown>;
  /** The slide's common fields. The page frame draws title and tag; layouts without chrome (title, end) draw the title themselves. */
  slide: { id: string; title?: string; tag?: string };
  /** the deck's brand (logo, footer), for layouts that show it */
  brand?: { logo?: ImageRef; footer?: string };
  /**
   * The slide's art column, mounted by the player beside `content` (which is already narrowed by it): its paused
   * timeline, which the layout places at the start of its first step (withArt in layouts/shared.ts), and its box.
   */
  art?: { tl: Timeline; box: Box };
}
/** enter/leave: called by the player when the slide becomes / stops being the current one. dispose: on unmount. */
export interface SlideResult { tl: Timeline; holds?: number[]; driver?: Driver; enter?(): void; leave?(): void; dispose?(): void }
export interface SlideModule {
  texts?: string[] | ((params: Record<string, unknown>) => string[]);
  mount(root: HTMLElement, ctx: SlideCtx): Timeline | SlideResult;
}
export interface ImageRef { url: string; w: number; h: number }
/**
 * One mark of a video slide. `t` is clip seconds (from the slide's `from`); after the build it is the centre of its
 * frame. `hold`: the clip stops on that frame for a key press. `spot` (source pixels), `caption` and `rate` hold until
 * a later mark sets them again: an absent field leaves the current value, `null` turns the spot or the caption off.
 */
export interface Mark { t: number; hold?: boolean; spot?: { x: number; y: number; w: number; h: number } | null; caption?: string | null; rate?: number }
/**
 * An encoded clip of a video slide: 30 fps H.264, `w`×`h` as encoded (at most 2560×1440), `duration` = frames / 30.
 * `source` is the size of the file it was cut from, the pixel space of the marks' spots.
 */
export interface VideoRef { url: string; w: number; h: number; duration: number; fps: 30; source: { w: number; h: number } }
/** An icon or an art picture after the build: an .svg's markup (inlined, drawn in its own colours) or a raster. */
export type Picture = string | ImageRef;
/**
 * A classic slide's art column after the build: a still `picture`, or `scene` (the module is in the bundle under
 * the key "art:<slide id>"). `size` is its share of the content width.
 */
export interface ArtData { picture?: Picture; scene?: boolean; side: "right" | "left"; size: number }
export interface SlideData {
  id: string;
  /** a key of LAYOUTS, or "scene" */
  layout: string;
  title?: string; tag?: string; notes?: string;
  /** the slide's notes in each second language it has notes in (meta.notes), by language */
  notesAlt?: Record<string, string>;
  /** one short line the page frame draws above the footer; ctx.content then ends above it */
  footnote?: string;
  transition: "swap" | "cut";
  budget?: number;
  chrome: boolean;
  appendix: boolean;
  art?: ArtData;
  params: Record<string, unknown>;
}
export interface DeckData {
  title: string;
  size: { w: 1920; h: 1080 };
  aspect: "16:9";
  lang: string;
  /** the languages of the notes besides `lang`'s (meta.notes), in order; absent when there are none */
  notesLangs?: string[];
  /**
   * Set when the deck is narrated (meta.narration); absent otherwise. `lang`: the language of its script. `sent`: by
   * clip key, the hash of the text that clip gives the voice in the script as built (what narrate records as a
   * manifest entry's `sent`); an entry with another hash, or with none, is stale and never played. A slide whose
   * script does not parse has no keys here, so it stays silent.
   */
  narration?: { lang: string; sent: Record<string, string> };
  brand?: { logo?: ImageRef; footer?: string };
  slides: SlideData[];          // main slides first, then appendix slides
  segments: Record<string, string[]>;
}
