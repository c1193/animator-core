// What a narration sentence sends to the TTS, and how the vendor's char times map back onto its display.
// Audio tags (spec P1 item 1) are spoken but never shown: ElevenLabs v3/v4 do not read them aloud, and their
// alignment covers the text sent, tag characters included (spec §11). Every other model gets them stripped.
import type { Sentence } from "../spec/cues.ts";
import type { VoiceRef } from "../spec/types.ts";
import { applyLexiconSpans } from "./lexicon.ts";
import type { CachedAudio, CharTime } from "./types.ts";

export interface TtsText {
  text: string;
  /** [start, end) in `text` of each inserted tag, with the spaces inserted around it */
  tagRanges: [number, number][];
}

/**
 * A stretch of the display and where it is in the text sent: copied as is (equal lengths), or a lexicon replacement
 * (`lexicon`: display `[ds, de)` was spoken as `[ts, te)`, any length, possibly 0). Inserted tags fall between spans.
 */
export interface TextSpan { ds: number; de: number; ts: number; te: number; lexicon: boolean }

export interface TtsTextMap extends TtsText {
  /** in order, tiling the display exactly; the text's characters outside every span are the tag ranges */
  spans: TextSpan[];
}

/**
 * The text sent to the TTS, with its display <-> text map. The lexicon rewrites only the display slices between tags,
 * never a tag. With `tags`, each tag goes in before its display offset as `[tag]`, with a space on each side unless
 * the text already has one there (none at the line edges): `a[x]b` and `a [x] b` both send `a [x] b`.
 * A sentence without tags gives `applyLexicon(display)`, exactly as before tags existed (same TTS cache key).
 */
export function ttsTextMap(s: Sentence, lexicon: Record<string, string>, opts: { tags: boolean }): TtsTextMap {
  const { display } = s;
  const tags = s.tags ?? []; // a Sentence built by hand (scripts, tests) may predate tags
  let text = "";
  const tagRanges: [number, number][] = [];
  const spans: TextSpan[] = [];
  /** Appends display[from, to) through the lexicon, recording its spans. */
  const slice = (from: number, to: number) => {
    if (to <= from) return;
    const base = text.length;
    const r = applyLexiconSpans(display.slice(from, to), lexicon);
    let d = 0; // slice-local display offset copied so far
    for (const h of r.spans) {
      if (h.ds > d) spans.push({ ds: from + d, de: from + h.ds, ts: base + h.ts - (h.ds - d), te: base + h.ts, lexicon: false });
      spans.push({ ds: from + h.ds, de: from + h.de, ts: base + h.ts, te: base + h.te, lexicon: true });
      d = h.de;
    }
    if (d < to - from) spans.push({ ds: from + d, de: to, ts: base + r.text.length - (to - from - d), te: base + r.text.length, lexicon: false });
    text += r.text;
  };
  let pos = 0;
  for (const t of tags) {
    slice(pos, t.offset);
    pos = t.offset;
    if (!opts.tags) continue;
    const start = text.length;
    if (text.length > 0 && !text.endsWith(" ")) text += " ";
    text += t.text;
    if (pos < display.length && display[pos] !== " ") text += " ";
    tagRanges.push([start, text.length]);
  }
  slice(pos, display.length);
  return { text, tagRanges, spans };
}

/** The text sent to the TTS (see ttsTextMap) and the [start, end) of each inserted tag in it. */
export function ttsTextOf(s: Sentence, lexicon: Record<string, string>, opts: { tags: boolean }): TtsText {
  const { text, tagRanges } = ttsTextMap(s, lexicon, opts);
  return { text, tagRanges };
}

/** ElevenLabs models known to take audio tags. Exact ids: an unlisted model gets the tags stripped (spoken
 *  without the direction) rather than risk them being read aloud. Add a model here once it is verified. */
export const TAG_MODELS: ReadonlySet<string> = new Set(["eleven_v3", "eleven_v4"]);

/** Only an ElevenLabs model in TAG_MODELS gets the tags; other models and providers would read them aloud. */
export function sendsTags(voice: VoiceRef): boolean {
  return voice.provider === "elevenlabs" && TAG_MODELS.has(voice.model);
}

/** The text sent to this voice's provider for sentence `s` (the TTS cache key's text). */
export function spokenText(s: Sentence, voice: VoiceRef, lexicon: Record<string, string>): string {
  return ttsTextOf(s, lexicon, { tags: sendsTags(voice) }).text;
}

/**
 * The vendor's char times re-indexed onto `s.display` (one per UTF-16 unit), or undefined when they cannot be:
 * no char times, audio cached for a text this sentence does not produce, or vendor chars that differ from what was
 * sent. Tag characters (and the spaces inserted around them) are dropped. A display char outside every lexicon hit
 * keeps its own vendor entry; the chars of a hit (`Acme` spoken as `แอคมี`) share the hit's spoken time, spread
 * linearly from its first spoken char's start to its last one's end (monotonic, each end >= start).
 */
export function alignedCharTimes(a: CachedAudio, s: Sentence, lexicon: Record<string, string>): CharTime[] | undefined {
  const ct = a.charTimes;
  if (!ct || ct.length !== a.ttsText.length) return undefined;
  const { display } = s;
  // The provider decided whether the tags were sent: recognise either form.
  for (const tags of [true, false]) {
    const sent = ttsTextMap(s, lexicon, { tags });
    if (sent.text !== a.ttsText) continue;
    const out: CharTime[] = [];
    for (const sp of sent.spans) {
      for (let j = sp.ts; j < sp.te; j++) if (ct[j]!.char !== a.ttsText[j]) return undefined;
      if (!sp.lexicon) {
        for (let j = sp.ts; j < sp.te; j++) out.push(ct[j]!);
        continue;
      }
      const n = sp.de - sp.ds;
      // An entry that deletes its word (spoken as "") has no time of its own: it sits at the boundary.
      const from = sp.te > sp.ts ? ct[sp.ts]!.start : sp.ts > 0 ? ct[sp.ts - 1]!.end : (ct[0]?.start ?? 0);
      const to = sp.te > sp.ts ? Math.max(from, ct[sp.te - 1]!.end) : from;
      for (let k = 0; k < n; k++) {
        out.push({ char: display[sp.ds + k]!, start: from + ((to - from) * k) / n, end: from + ((to - from) * (k + 1)) / n });
      }
    }
    return out.length === display.length ? out : undefined;
  }
  return undefined;
}
