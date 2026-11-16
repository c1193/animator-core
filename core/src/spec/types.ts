import type { SfxMeta, SfxPlacement } from "../sfx/types.ts";

export type Aspect = "16:9" | "9:16";

export interface VoiceRef {
  provider: "gemini" | "elevenlabs" | "fake";
  model: string;
  voice: string;
  style?: string;
  /** provider-specific extras (e.g. ElevenLabs voice_settings) */
  options?: Record<string, unknown>;
}

/**
 * A beat whose sound is a window of one of its sequence's `media:` videos (spec P1 item 9): the same item gives the
 * picture (`footage(ctx, media, { at: beat.start })`) and the audio, so the two cannot drift.
 */
export interface SoundbiteSpec {
  /** id of a video in this sequence's `media`; its from..to is the audio window */
  media: string;
  /** what the captions show for the soundbite (shown as written, brackets included) */
  subtitle: string;
  /** dB on top of the narration loudness match (default 0) */
  gainDb?: number;
}

export interface BeatSpec {
  id: string;
  /** one TTS sentence per line; exactly one of narration and soundbite */
  narration?: string;
  soundbite?: SoundbiteSpec;
  params?: Record<string, unknown>;
  source: string;
  /** sound effects placed in this beat (library ids from the sfx library) */
  sfx?: SfxPlacement[];
}

/**
 * A footage clip or a still for one sequence (spec P1 item 7). Extracted at build into content-addressed frames,
 * preloaded before any mount, and handed to the sequence as ctx.media[id].
 */
export interface MediaSpec {
  /** written relative to video.yaml; absolute after loading */
  file: string;
  /** video only (required there): seconds into the file, 0 <= from < to. A still (.jpg/.jpeg/.png/.webp) has neither. */
  from?: number;
  to?: number;
}

export interface SequenceSpec {
  id: string;
  /** absolute path after loading */
  world: string;
  /** footage and stills this sequence draws, by id (unique per sequence) */
  media?: Record<string, MediaSpec>;
  transitionOut?: "cut" | "fade";
  /** seconds held after this sequence's last sentence; overrides meta.timing.sequenceTail for this sequence */
  tail?: number;
  beats: BeatSpec[];
}

export interface TimingOverrides {
  leadIn?: number;
  sentenceGap?: number;
  beatGap?: number;
  sequenceTail?: number;
}

/**
 * Per-video caption plate layout (meta.captions, next to maxGraphemes). Every key is optional: left out, the plate
 * keeps the token layout (core/tokens/tokens.css).
 */
export interface CaptionLayout {
  /** "rail" (default): centred between --safe-left and --safe-rail-right. "frame": centred on the frame. */
  align?: "rail" | "frame";
  /** integer 24..160: replaces --fs-caption */
  fontPx?: number;
  /** frame bottom -> plate bottom, px (default --safe-bottom); never less than the aspect's safe bottom inset */
  bottomPx?: number;
  /** replaces --caption-max-w; can only shrink the room the alignment has (frame: inside both side insets and clear of the right rail) */
  maxWidthPx?: number;
  /**
   * "shrink": a cue too wide for one line at the plate's width gets a smaller font, just enough (whole px) to fit, never
   * below minFontPx; one that still does not fit there wraps at minFontPx. Left out: off (the cue wraps at the full size).
   */
  fit?: "shrink";
  /** integer 24..160, at most the effective font size (fontPx, else --fs-caption); default ceil(80 % of it). Used by fit only. */
  minFontPx?: number;
}

export interface VideoSpec {
  meta: {
    title: string;
    aspect: Aspect;
    fps: number;
    lang: "th" | "en";
    voice: VoiceRef;
    timing?: TimingOverrides;
    music?: { path: string; gainDb?: number; duck?: boolean };
    /** sound-effects library and bus gain; see core/docs/sfx.md */
    sfx?: SfxMeta;
    /**
     * caption chunking and plate layout; maxGraphemes defaults to DEFAULT_MAX_GRAPHEMES (captions/chunk.ts). Narrow
     * plates (9:16) may need fewer.
     */
    captions?: {
      maxGraphemes?: number;
      /** "phrase": cues follow the phrases that spaces between Thai words mark (captions/chunk.ts phraseEnds). Left out: greedy fill. */
      breakAt?: "phrase";
    } & CaptionLayout;
  };
  sequences: SequenceSpec[];
}
