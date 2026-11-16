export interface Cue {
  name: string;
  /** offset into `display` (JS string index) */
  charOffset: number;
}

/** An audio tag (spec P1 item 1): spoken direction for the TTS, never shown. */
export interface Tag {
  /** offset into `display` (JS string index): the tag is spoken before this character */
  offset: number;
  /** as written, brackets included: "[calm]" */
  text: string;
}

export interface Sentence {
  /** `${beatId}#${i}` */
  id: string;
  display: string;
  cues: Cue[];
  /** in display order; what is sent to the TTS is built by tts/spoken.ts */
  tags: Tag[];
}

/** A cue marker, or an audio tag: `[...]` on one line, with no brackets or braces inside. */
const MARK = /\{\{cue:([a-z0-9_-]+)\}\}|(\[[^[\]{}\n]+\])/gi;

function parseLine(line: string): { display: string; cues: Cue[]; tags: Tag[] } {
  // Walk the line, collapsing whitespace and stripping markers and tags while tracking offsets.
  // Neither adds a space: the whitespace written around them collapses like any other.
  let display = "";
  const cues: Cue[] = [];
  const tags: Tag[] = [];
  let last = 0;
  const pushText = (t: string) => {
    for (const ch of t) {
      if (/\s/.test(ch)) {
        if (display.length > 0 && !display.endsWith(" ")) display += " ";
      } else {
        display += ch;
      }
    }
  };
  for (const m of line.matchAll(MARK)) {
    pushText(line.slice(last, m.index));
    if (m[2] !== undefined) tags.push({ offset: display.length, text: m[2] });
    else cues.push({ name: m[1]!, charOffset: display.length });
    last = (m.index ?? 0) + m[0].length;
  }
  pushText(line.slice(last));
  const trimmed = display.replace(/ $/, "");
  const clamp = (o: number) => Math.min(o, trimmed.length);
  return {
    display: trimmed,
    cues: cues.map((c) => ({ name: c.name, charOffset: clamp(c.charOffset) })),
    tags: tags.map((t) => ({ offset: clamp(t.offset), text: t.text })),
  };
}

export function parseNarration(beatId: string, narration: string): Sentence[] {
  const out: Sentence[] = [];
  for (const raw of narration.split(/\r?\n/)) {
    const { display, cues, tags } = parseLine(raw);
    // A marker the regex did not match would be sent to TTS and burned into the captions.
    if (display.includes("{{") || display.includes("}}")) {
      throw new Error(
        `beat ${beatId}: unreadable cue marker in narration line ${JSON.stringify(raw.trim())}: `
          + "write {{cue:name}} with no spaces; cue names must be ASCII letters, digits, _ or -",
      );
    }
    // Same for a bracket left over: an unclosed, empty or nested tag, or a cue marker inside one.
    if (display.includes("[") || display.includes("]")) {
      throw new Error(
        `beat ${beatId}: unreadable audio tag in narration line ${JSON.stringify(raw.trim())}: `
          + "write [direction] on one line, with no brackets, braces or cue markers inside",
      );
    }
    if (display.length === 0) continue; // blank, marker-only or tag-only line: dropped with its cues and tags
    out.push({ id: `${beatId}#${out.length}`, display, cues, tags });
  }
  return out;
}
