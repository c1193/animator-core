// Sound-effects layer: shapes shared by the loader, resolution, generation and the mix.
// No import from spec/types.ts: spec/types.ts imports these.
import { RetryableError } from "../util/retry.ts";

/** One `sfx:` entry on a beat in video.yaml. */
export interface SfxPlacement {
  /** id in the sfx library */
  sound: string;
  /** cue name in the same beat; omitted: the beat start */
  at?: string;
  /** seconds, may be negative (default 0) */
  offset?: number;
  /** dB on top of the bus gain (default 0) */
  gainDb?: number;
}

/** `meta.sfx` in video.yaml. */
export interface SfxMeta {
  /** library file, relative to video.yaml (default sfx.yaml) */
  library?: string;
  /** bus gain in dB relative to the narration (default -8) */
  gainDb?: number;
}

/**
 * A library sound after loading: a generated sound (influence defaulted) or a local file (absolute path).
 * normalize: false opts out of mix-time peak normalisation (e.g. a deliberately quiet room tone); absent means on.
 */
export interface SfxPromptSound { prompt: string; duration?: number; influence: number; normalize?: false }
export interface SfxFileSound { path: string; normalize?: false }
export type SfxSound = SfxPromptSound | SfxFileSound;

export interface SfxConfig {
  /** absolute path of the library file */
  libraryPath: string;
  library: Record<string, SfxSound>;
  busGainDb: number;
}

/** A placement resolved to an absolute time in the built selection. gainDb = bus + placement gain. */
export interface SfxEvent { id: string; sound: string; t: number; gainDb: number }

/** What a sound-generation provider is asked for (the cache key covers every field). */
export interface SfxRequest { model: string; prompt: string; duration?: number; influence: number }

export interface SfxProvider {
  readonly name: string;
  /** Encoded audio (mp3, wav...) that ffmpeg can decode from a pipe. */
  generate(req: SfxRequest): Promise<{ audio: Uint8Array }>;
}

/** A transient sound-generation failure (429/5xx/network), with the server's Retry-After (ms) and HTTP status if any. */
export class SfxRetryableError extends RetryableError {
  constructor(message: string, retryAfterMs?: number, status?: number) {
    super(message, { status, retryAfterMs });
  }
}
