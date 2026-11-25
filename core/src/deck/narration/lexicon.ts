// The narration's pronunciation lexicon, which swaps a written term for the spelling the voice should get. Pure (no
// file or YAML access).
// It matches whole terms only, so it is not the video pipeline's lexicon (tts/lexicon.ts applyLexicon matches inside
// words, and its output is part of the video cache keys). A deck names its file in meta.narration.lexicon; the
// <deck dir>/lexicon.yaml of a video is never read here.
import { TAG } from "../runtime/notes.ts";
import type { SpeechLang } from "./lang/index.ts";

/** Written term → the spelling the voice gets instead. */
export type Lexicon = Record<string, string>;
export interface LexiconEntry { term: string; say: string; why: string; try: string[] }

/** Every tag of a text, in order (a global copy of notes.ts TAG, for matchAll). */
const TAGS = new RegExp(TAG.source, "g");
/**
 * Characters that, found next to a term, show it is only a piece of a bigger token: a Latin letter or a digit, either
 * touching it or one joiner (- . /) away, as in AB-12, v2.1 or in/out. Thai letters are not among them: Thai is
 * written without spaces between words.
 */
const GLUE = "A-Za-z0-9";
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` with the lexicon's terms swapped in. A term is swapped only where it stands on its own, never inside a bigger
 * Latin word, an id, a dotted number or two words joined by a slash, and upper and lower case must match. Where terms
 * overlap, the longest wins, and the text is scanned once, so what a swap puts in is never swapped again. Tags are
 * left as they are; only the words between them change.
 */
export function say(text: string, lexicon: Lexicon): string {
  const terms = Object.keys(lexicon).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  const alone = new RegExp(`(?<![${GLUE}]|[${GLUE}][-./])(?:${terms.map(escapeRe).join("|")})(?![${GLUE}]|[-./][${GLUE}])`, "g");
  const swap = (words: string) => words.replace(alone, (t) => lexicon[t]!);
  let out = "";
  let from = 0;
  for (const m of text.matchAll(TAGS)) {
    out += swap(text.slice(from, m.index)) + m[0];
    from = m.index + m[0].length;
  }
  return out + swap(text.slice(from));
}

/**
 * Reads the parsed yaml of a lexicon file (each key a written term, each value `{ say, why, try? }`) and checks every
 * entry. The term begins and ends with a Latin letter or a digit. `say` (what the voice gets) and each `try` (spellings already heard
 * and set aside) is a single line with no surrounding spaces, no brackets and none of the language's own digits
 * (`lang`), and `say` differs from the term. `why` gives the reason for the entry. A broken entry throws an Error
 * whose message starts with "lexicon: ".
 */
export function parseLexicon(raw: unknown, lang: SpeechLang): { lexicon: Lexicon; entries: LexiconEntry[] } {
  if (raw === null || raw === undefined) return { lexicon: {}, entries: [] };
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("lexicon: the file holds one mapping: written term → { say, why }");
  const lexicon: Lexicon = {};
  const entries: LexiconEntry[] = [];
  const digits = lang.nativeDigits;
  const sayable = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s === s.trim() && !/[\n[\]()]/.test(s) && !digits?.test(s);
  const rule = `a single line with no surrounding spaces, no brackets${digits ? ` and no ${lang.code} digits (write 0-9)` : ""}`;
  for (const [term, v] of Object.entries(raw as Record<string, unknown>)) {
    const e = (v ?? {}) as { say?: unknown; why?: unknown; try?: unknown };
    if (!/^[A-Za-z0-9](?:.*[A-Za-z0-9])?$/.test(term) || /[[\]\n]/.test(term)) throw new Error(`lexicon: "${term}": a term begins and ends with a Latin letter or a digit`);
    if (!sayable(e.say)) throw new Error(`lexicon: ${term}: "say" needs ${rule}`);
    if (e.say === term) throw new Error(`lexicon: ${term}: "say" repeats the term unchanged, so the entry does nothing`);
    if (typeof e.why !== "string" || !e.why.trim()) throw new Error(`lexicon: ${term}: "why" is empty: give the reason for the entry`);
    const heard = e.try === undefined || e.try === null ? [] : e.try;
    if (!Array.isArray(heard) || !heard.every(sayable)) throw new Error(`lexicon: ${term}: "try" is a list of spellings, each ${rule}`);
    lexicon[term] = e.say;
    entries.push({ term, say: e.say, why: e.why.trim(), try: heard as string[] });
  }
  return { lexicon, entries };
}
