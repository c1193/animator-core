export interface Cue {
  name: string;
  /** offset into `display` (JS string index) */
  charOffset: number;
}

export interface Sentence {
  /** `${beatId}#${i}` */
  id: string;
  display: string;
  cues: Cue[];
}

const CUE = /\{\{cue:([a-z0-9_-]+)\}\}/gi;

function parseLine(line: string): { display: string; cues: Cue[] } {
  // Walk the line, collapsing whitespace and stripping markers while tracking offsets.
  let display = "";
  const cues: Cue[] = [];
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
  for (const m of line.matchAll(CUE)) {
    pushText(line.slice(last, m.index));
    cues.push({ name: m[1], charOffset: display.length });
    last = (m.index ?? 0) + m[0].length;
  }
  pushText(line.slice(last));
  const trimmed = display.replace(/ $/, "");
  return {
    display: trimmed,
    cues: cues.map((c) => ({ name: c.name, charOffset: Math.min(c.charOffset, trimmed.length) })),
  };
}

export function parseNarration(beatId: string, narration: string): Sentence[] {
  const out: Sentence[] = [];
  for (const raw of narration.split(/\r?\n/)) {
    const { display, cues } = parseLine(raw);
    // A marker the regex did not match would be sent to TTS and burned into the captions.
    if (display.includes("{{") || display.includes("}}")) {
      throw new Error(
        `beat ${beatId}: unreadable cue marker in narration line ${JSON.stringify(raw.trim())}: `
          + "write {{cue:name}} with no spaces; cue names must be ASCII letters, digits, _ or -",
      );
    }
    if (display.length === 0) continue; // blank or marker-only line: dropped with its cues
    out.push({ id: `${beatId}#${out.length}`, display, cues });
  }
  return out;
}
