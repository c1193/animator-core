import type { TtsProvider } from "./types.ts";

const SR = 24000;
const PER_GRAPHEME = 0.08;
const PAD = 0.15;
const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

/** 440 Hz tone, 80 ms per grapheme, with 150 ms silence before and after. Mono 24 kHz s16 WAV, no charTimes. */
export function createFakeProvider(): TtsProvider {
  return {
    name: "fake",
    async synthesize(text) {
      const g = [...segmenter.segment(text)].length;
      const pad = Math.round(PAD * SR);
      const tone = Math.round(g * PER_GRAPHEME * SR);
      const n = pad + tone + pad;
      const buf = new ArrayBuffer(44 + n * 2);
      const v = new DataView(buf);
      const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE");
      str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      str(36, "data"); v.setUint32(40, n * 2, true);
      // cosine: the first tone sample is non-zero, so the trim lands exactly on the tone onset
      for (let i = 0; i < tone; i++) {
        v.setInt16(44 + (pad + i) * 2, Math.round(0.5 * 32767 * Math.cos((2 * Math.PI * 440 * i) / SR)), true);
      }
      return { audio: new Uint8Array(buf), format: "wav" };
    },
  };
}
