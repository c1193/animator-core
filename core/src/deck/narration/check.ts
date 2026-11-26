// The script check of a narrated deck: `anim deck script-check`, and the gate every `anim deck narrate` run passes
// first, --dry-run included. Node code: it reads the deck, the rules file (meta.narration.rules), the manifest and the
// length of each video slide's clip, and writes nothing.
//
// Errors are what would make wrong or broken audio, and they stop narrate (all but one: a slide with no script that
// lies outside narrate's run is only a warning there, see narrate.ts):
// - a slide with no script, or with no "Hold N" paragraph; a hold of the slide with no paragraph, a paragraph past the
//   slide's holds, a hold where nothing is said;
// - when the script is a second language's notes: a hold label other than the one in the slide's own notes (the
//   labels are what shows that the holds still line up);
// - a spoken line with no [tag] in front (clips() of script.ts, the parser the build uses too, has the last word), a
//   square bracket that is not a tag, digits of the speech language's own script, a placeholder in angle brackets
//   (the starter script's "<…>" text, which must be neither voiced nor taken for the owner's rewrite);
// - cue lines anywhere but on a video slide, or, on one, cue lines that are not its marks' captions in order;
// - a pattern the rules file forbids.
// Warnings are printed and stop nothing: figures and record ids that differ from the slide's own notes (a figure may
// be rounded on purpose), own notes that do not follow the slide's holds, the filler rules, speech over a slide's
// budget, a [tag] in a paragraph about the whole slide, round brackets inside a spoken line.
// A slide's holds come from deck.yaml where it sets them (layoutHolds), and from its marks and clip on a video slide. A
// scene's holds are known only in the browser: there the script is held to the slide's own notes when those are its
// source, and `anim deck check` compares every slide's notes with the holds it counts.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { probeDuration } from "../../audio/probe.ts";
import { CUE, STAGE, TAG, splitNotes, type HoldNote } from "../runtime/notes.ts";
import type { Mark } from "../runtime/types.ts";
import { DeckSpecError, loadDeck, type LoadedDeck, type SlideSpec } from "../spec.ts";
import { loadNarration, scriptOf, sentHash, type Narration } from "./config.ts";
import { speechLang, type SpeechLang } from "./lang/index.ts";
import { clips, spokenChars, type Clip, type Manifest } from "./script.ts";

/** One thing the check found: where (a slide, a hold of it) and what. Only errors stop narrate. */
export interface Finding { level: "error" | "warning"; slide?: string; hold?: number; message: string }

/** How the error for a placeholder left in a spoken line begins. */
export const PLACEHOLDER_LEFT = "a placeholder left in the script";
/** A placeholder in angle brackets, as the scaffold's starter script has them: a "<" and a ">" on one line. */
const PLACEHOLDER = /<[^<>\n]+>/;

/** "<slide> Hold <n>: <message>", with as much of the place as the finding has. */
export function findingText(f: Finding): string {
  if (f.slide === undefined) return f.message;
  return `${f.slide}${f.hold === undefined ? "" : ` Hold ${f.hold}`}: ${f.message}`;
}

// ---- the rules file ---------------------------------------------------------------------------------------------

/**
 * A deck's own rules for its script (meta.narration.rules). Style is the deck's, not the language's: a filler word,
 * forbidden phrases, how a figure may be said.
 */
export interface ScriptRules {
  /** patterns spoken text must not hold, each with the reason it gives */
  forbidden: { re: RegExp; why: string }[];
  /** record-id shapes, compared like figures between the script and the slide's own notes */
  ids: RegExp[];
  parity: {
    /** lines of the slide's own notes that are not speech (each tested trimmed) */
    skipSource: RegExp[];
    /** figures and ids of the slide's own notes that the script may leave out */
    skip: string[];
    /** a written form in the slide's own notes → how the script says it */
    sayAs: Record<string, string>;
  };
  filler?: Filler;
}
/** The deck's filler word and where it may stand. A rule that is not given is not checked. */
export interface Filler {
  /** found where it stands whole, or anywhere in a line of a language written without word spaces (th) */
  word: string;
  /** at most this many in one sentence (the words from one [tag] to the next) */
  perSentence?: number;
  /** a space on each side, never opening or closing a sentence */
  spaced?: boolean;
  /** no figure or record id within this many characters before it, and this many after */
  awayFromFacts?: [number, number];
  /** a slide's speech has at least this many seconds per filler */
  minSeconds?: number;
}

/** The keys a rules file takes, by the mapping they are in ("" is the top). */
export const RULE_KEYS: Record<"" | "parity" | "filler" | "forbidden[]", string[]> = {
  "": ["forbidden", "ids", "parity", "filler"],
  parity: ["skipSource", "skip", "sayAs"],
  filler: ["word", "perSentence", "spaced", "awayFromFacts", "minSeconds"],
  "forbidden[]": ["re", "why", "flags"],
};

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v: unknown): string => JSON.stringify(v) ?? String(v);

/**
 * The rules file of a deck, checked whole: an unknown key anywhere is an error that names it, since a misspelt key
 * would switch its rule off without a word. No file: no forbidden patterns, no ids, nothing skipped, no filler rules.
 * Throws a DeckSpecError whose message starts with "deck.yaml: meta.narration.rules".
 */
export function loadRules(file?: string): ScriptRules {
  const rules: ScriptRules = { forbidden: [], ids: [], parity: { skipSource: [], skip: [], sayAs: {} } };
  if (file === undefined) return rules;
  const bad = (msg: string): never => {
    throw new DeckSpecError(`deck.yaml: meta.narration.rules (${file}): ${msg}`);
  };
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, "utf8"));
  } catch (e) {
    return bad(`cannot be read as YAML: ${(e as Error).message}`);
  }
  if (raw === null || raw === undefined) return rules;
  const mapping = (v: unknown, at: keyof typeof RULE_KEYS, where: string): Rec => {
    const keys = RULE_KEYS[at];
    if (!isObj(v)) return bad(`${where || "the file"} must be a mapping with ${keys.join(", ")}, got ${show(v)}`);
    const extra = Object.keys(v).find((k) => !keys.includes(k));
    if (extra !== undefined) {
      bad(`unknown key "${extra}"${where ? ` in ${where}` : ""} (it takes ${keys.join(", ")}): a misspelt key would switch its rule off without a word`);
    }
    return v;
  };
  const list = (v: unknown, at: string): unknown[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) return bad(`${at} must be a list, got ${show(v)}`);
    return v;
  };
  const text = (v: unknown, at: string): string => {
    if (typeof v !== "string" || !v.trim()) return bad(`${at} must be non-empty text, got ${show(v)}`);
    return v;
  };
  const regex = (v: unknown, at: string, flags = ""): RegExp => {
    const source = text(v, at);
    try {
      return new RegExp(source, flags);
    } catch (e) {
      return bad(`${at} is not a regular expression: ${(e as Error).message}`);
    }
  };
  const whole = (v: unknown, at: string, min: number): number => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < min) return bad(`${at} must be a whole number from ${min}, got ${show(v)}`);
    return v;
  };

  const r = mapping(raw, "", "");
  list(r.forbidden, "forbidden").forEach((f, i) => {
    const at = `forbidden[${i}]`;
    const o = mapping(f, "forbidden[]", at);
    let flags = "";
    if (o.flags !== undefined) {
      flags = text(o.flags, `${at}.flags`);
      if (!/^[imsu]+$/.test(flags)) bad(`${at}.flags takes the letters i, m, s and u, got ${show(o.flags)}`);
    }
    rules.forbidden.push({ re: regex(o.re, `${at}.re`, flags), why: text(o.why, `${at}.why`) });
  });
  rules.ids = list(r.ids, "ids").map((v, i) => regex(v, `ids[${i}]`));
  if (r.parity !== undefined && r.parity !== null) {
    const p = mapping(r.parity, "parity", "parity");
    rules.parity.skipSource = list(p.skipSource, "parity.skipSource").map((v, i) => regex(v, `parity.skipSource[${i}]`));
    rules.parity.skip = list(p.skip, "parity.skip").map((v, i) => (typeof v === "number" ? String(v) : text(v, `parity.skip[${i}]`)));
    if (p.sayAs !== undefined && p.sayAs !== null) {
      if (!isObj(p.sayAs)) bad(`parity.sayAs must be a mapping of a written form to how it is said, got ${show(p.sayAs)}`);
      for (const [k, v] of Object.entries(p.sayAs as Rec)) rules.parity.sayAs[k] = text(v, `parity.sayAs["${k}"]`);
    }
  }
  if (r.filler !== undefined && r.filler !== null) {
    const f = mapping(r.filler, "filler", "filler");
    const filler: Filler = { word: text(f.word, "filler.word") };
    if (f.perSentence !== undefined) filler.perSentence = whole(f.perSentence, "filler.perSentence", 0);
    if (f.spaced !== undefined) {
      if (typeof f.spaced !== "boolean") bad(`filler.spaced must be true or false, got ${show(f.spaced)}`);
      filler.spaced = f.spaced as boolean;
    }
    if (f.awayFromFacts !== undefined) {
      const v = f.awayFromFacts;
      if (!Array.isArray(v) || v.length !== 2) bad(`filler.awayFromFacts must be [characters before, characters after], got ${show(v)}`);
      filler.awayFromFacts = [whole((v as unknown[])[0], "filler.awayFromFacts[0]", 0), whole((v as unknown[])[1], "filler.awayFromFacts[1]", 0)];
    }
    if (f.minSeconds !== undefined) {
      if (typeof f.minSeconds !== "number" || !(f.minSeconds > 0)) bad(`filler.minSeconds must be a number of seconds above 0, got ${show(f.minSeconds)}`);
      filler.minSeconds = f.minSeconds as number;
    }
    rules.filler = filler;
  }
  return rules;
}

// ---- a slide's holds --------------------------------------------------------------------------------------------

/** A slide's holds: `min` and `max` are the same unless a video's last hold mark sits too near its clip's end to tell. */
export interface Holds { min: number; max: number }

/** The layouts whose `build` gives one hold per entry of a list: that list, and the `build` value that does it. */
const ONE_PER: Partial<Record<string, [list: string, build: string]>> = {
  bullets: ["items", "each"], columns: ["items", "each"], stats: ["items", "each"], timeline: ["phases", "each"], table: ["rows", "rows"],
};

/**
 * The holds of a classic slide as its yaml sets them (DECK.md, Layouts): one, or one per item, row or phase under
 * `build`; a figure's whole picture, then one per spot. Undefined for a scene slide, whose holds only its module knows,
 * and for a video slide (videoHolds).
 */
export function layoutHolds(s: Pick<SlideSpec, "layout" | "params">): number | undefined {
  if (s.layout === undefined || s.layout === "video") return undefined;
  const p = s.params;
  if (s.layout === "figure") return 1 + (Array.isArray(p.spots) ? p.spots.length : 0);
  const one = ONE_PER[s.layout];
  if (one && p.build === one[1] && Array.isArray(p[one[0]])) return Math.max(1, (p[one[0]] as unknown[]).length);
  return 1;
}

/**
 * How far, in seconds, the last hold mark must stand from the clip's end (as its source and cut give it) for the end
 * to be a hold of its own beyond doubt: a container's length can run a little past its last frame.
 */
const CLEAR = 1;

/**
 * A video slide's holds: its hold marks (one per frame, which the build enforces), then the clip's last frame, which
 * the build makes a hold unless a hold mark is already on it (media.ts withEndHold). So there are as many as the hold
 * marks, or one more: exactly one more only when the last hold mark stands CLEAR of the end, whose time is read from
 * the source and the cut (`from`, `to`), never from an encode. A clip whose length cannot be read leaves both counts
 * open.
 */
export async function videoHolds(s: Pick<SlideSpec, "params">): Promise<Holds> {
  const p = s.params as { src?: string; from?: number; to?: number; marks?: Mark[] };
  const holds = (p.marks ?? []).filter((m) => m.hold).map((m) => m.t);
  const h = holds.length;
  if (!h) return { min: 1, max: 1 };
  let length: number;
  try {
    const d = await probeDuration(p.src!);
    length = Math.min(p.to ?? d, d) - (p.from ?? 0);
  } catch {
    return { min: h, max: h + 1 };
  }
  return length - Math.max(...holds) >= CLEAR ? { min: h + 1, max: h + 1 } : { min: h, max: h + 1 };
}

/** A slide's holds, or why this check cannot tell them. */
export async function slideHolds(s: SlideSpec): Promise<{ holds: Holds } | { why: string }> {
  if (s.layout === "video") return { holds: await videoHolds(s) };
  const n = layoutHolds(s);
  return n === undefined ? { why: "a scene, whose holds are known only in the browser" } : { holds: { min: n, max: n } };
}

// ---- the owner's rewrite ----------------------------------------------------------------------------------------

/** The header line of a script file that records the owner's rewrite, for a date (YYYY-MM-DD). */
export const ownerRewriteLine = (date: string) => `# owner-rewrite: ${date}`;
/** A comment line `# owner-rewrite: <value>` (trimmed), the value in group 1. */
export const REWRITE = /^#\s*owner-rewrite\s*:\s*(.*?)\s*$/;
/**
 * A trimmed line that belongs to a script file's header (the lines above its first entry): an empty line, a comment,
 * or the YAML document marker `---` (alone or with a comment after it), which a file may open with.
 */
export const inHeader = (line: string) => line === "" || line.startsWith("#") || /^---(?:\s+#.*)?$/.test(line);

/** What a script file's header says of the owner's rewrite. */
export interface OwnerRewrite {
  /** the script file */
  file: string;
  /** the date its header records */
  date?: string;
  /** why a line that is there does not count */
  problem?: string;
}

/** YYYY-MM-DD, and a day the calendar has. */
function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

/**
 * The owner-rewrite line of a script file: a comment line in its header (the lines above its first entry, a leading
 * `---` included), `# owner-rewrite: <YYYY-MM-DD>`, which records the day the owner finished rewriting the script in
 * their own words. A narrate run with a voice other than fake refuses without it. Anything after the date on the line
 * is ignored.
 */
export function ownerRewrite(file: string): OwnerRewrite {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    return { file, problem: `the file cannot be read: ${(e as Error).message}` };
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i]!;
    if (!inHeader(l)) break;
    const m = REWRITE.exec(l);
    if (!m) continue;
    const date = m[1]!.split(/\s+/)[0]!;
    return isDate(date) ? { file, date } : { file, problem: `it gives "${m[1]}", which is not a date (YYYY-MM-DD)` };
  }
  if (lines.slice(i).some((l) => REWRITE.test(l))) return { file, problem: "it stands below the first entry, and only the header counts" };
  return { file };
}

/** Why a script file does not record the owner's rewrite, as a clause. */
export const rewriteMissing = (r: OwnerRewrite) =>
  r.problem === undefined ? `the header of ${r.file} has no owner-rewrite line` : `the owner-rewrite line of ${r.file} does not count: ${r.problem}`;

// ---- the check --------------------------------------------------------------------------------------------------

/** What the check measured on one slide. */
export interface SlideReport {
  id: string;
  appendix: boolean;
  /** the slide's holds, when this check can tell them; else `why` it cannot */
  holds?: Holds;
  why?: string;
  /** the "Hold N" paragraphs of its script */
  paragraphs: number;
  /** minutes (deck.yaml `budget`) */
  budget?: number;
  /** its clips (none when its script does not parse) */
  clips: number;
  /** characters sent to the voice (the lexicon applied) */
  chars: number;
  /**
   * seconds of speech: a clip's length in the manifest when its entry was voiced from the clip's words of today by a
   * voice other than fake, else the spoken characters at charsPerSec
   */
  seconds: number;
  /** clips whose length came from the manifest */
  measured: number;
  /** the filler word, counted (rules.filler) */
  filler: number;
}

export interface ScriptCheck {
  findings: Finding[];
  errors: number;
  warnings: number;
  /** the slides checked, in deck order */
  slides: SlideReport[];
  rules: ScriptRules;
  /** the owner-rewrite line of the script file */
  rewrite: OwnerRewrite;
}

/** Every tag of a text (a global copy of notes.ts TAG, for replace). */
const TAGS = new RegExp(TAG.source, "g");
/** A line that opens with a tag (the rule clips() holds every spoken line to). */
const OPENS_WITH_TAG = new RegExp(`^${TAG.source}`);
/** A square bracket left once the tags are out: an opening one and what follows it to its close, or a lone close. */
const STRAY = /\[[^\]]*\]?|\]/;
const cut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The manifest in the audio folder, or none when there is no readable one (narrate itself reports a broken one). */
function readManifest(audio: string): Manifest {
  try {
    const raw = JSON.parse(readFileSync(join(audio, "manifest.json"), "utf8")) as unknown;
    return isObj(raw) ? (raw as Manifest) : {};
  } catch {
    return {};
  }
}

/** The captions of a video slide's marks, in order, each once (the first mark that carries a caption is its cue). */
function captionsOf(marks: Mark[] | undefined): string[] {
  const out: string[] = [];
  for (const m of marks ?? []) if (typeof m.caption === "string" && m.caption !== "" && !out.includes(m.caption)) out.push(m.caption);
  return out;
}

/** Figures and record ids of a text, ids first (`ids`), then every number, a trailing comma dropped. */
function factsOf(s: string, ids: RegExp[]): string[] {
  const out: string[] = [];
  let rest = s;
  for (const re of ids) {
    const g = new RegExp(re.source, `${re.flags.replace("g", "")}g`);
    for (const m of rest.matchAll(g)) out.push(m[0]);
    rest = rest.replace(g, " ");
  }
  for (const m of rest.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) out.push(m.replace(/,+$/, ""));
  return out;
}

/**
 * The figures and ids a hold of the slide's own notes has and the script's hold does not (`missing`), the reverse
 * (`added`), and each parity.sayAs form the notes use that the script does not say. Lines skipSource marks and asides
 * in round brackets are not speech; each sayAs form is taken out of both texts before they are compared.
 */
function parityOf(source: string, plain: string, rules: ScriptRules, own: SpeechLang, speech: SpeechLang) {
  let src = source.split("\n").filter((l) => !rules.parity.skipSource.some((re) => re.test(l.trim()))).join("\n").replace(/\([^)]*\)/g, " ");
  src = own.toAsciiDigits?.(src) ?? src;
  let said = speech.toAsciiDigits?.(plain) ?? plain;
  const sayAs: string[] = [];
  for (const [written, spoken] of Object.entries(rules.parity.sayAs)) {
    if (!src.includes(written)) continue;
    src = src.split(written).join(" ");
    if (said.includes(spoken)) said = said.split(spoken).join(" ");
    else sayAs.push(`"${written}" of the slide's own notes is said "${spoken}" (parity.sayAs in the rules file), and the script does not say that`);
  }
  const skip = new Set(rules.parity.skip);
  const a = new Set(factsOf(src, rules.ids).filter((t) => !skip.has(t)));
  const b = new Set(factsOf(said, rules.ids));
  return { missing: [...a].filter((t) => !b.has(t)), added: [...b].filter((t) => !a.has(t)), sayAs };
}

/**
 * A finder of where `word` begins in a text, in the speech language: anywhere in a language that writes its words
 * without spaces (SpeechLang.noWordSpaces), else only where it stands whole, with no letter or mark on either side.
 */
function wordFinder(word: string, lang: SpeechLang): (s: string) => number[] {
  if (lang.noWordSpaces) {
    return (s) => {
      const out: number[] = [];
      for (let at = s.indexOf(word); at >= 0; at = s.indexOf(word, at + word.length)) out.push(at);
      return out;
    };
  }
  const re = new RegExp(`(?<![\\p{L}\\p{M}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}])`, "gu");
  return (s) => [...s.matchAll(re)].map((m) => m.index!);
}

interface Ctx {
  n: Narration;
  rules: ScriptRules;
  script: Record<string, string>;
  manifest: Manifest;
  /** the plug-in of meta.lang, the language of the slides' own notes */
  own: SpeechLang;
  findings: Finding[];
}

async function checkSlide(s: SlideSpec, c: Ctx): Promise<SlideReport> {
  const { n, rules } = c;
  const add = (level: Finding["level"]) => (hold: number | undefined, message: string) =>
    c.findings.push({ level, slide: s.id, ...(hold === undefined ? {} : { hold }), message });
  const error = add("error");
  const warn = add("warning");
  const known = await slideHolds(s);
  const report: SlideReport = {
    id: s.id, appendix: s.appendix, ...known, paragraphs: 0, ...(s.budget === undefined ? {} : { budget: s.budget }),
    clips: 0, chars: 0, seconds: 0, measured: 0, filler: 0,
  };
  const text = c.script[s.id];
  if (text === undefined) {
    error(undefined, n.parity ? `no script: ${basename(n.scriptFile)} has no entry for this slide` : "no script: the slide has no notes");
    return report;
  }
  const notes = splitNotes(text);
  report.paragraphs = notes.holds.size;
  if (notes.holds.size === 0) {
    error(undefined, 'no "Hold N" paragraph, so nothing on this slide is voiced: what is said at hold N goes in a paragraph that starts "Hold N:"');
    return report;
  }
  const numbers = [...notes.holds.keys()].sort((a, b) => a - b);
  const source: Map<number, HoldNote> | undefined = n.parity ? splitNotes(s.notes).holds : undefined;

  // the holds the script has against the slide's own, or, where those are not known, its own notes'
  const real = "holds" in known ? known.holds : undefined;
  if (real) {
    const has = real.min === real.max ? count(real.min, "hold") : `${real.min} or ${real.max} holds`;
    for (let k = 1; k <= real.min; k++) if (!notes.holds.has(k)) error(k, `no paragraph, so this hold is silent: the slide has ${has}`);
    for (const k of numbers) if (k > real.max) error(k, `the slide has ${has}, so no key press ever lands on this paragraph`);
    // the slide's own notes, the source of the facts, should follow the same holds
    if (source?.size) {
      const lacking: number[] = [];
      for (let k = 1; k <= real.min; k++) if (!source.has(k)) lacking.push(k);
      const past = [...source.keys()].filter((k) => k > real.max).sort((a, b) => a - b);
      if (lacking.length || past.length) {
        const parts = [
          ...(lacking.length ? [`no ${lacking.map((k) => `Hold ${k}`).join(", ")} there, so ${lacking.length === 1 ? "that hold of the script gets" : "those holds of the script get"} no label or figure check`] : []),
          ...(past.length ? [`${past.map((k) => `Hold ${k}`).join(", ")} there, past the slide's ${has}`] : []),
        ];
        warn(undefined, `the slide's own notes do not follow its ${has}: ${parts.join("; ")}`);
      }
    }
  } else if (source?.size) {
    for (const k of [...source.keys()].sort((a, b) => a - b)) if (!notes.holds.has(k)) error(k, "no paragraph, though the slide's own notes have one");
    for (const k of numbers) if (!source.has(k)) error(k, "the slide's own notes have no such hold");
  }

  const cues: string[] = [];
  let lineErrors = false;
  let written = 0; // spoken characters as written, for a slide whose script does not parse
  for (const k of numbers) {
    const h = notes.holds.get(k)!;
    const lines = h.text.split("\n").map((l) => l.trim()).filter(Boolean);
    const spoken = lines.filter((l) => !STAGE.test(l));
    const cueLines = lines.filter((l) => CUE.test(l));
    cues.push(...cueLines.map((l) => l.slice(3, -1)));
    if (cueLines.length && s.layout !== "video") {
      error(k, `"(▸ …)" lines are for video slides, and this slide has no clip: nothing waits for the caption, and the line is dropped like a stage direction: ${cut(cueLines[0]!)}`);
    }
    for (const l of spoken) {
      const stray = STRAY.exec(l.replace(TAGS, " "));
      if (stray) {
        lineErrors = true;
        error(k, `"${cut(stray[0], 30)}" is not a [tag] (lower-case English letters, spaces, commas, apostrophes and hyphens in square brackets), so the voice would read it out: ${cut(l)}`);
      } else if (!OPENS_WITH_TAG.test(l)) {
        lineErrors = true;
        error(k, `this line has no [tag] in front, so it cannot be voiced (a note about the whole slide is set apart from the holds by an empty line): ${cut(l)}`);
      }
      const ph = PLACEHOLDER.exec(l);
      if (ph) error(k, `${PLACEHOLDER_LEFT}: "${cut(ph[0], 40)}" stands where the words to say go, and the voice would read it out`);
    }
    const said = spoken.join(" ");
    const plain = said.replace(TAGS, " ").replace(/\s+/g, " ").trim();
    written += spokenChars(plain);
    if (!plain) {
      error(k, "nothing is said at this hold: its lines are all stage or cue lines");
      continue;
    }
    if (n.speech.nativeDigits?.test(plain)) error(k, `${n.speech.code} digits in spoken text: write figures with 0-9, which is what the voice is sent`);
    for (const f of rules.forbidden) {
      const m = f.re.exec(plain);
      if (m) error(k, `the rules file forbids this in speech: ${f.why} ("${cut(m[0], 30)}")`);
    }
    if (/[()]/.test(plain)) warn(k, `round brackets in a spoken line are said aloud; a stage direction takes a whole line of its own: ${cut(plain)}`);

    const f = rules.filler;
    if (f) {
      const isFact = (x: string) => /\d/.test(x) || !!n.speech.nativeDigits?.test(x) || rules.ids.some((re) => re.test(x));
      const find = wordFinder(f.word, n.speech);
      for (const sentence of said.replace(TAGS, "\u0000").split("\u0000").map((x) => x.trim()).filter(Boolean)) {
        const hits = find(sentence);
        report.filler += hits.length;
        if (f.perSentence !== undefined && hits.length > f.perSentence) {
          warn(k, `${hits.length} × "${f.word}" in one sentence, where the rules allow ${f.perSentence}: ${cut(sentence)}`);
        }
        for (const at of hits) {
          const end = at + f.word.length;
          const around = `${sentence.slice(Math.max(0, at - 12), at)}«${f.word}»${sentence.slice(end, end + 20)}`;
          if (f.spaced && (sentence[at - 1] !== " " || sentence[end] !== " ")) {
            warn(k, `"${f.word}" must stand alone inside a sentence, with a space before it and after it: ${around}`);
          }
          if (f.awayFromFacts) {
            const [before, after] = f.awayFromFacts;
            if (isFact(sentence.slice(Math.max(0, at - before), at)) || isFact(sentence.slice(end, end + after))) {
              warn(k, `"${f.word}" too close to a figure or a record id (the rules keep ${before} characters before it and ${after} after it clear): ${around}`);
            }
          }
        }
      }
    }

    const e = source?.get(k);
    if (e) {
      if ((e.label ?? "") !== (h.label ?? "")) {
        const name = (l?: string) => (l === undefined ? "none" : `"${l}"`);
        error(k, `the label is ${name(h.label)}, and the slide's own notes have ${name(e.label)} for this hold: do the holds still line up?`);
      }
      const p = parityOf(e.text, plain, rules, c.own, n.speech);
      for (const m of p.sayAs) warn(k, m);
      if (p.missing.length || p.added.length) {
        const parts = [
          ...(p.missing.length ? [`those notes have ${p.missing.join(" ")}, the script does not`] : []),
          ...(p.added.length ? [`the script has ${p.added.join(" ")}, those notes do not`] : []),
        ];
        warn(k, `figures or ids differ from the slide's own notes: ${parts.join("; ")} (a figure said another way goes in parity.sayAs of the rules file, one left out on purpose in parity.skip)`);
      }
    }
  }

  for (const g of notes.general) {
    if (new RegExp(TAG.source).test(g)) warn(undefined, `a [tag] in a paragraph without "Hold N:", which is never voiced; if it is speech, give it its "Hold N:": ${cut(g)}`);
  }
  if (s.layout === "video") {
    const captions = captionsOf(s.params.marks as Mark[] | undefined);
    if (cues.join("\n") !== captions.join("\n")) {
      const shown = (l: string[]) => (l.length ? l.map((x) => `"${x}"`).join(", ") : "none");
      error(undefined, `the cue lines are not the captions of the marks, in order: the marks have ${shown(captions)}; the script has ${shown(cues)}`);
    }
  }

  // The build's parser, on this slide alone as the build runs it: the lines above hold the script to its rule already,
  // so this speaks only if the two ever part.
  let cs: Clip[] | undefined;
  try {
    cs = clips(c.script, [s], n.lexicon);
  } catch (e) {
    const msg = (e as Error).message;
    const at = new RegExp(`^${s.id} Hold (\\d+): `).exec(msg);
    if (!lineErrors) error(at ? Number(at[1]) : undefined, at ? msg.slice(at[0].length) : msg);
  }

  if (cs) {
    // a test tone's length is not the time speech takes: with the fake voice every slide stays an estimate
    const real = n.voice.provider !== "fake";
    for (const cl of cs) {
      report.clips++;
      report.chars += cl.tts.length;
      const m = c.manifest[cl.key];
      if (real && isObj(m) && typeof m.duration === "number" && m.sent === sentHash(cl.tts)) {
        report.seconds += m.duration;
        report.measured++;
      } else {
        report.seconds += spokenChars(cl.tts) / n.charsPerSec;
      }
    }
  } else {
    report.seconds = written / n.charsPerSec;
  }
  const secs = Math.round(report.seconds);
  if (s.budget !== undefined && report.seconds > s.budget * 60) {
    const how = report.clips && report.measured === report.clips ? "the clips' own length" : report.measured ? "partly the clips' own length" : `estimated at ${n.charsPerSec} chars/s`;
    warn(undefined, `the slide's budget is ${Math.round(s.budget * 60)} s, and its speech takes about ${secs} s (${how})`);
  }
  const f = rules.filler;
  if (f?.minSeconds !== undefined && report.filler && report.seconds / report.filler < f.minSeconds) {
    warn(undefined, `${report.filler} × "${f.word}" in about ${secs} s of speech, where the rules allow one per ${f.minSeconds} s at most`);
  }
  return report;
}

/**
 * Checks the script of a narrated deck (every slide, or `slides` only: then a slide outside them is never reported
 * missing), against the deck, its rules file and its manifest. Throws a DeckSpecError when the rules file is not
 * valid; an unknown id in `slides` is the caller's to refuse.
 */
export async function checkScript(deck: LoadedDeck, n: Narration, o: { slides?: string[] } = {}): Promise<ScriptCheck> {
  const rules = loadRules(n.rules);
  const c: Ctx = { n, rules, script: scriptOf(deck, n), manifest: readManifest(n.audio), own: speechLang(deck.spec.meta.lang), findings: [] };
  const pick = o.slides ? deck.spec.slides.filter((s) => o.slides!.includes(s.id)) : deck.spec.slides;
  const slides: SlideReport[] = [];
  for (const s of pick) slides.push(await checkSlide(s, c));
  const errors = c.findings.filter((f) => f.level === "error").length;
  return { findings: c.findings, errors, warnings: c.findings.length - errors, slides, rules, rewrite: ownerRewrite(n.scriptFile) };
}

/** One line naming the slides whose holds the check could not tell, or undefined when it told them all. */
export function unpinnedLine(r: ScriptCheck): string | undefined {
  const loose = r.slides.filter((s) => s.why !== undefined);
  if (!loose.length) return undefined;
  return `holds not known here for ${loose.map((s) => `${s.id} (${s.why})`).join(", ")}: anim deck check compares the notes with the holds it counts in the browser`;
}

const minutes = (secs: number) => (secs / 60).toFixed(1);

/**
 * The --times table, a row per slide: the slide's holds (? where only the browser knows them), the script's "Hold N"
 * paragraphs, the speech (~ where some of it is estimated), the budget and the share of it used, the characters for
 * the voice, and the filler word's count when the rules have one.
 */
function timesTable(r: ScriptCheck, filler?: Filler): string[] {
  const w = Math.max(10, ...r.slides.map((s) => s.id.length));
  const cols: [string, number][] = [["holds", 5], ["paragraphs", 10], ["speech", 6], ["budget", 6], ["used", 5], ["characters", 10]];
  if (filler) cols.push([filler.word, Math.max(3, filler.word.length)]);
  const row = (id: string, cells: string[]) => `${id.padEnd(w)}${cells.map((c, i) => `  ${c.padStart(cols[i]![1])}`).join("")}`;
  return [row("slide", cols.map((c) => c[0])), ...r.slides.map((s) => {
    const holds = s.holds ? (s.holds.min === s.holds.max ? String(s.holds.min) : `${s.holds.min}-${s.holds.max}`) : "?";
    const b = s.budget === undefined ? undefined : s.budget * 60;
    const speech = `${s.clips && s.measured === s.clips ? "" : "~"}${Math.round(s.seconds)} s`;
    return row(s.id, [holds, String(s.paragraphs), speech, b === undefined ? "-" : `${Math.round(b)} s`, b ? `${Math.round((100 * s.seconds) / b)}%` : "-",
      String(s.chars), ...(filler ? [String(s.filler)] : [])]);
  }), "holds ? = known only in the browser; speech ~ = estimated, wholly or in part"];
}

/** The totals of some slides: the script's "Hold N" paragraphs, clips, speech, characters for the voice. */
function totalLine(label: string, list: SlideReport[], cps: number): string {
  const sum = (f: (s: SlideReport) => number) => list.reduce((a, s) => a + f(s), 0);
  const clipsN = sum((s) => s.clips);
  const measured = sum((s) => s.measured);
  const how = !clipsN || !measured ? `estimated at ${cps} chars/s` : measured === clipsN ? "the clips' own length" : `the clips' own length for ${measured} of ${clipsN} clips, the rest estimated at ${cps} chars/s`;
  return `${label} slides: ${list.length} · Hold paragraphs: ${sum((s) => s.paragraphs)} · clips: ${clipsN} · speech: about ${minutes(sum((s) => s.seconds))} min (${how}) · characters for the voice: ${sum((s) => s.chars).toLocaleString("en")}`;
}

export interface ScriptCheckOptions {
  /** these slides only (main or appendix ids) */
  slides?: string[];
  /** the per-slide table of holds, budget and speech */
  times?: boolean;
}

const NAME = "anim deck script-check";

/**
 * `anim deck script-check`: checks the script of a narrated deck and prints what it found (stdout: one line per
 * finding, then the totals; stderr: notices). Returns the exit code: 0 no error (warnings or not), 1 errors, 2 an
 * unknown slide. A deck, narration settings or a rules file that do not load throw a DeckSpecError.
 */
export async function scriptCheck(deckPath: string, o: ScriptCheckOptions, io: { out(line: string): void; err(line: string): void }): Promise<number> {
  const deck = await loadDeck(deckPath);
  const n = loadNarration(deck);
  for (const notice of n.notices) io.err(notice);
  const unknown = (o.slides ?? []).filter((id) => !deck.spec.slides.some((s) => s.id === id));
  if (unknown.length) {
    io.err(`${NAME}: no slide with the id ${unknown.join(", ")} in ${deck.path}`);
    return 2;
  }
  const r = await checkScript(deck, n, { slides: o.slides });
  for (const f of r.findings) io.out(`${f.level}: ${findingText(f)}`);
  if (r.findings.length) io.out("");
  if (o.times) {
    for (const line of timesTable(r, r.rules.filler)) io.out(line);
    io.out("");
  }
  const main = r.slides.filter((s) => !s.appendix);
  const appendix = r.slides.filter((s) => s.appendix);
  if (main.length) io.out(totalLine("main", main, n.charsPerSec));
  if (appendix.length) io.out(totalLine("appendix", appendix, n.charsPerSec));
  const f = r.rules.filler;
  if (f) {
    const said = main.reduce((a, s) => a + s.filler, 0);
    const secs = main.reduce((a, s) => a + s.seconds, 0);
    io.out(`filler "${f.word}": ${said} across the main slides${said ? `, about one per ${Math.round(secs / said)} s of speech` : ""}`);
  }
  const loose = unpinnedLine(r);
  if (loose) io.out(loose);
  io.out(r.rewrite.date !== undefined
    ? `owner-rewrite: ${r.rewrite.date} (${r.rewrite.file})`
    : `owner-rewrite: none: ${rewriteMissing(r.rewrite)}; narrate refuses a voice other than fake until the owner's rewrite is recorded there`);
  io.out(`${n.scriptFile}: ${count(r.errors, "error")}, ${count(r.warnings, "warning")}${r.errors ? `: a narrate run stops on ${r.errors === 1 ? "it" : "them"}, except on a slide with no script that the run leaves out` : ""}`);
  return r.errors ? 1 : 0;
}
