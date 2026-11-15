import type { VoiceRef } from "../spec/types.ts";
import { readCredential } from "../credentials.ts";
import type { TtsProvider } from "./types.ts";
import { createFakeProvider } from "./fake.ts";
import { createGeminiProvider } from "./gemini.ts";
import { createElevenLabsProvider } from "./elevenlabs.ts";

/** Builds the real provider on first synthesize, so a fully cached run never needs the credential file. */
function lazy(name: VoiceRef["provider"], make: () => TtsProvider): TtsProvider {
  let inner: TtsProvider | undefined;
  return {
    name,
    async synthesize(text, voice) {
      inner ??= make();
      return inner.synthesize(text, voice);
    },
  };
}

/** Provider for voice.provider. Reads only that provider's credential file, lazily. */
export function getProvider(voice: VoiceRef): TtsProvider {
  switch (voice.provider) {
    case "fake":
      return createFakeProvider();
    case "gemini":
      return lazy("gemini", () => createGeminiProvider(readCredential("gemini").apiKey));
    case "elevenlabs":
      return lazy("elevenlabs", () => createElevenLabsProvider(readCredential("elevenlabs").apiKey));
    default:
      throw new Error(`tts: unknown provider "${String(voice.provider)}"`);
  }
}
