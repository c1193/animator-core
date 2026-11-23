// Speaker notes split by hold, for the presenter window. Pure: no DOM.
// A slide's `notes` is a text of paragraphs (separated by a blank line). A paragraph that starts with "Hold N:" or
// "Hold N (label):" is what to say at hold N (1-based, the number in the URL `#<id>/<N>`); every other paragraph is
// about the whole slide ("Do not say: …", "If asked …") and is shown at every hold. Notes with no "Hold N" paragraph
// at all are one text for the whole slide.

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
