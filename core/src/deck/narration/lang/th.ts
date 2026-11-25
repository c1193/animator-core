// Thai, the first speech language of the narration. Pure.
import type { SpeechLang } from "./index.ts";

const ZERO = 0x0e50; // the Thai digit zero; the ten digits are U+0E50 to U+0E59

export const th: SpeechLang = {
  code: "th",
  // an estimate for a calm presenting pace: measure the deck's own voice and set meta.narration.charsPerSec
  charsPerSec: 13,
  nativeDigits: /[๐-๙]/,
  toAsciiDigits: (s) => s.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - ZERO)),
  // Thai runs its words together and spaces phrases, so a word is found inside a line, not only between spaces
  noWordSpaces: true,
};
