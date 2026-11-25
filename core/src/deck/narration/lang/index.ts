// Speech-language plug-ins for the narration: what differs between the languages a script is written in. Pure: no
// fs, no console. A deck's own style (filler words, forbidden phrases, particles) is not a language matter: it lives
// in the deck's rules file (meta.narration.rules).
import { en } from "./en.ts";
import { th } from "./th.ts";

export interface SpeechLang {
  /** the language code this plug-in is for ("th"), or the code asked for when the plug-in is the generic one */
  code: string;
  /**
   * The default speech-rate estimate, in characters said per second, counting no tag, no stage or cue line and no
   * whitespace; it times a script before any audio exists. An estimate only: a deck sets meta.narration.charsPerSec
   * once its own voice has been measured.
   */
  charsPerSec: number;
  /** digits of the language's own script: an error in spoken text and in a lexicon `say` (the voice is sent 0-9) */
  nativeDigits?: RegExp;
  /** the native digits of `s` as 0-9, so figures compare across languages */
  toAsciiDigits?(s: string): string;
  /**
   * true for a language that writes its words without spaces between them (th): a word of the deck's rules (the
   * filler word) is then found anywhere in a line. Otherwise it is found only where it stands whole, with no letter
   * or mark on either side, so "um" is not found in "number". A language with no plug-in counts as spaced.
   */
  noWordSpaces?: boolean;
  /** set only on the generic plug-in made for a code with no plug-in of its own: the one line a tool prints */
  notice?: string;
}

/** The rate assumed for a language with no plug-in: a rough middle, to be replaced by a measured charsPerSec. */
export const GENERIC_CHARS_PER_SEC = 12;

const LANGS: Record<string, SpeechLang> = { en, th };

/** The codes that have a plug-in of their own. */
export const SPEECH_LANGS = Object.keys(LANGS).sort();

/**
 * The plug-in for a language code: an exact match, else the code's first subtag ("th-TH" is th), else a generic plug-in
 * with no language rules, whose `notice` says so.
 */
export function speechLang(code: string): SpeechLang {
  const own = LANGS[code] ?? LANGS[code.split("-")[0]!.toLowerCase()];
  if (own) return own;
  return {
    code,
    charsPerSec: GENERIC_CHARS_PER_SEC,
    notice: `narration: no speech-language plug-in for "${code}" (core has ${SPEECH_LANGS.join(", ")}): generic rules only, ${GENERIC_CHARS_PER_SEC} chars/s assumed`,
  };
}
