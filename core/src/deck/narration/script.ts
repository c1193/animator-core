// The one parser of a narration script, for the Node tools and the browser runtime alike. Pure (no file or YAML
// access).
// A script is a deck's notes in the narration language (a slide id → its notes text, in the notes format of DECK.md);
// the tags, stage lines and cue lines are the ones runtime/notes.ts defines for the presenter. A voice reads the "Hold N"
// paragraphs: every line trimmed, the lines in round brackets (stage and cue lines) left out, the rest put together
// with single spaces.
import { CUE, STAGE, TAG, splitNotes } from "../runtime/notes.ts";
import { say, type Lexicon } from "./lexicon.ts";

/**
 * What the voice says in one go, as one mp3: a hold, or, on a video slide whose hold has cue lines, the part of that
 * hold ahead of the first cue line or the part from one cue line to the next.
 */
export interface Clip {
  /** `<slide>/<hold>` for a whole hold; `<slide>/<hold>/<n>` when a video hold is cut at its cue lines, n counting the pieces from 0 (piece 0: any speech ahead of the first cue line) */
  key: string;
  slide: string;
  /** the hold number as the script writes it, counted from 1 */
  hold: number;
  /** on a block that follows a cue line, that line's caption; unset on block 0 and on a hold that is not split */
  cue?: string;
  /** what goes to the voice: the spoken lines joined with single spaces, tags still in, after the lexicon (if any) replaced its terms */
  tts: string;
  /** the same lines as written (the lexicon never touches them), one entry per tag with the tags taken out: the presenter's sentence list */
  sentences: string[];
}
/**
 * One clip as narrated: its mp3 (a file name in the audio folder), its length in seconds, the caption it waits on, and
 * when each written sentence starts in it. `timing: "estimated"`: the voice gave no character times, so the sentence
 * starts are shares of the duration, not measured. `sent`: a short hash of the text the voice was given (narrate.ts
 * sentHash), so a later run can tell audio of the same words made with other voice settings; older entries lack it.
 */
export interface ManifestClip { file: string; sent?: string; duration: number; cue?: string; sentences: { t: number; text: string }[]; timing?: "estimated" }
/** Narrated clips by Clip.key. */
export type Manifest = Record<string, ManifestClip>;

/** Every tag of a text, in order (a global copy of notes.ts TAG, for matchAll). */
const TAGS = new RegExp(TAG.source, "g");
/** A line that opens with a tag. */
const OPENS_WITH_TAG = new RegExp(`^${TAG.source}`);
/** The caption a cue line names, or undefined when the (trimmed) line is not a cue line. */
const captionOf = (line: string) => (CUE.test(line) ? line.slice(3, -1) : undefined);

/** Characters a voice says: tags and whitespace left out (the measure of SpeechLang.charsPerSec). */
export const spokenChars = (s: string) => s.replace(TAGS, "").replace(/\s/g, "").length;

/**
 * The sentences of a text sent to the voice: each one's text, and the index where it begins. That index is its tag's
 * (the first tag's, when several tags stand together); words that come before any tag begin at 0.
 */
export function sentenceStarts(tts: string): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let opener: number | undefined; // index of the tag that opens the sentence being collected
  let after = 0; // index just past the latest tag
  for (const m of tts.matchAll(TAGS)) {
    const words = tts.slice(after, m.index).trim();
    if (words) {
      out.push({ at: opener ?? 0, text: words });
      opener = undefined;
    }
    opener ??= m.index;
    after = m.index + m[0].length;
  }
  const rest = tts.slice(after).trim();
  if (rest) out.push({ at: opener ?? 0, text: rest });
  return out;
}

/**
 * The clips of a script, slide by slide in the order of `slides`, hold by hold in number order. `script` maps a slide
 * id to its script text; a slide without one, or whose text has no "Hold N" paragraph, contributes nothing. On a slide
 * whose layout is video, a hold that holds cue lines is cut at each of them: block 0 is the speech ahead of the first
 * cue (left out when there is none), block k the speech after the k-th. A hold number the slide does not have still
 * becomes a clip: this parser knows nothing of a slide's holds, so naming the mismatch is a checker's job. The lexicon
 * rewrites `tts` only; `sentences` stay as written.
 * Throws when a line that would be spoken opens with no tag. That is how a note about the whole slide (such as "Do
 * not say: …") shows up once the empty line that set it apart is gone: it has merged into the hold, and only the
 * missing tag tells it apart from speech.
 */
export function clips(script: Record<string, string>, slides: { id: string; layout?: string }[], lexicon: Lexicon = {}): Clip[] {
  const out: Clip[] = [];
  const add = (slide: string, hold: number, key: string, lines: string[], cue?: string) => {
    const asWritten = lines.filter((l) => !STAGE.test(l)).join(" ");
    if (!asWritten) return;
    out.push({ key, slide, hold, ...(cue === undefined ? {} : { cue }), tts: say(asWritten, lexicon), sentences: sentenceStarts(asWritten).map((s) => s.text) });
  };
  for (const s of slides) {
    const text = script[s.id];
    if (typeof text !== "string") continue;
    const { holds } = splitNotes(text);
    for (const n of [...holds.keys()].sort((a, b) => a - b)) {
      const lines = holds.get(n)!.text.split("\n").map((l) => l.trim()).filter(Boolean);
      const untagged = lines.find((l) => !STAGE.test(l) && !OPENS_WITH_TAG.test(l));
      if (untagged !== undefined) {
        throw new Error(`${s.id} Hold ${n}: this line has no [tag] in front, so it cannot be voiced; a note about the whole slide is set apart from the hold by an empty line: ${untagged.slice(0, 60)}`);
      }
      if (s.layout !== "video" || !lines.some((l) => captionOf(l) !== undefined)) {
        add(s.id, n, `${s.id}/${n}`, lines);
        continue;
      }
      // a new block starts at every cue line and carries that line's caption; block 0 has none
      const blocks: { cue?: string; lines: string[] }[] = [{ lines: [] }];
      for (const l of lines) {
        const cue = captionOf(l);
        if (cue !== undefined) blocks.push({ cue, lines: [] });
        else blocks.at(-1)!.lines.push(l);
      }
      blocks.forEach((b, k) => add(s.id, n, `${s.id}/${n}/${k}`, b.lines, b.cue));
    }
  }
  return out;
}
