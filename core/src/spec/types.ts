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

export interface BeatSpec {
  id: string;
  narration: string;
  params?: Record<string, unknown>;
  source: string;
  /** sound effects placed in this beat (library ids from the sfx library) */
  sfx?: SfxPlacement[];
}

export interface SequenceSpec {
  id: string;
  /** absolute path after loading */
  world: string;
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
  };
  sequences: SequenceSpec[];
}
