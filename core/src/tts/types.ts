import type { VoiceRef } from "../spec/types.ts";
import { RetryableError } from "../util/retry.ts";

/** Seconds, relative to clip start. */
export interface CharTime { char: string; start: number; end: number }

export interface ProviderAudio {
  audio: Uint8Array;
  format: "wav" | "mp3" | "pcm_s16le_24k";
  charTimes?: CharTime[];
}

export interface TtsProvider {
  readonly name: VoiceRef["provider"];
  synthesize(text: string, voice: VoiceRef): Promise<ProviderAudio>;
}

/** Thrown by providers for transient failures (429/5xx/network); carries the status and Retry-After. Only this is retried. */
export { RetryableError };

export interface CachedAudio {
  wavPath: string;
  /** seconds, after silence trim */
  duration: number;
  ttsText: string;
  charTimes?: CharTime[];
}

/** Wrap fetch so transport-level failures (DNS, reset, TLS) surface as RetryableError. */
export function guardedFetch(f: typeof fetch): (input: string, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    try {
      return await f(input, init);
    } catch (e) {
      throw new RetryableError(`network error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}
