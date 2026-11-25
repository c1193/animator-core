// Speaker notes split by hold, for the presenter window. Pure: no DOM.
// A slide's `notes` is a text of paragraphs (separated by a blank line). A paragraph that starts with "Hold N:" or
// "Hold N (label):" is what to say at hold N (1-based, the number in the URL `#<id>/<N>`); every other paragraph is
// about the whole slide ("Do not say: …", "If asked …") and is shown at every hold. Notes with no "Hold N" paragraph
// at all are one text for the whole slide. In a deck with notes in a second language (meta.notes) the notes are also
// a narration script, whose marks noteMarks reads.

export interface HoldNote {
  /** the words in brackets after "Hold N", if any */
  label?: string;
  text: string;
}
export interface SlideNotes {
  /** hold number (1-based) → its paragraph; two paragraphs of the same hold are joined with a blank line */
  holds: Map<number, HoldNote>;
  /** paragraphs about the whole slide, in order */
  general: string[];
}

/** "Hold 3:" or "Hold 3 (sign-in):" at the start of a paragraph. */
const MARK = /^hold\s+(\d+)\s*(?:\(([^)\n]*)\))?\s*:[ \t]*/i;

export function splitNotes(notes: string | undefined): SlideNotes {
  const out: SlideNotes = { holds: new Map(), general: [] };
  if (!notes) return out;
  const paras = notes.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/).map((p) => p.replace(/^\n+|\s+$/g, "")).filter((p) => p.trim() !== "");
  for (const p of paras) {
    const m = MARK.exec(p.trimStart());
    const n = m ? Number(m[1]) : 0;
    if (!m || n < 1) {
      out.general.push(p.trim());
      continue;
    }
    const text = p.trimStart().slice(m[0].length).trim();
    const label = m[2]?.trim() || undefined;
    const had = out.holds.get(n);
    out.holds.set(n, had ? { label: had.label ?? label, text: [had.text, text].filter(Boolean).join("\n\n") } : { ...(label ? { label } : {}), text });
  }
  return out;
}

/**
 * What `anim deck check` warns about the notes of a slide with `holds` holds: a "Hold N" paragraph past the last hold
 * (it is never shown as "now"), and, once a slide's notes use "Hold N" paragraphs, a hold that has none.
 */
export function notesWarnings(id: string, notes: string | undefined, holds: number): string[] {
  const { holds: marked } = splitNotes(notes);
  if (marked.size === 0) return [];
  const out: string[] = [];
  const past = [...marked.keys()].filter((n) => n > holds).sort((a, b) => a - b);
  if (past.length) out.push(`${id}: notes have ${past.map((n) => `Hold ${n}`).join(", ")}, but the slide has ${holds} hold${holds === 1 ? "" : "s"}`);
  const missing: number[] = [];
  for (let n = 1; n <= holds; n++) if (!marked.has(n)) missing.push(n);
  if (missing.length) out.push(`${id}: notes have no ${missing.map((n) => `Hold ${n}`).join(", ")} paragraph`);
  return out;
}

/**
 * notesWarnings for a slide's notes in every language: its own as `<id>`, then each second language's (`alt`, by
 * language) as `<id> (<lang>)`, and a second language's notes that are not split by hold where its own are (they
 * would be one text at every hold).
 */
export function slideNotesWarnings(id: string, notes: string | undefined, alt: Record<string, string> | undefined, holds: number): string[] {
  const out = notesWarnings(id, notes, holds);
  const split = splitNotes(notes).holds.size > 0;
  for (const [lang, text] of Object.entries(alt ?? {})) {
    const at = `${id} (${lang})`;
    out.push(...notesWarnings(at, text, holds));
    if (split && splitNotes(text).holds.size === 0) out.push(`${at}: notes have no "Hold N" paragraph, but the slide's own notes are split by hold`);
  }
  return out;
}

/** One piece of a notes text read as a narration script (noteMarks). */
export interface NoteMark { kind: "say" | "tag" | "stage" | "cue"; text: string }

/**
 * A delivery direction for a voice, in lower-case English. A model that takes directions (TAG_MODELS in tts/spoken.ts)
 * follows it; the video pipeline strips it for any other voice, while deck narration sends it as written. The presenter
 * hides it where the notes are a narration script (a deck with meta.notes or meta.narration); any other deck shows its
 * notes as written, tags included. One capture group (the tag) and no `g` flag, so `split` keeps the tags and `test`
 * has no state; a caller that walks every tag builds its own global copy from `TAG.source`.
 */
export const TAG = /(\[[a-z][a-z ,'-]*\])/;
/** Each tag with the spaces after it (global: for replace only, never for test). */
const TAGS = new RegExp(`${TAG.source}[ \\t]*`, "g");
/** A line wholly in round brackets: a stage direction for the speaker, never spoken. Test a trimmed line. */
export const STAGE = /^\(.*\)$/;
/**
 * A line "(▸ caption)": marks, on a video slide, where the clip stops at the named caption; what follows is said
 * during that stop. Test a trimmed line; the caption is the line less its first three characters and its last.
 */
export const CUE = /^\(▸ .*\)$/;

/**
 * The marks of a notes text read as a narration script, in order: each `[tag]`, each stage line and each cue line
 * (as written, a line's own spaces included); everything else, line breaks included, is `say`. Nothing is lost: the
 * texts joined are the input. A paragraph with no mark is one `say`.
 */
export function noteMarks(text: string): NoteMark[] {
  const out: NoteMark[] = [];
  const push = (kind: NoteMark["kind"], t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (kind === "say" && last?.kind === "say") last.text += t;
    else out.push({ kind, text: t });
  };
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const t = line.trim();
    if (CUE.test(t)) push("cue", line);
    else if (STAGE.test(t)) push("stage", line);
    else line.split(TAG).forEach((part, k) => push(k % 2 ? "tag" : "say", part));
    if (i < lines.length - 1) push("say", "\n");
  });
  return out;
}

/**
 * A notes text as the speaker sees it: every `[tag]` left out with the spaces after it, wherever it stands (in a stage
 * or cue line too). A line that held one is trimmed, and dropped when nothing is left of it; every other line is as
 * written, so a text with no tag comes back as it is.
 */
export function withoutTags(text: string): string {
  return text.split("\n").flatMap((line) => {
    if (!TAG.test(line)) return [line];
    let s = line;
    // until none is left: "[[calm]x]" is "[x]" once "[calm]" is out
    while (TAG.test(s)) s = s.replace(TAGS, "");
    s = s.trim();
    return s ? [s] : [];
  }).join("\n");
}
