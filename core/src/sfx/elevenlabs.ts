import { readCredential } from "../credentials.ts";
import { errorText } from "../tts/elevenlabs.ts";
import { guardedFetch } from "../tts/types.ts";
import { parseRetryAfter } from "../util/retry.ts";
import { SfxRetryableError, type SfxProvider } from "./types.ts";

export { parseRetryAfter };

const URL = "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128";

/** ElevenLabs text-to-sound-effects: raw mp3 back. 429/5xx/network are retryable (with Retry-After when sent). */
export function createElevenLabsSfxProvider(apiKey: string, fetchImpl?: typeof fetch): SfxProvider {
  return {
    name: "elevenlabs",
    async generate(req) {
      const body = req.duration === undefined
        ? { text: req.prompt, prompt_influence: req.influence, model_id: req.model }
        : { text: req.prompt, duration_seconds: req.duration, prompt_influence: req.influence, model_id: req.model };
      const res = await guardedFetch(fetchImpl ?? fetch)(URL, {
        method: "POST",
        headers: { "content-type": "application/json", "xi-api-key": apiKey },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const msg = `elevenlabs sfx: HTTP ${res.status} (${req.model}): ${errorText(await res.text(), apiKey)}`;
        if (res.status === 429 || res.status >= 500) throw new SfxRetryableError(msg, parseRetryAfter(res.headers.get("retry-after")), res.status);
        throw new Error(msg);
      }
      let audio: Uint8Array;
      try {
        audio = new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        throw new SfxRetryableError(`elevenlabs sfx: body read failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (audio.length === 0) throw new Error(`elevenlabs sfx: empty response body (${req.model})`);
      return { audio };
    },
  };
}

/** The SFX provider; reads the elevenlabs credential on the first generate, so cached and path-only runs never need it. */
export function getSfxProvider(): SfxProvider {
  let inner: SfxProvider | undefined;
  return {
    name: "elevenlabs",
    async generate(req) {
      inner ??= createElevenLabsSfxProvider(readCredential("elevenlabs").apiKey);
      return inner.generate(req);
    },
  };
}
