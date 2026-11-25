// `anim deck script-edit`: a local page on which the owner rewrites a narrated deck's script in their own words, one
// slide at a time, and saves it straight back into the script file. Node code; the page's own script is plain JS
// (PAGE_SCRIPT below).
//
// The page needs no audio: one box per slide holds the slide's whole script as the file has it (its "Hold N"
// paragraphs with their tags, stage and cue lines, and the paragraphs about the whole slide), so nothing is lost on
// the way back. Beside it: the slide's own notes when the script is a second language's (the facts to carry), the
// slide's clips when narrate has made them, and what the script check finds on the slide.
//
// Writing back. The script file is a meta.notes file (slide id → text) or, when the script is the slides' own notes,
// deck.yaml (slides[i].notes). A save rewrites that one slide's entry and leaves every other byte of the file as it
// was, its comments included: the file is parsed into a YAML Document, the entry's value is set there, the Document
// is printed, and only the entry's printed text is put back in place of the old one. A YAML printer keeps the data
// but not always the layout (flow collections, line wrapping), so the rest of the printout is never used. An entry is
// written back only when the printer reproduces its current text exactly, so that the new text lands at the same
// indentation; any other entry is read-only on the page, as is a slide with no entry yet (its first draft goes into
// the file). Before anything is written, the result is parsed again: it must hold the new text, and its data must be
// the file's data with that one entry changed (an anchored entry that another slide's notes repeat is refused, as
// writing it would change both).
//
// A save takes the box's text with LF line ends and its outer white space trimmed. When that is the entry's text
// trimmed the same way, nothing is written; else the entry keeps the line breaks its value ends with (a `notes: |`
// block ends with one), so the block keeps its header and the file its layout, and an edit undone gives the file back
// byte for byte.
//
// Two writers. The AI and the owner both edit the script file. Each save carries the text the page showed
// (`before`): when the file's text for that slide differs, the save is refused (409) with the file's text, and the
// page shows it under the owner's box, so nothing is lost and nothing is overwritten unseen. An ordinary save never
// writes the owner-rewrite line of the file's header: only the page's explicit "Rewrite done" action does, and only
// when the script on disk is the one the page shows, the page can write the file, and no spoken line still holds a
// placeholder of the starter script.
//
// Local only: the server listens on 127.0.0.1 and answers only a Host of localhost or 127.0.0.1 at its own port
// (a site re-pointing its own name at this machine is refused); a save is taken only from the page's own origin
// (Origin absent or ours, Sec-Fetch-Site same-origin or none), as JSON, under a size cap. It reads no key and sends
// nothing to a voice.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMap, isScalar, isSeq, parseDocument, type Document, type Scalar } from "yaml";
import { loadDeck, type LoadedDeck, type SlideSpec } from "../spec.ts";
import { checkScript, inHeader, ownerRewrite, ownerRewriteLine, PLACEHOLDER_LEFT, REWRITE, rewriteMissing, type Finding } from "./check.ts";
import { loadNarration, sentHash, type Narration } from "./config.ts";
import { clips, type Clip, type Manifest } from "./script.ts";

/** The port of the script page unless --port says otherwise: a fixed one, so the page keeps its origin (and the drafts the browser holds for it) from one run to the next. */
export const SCRIPT_EDIT_PORT = 4175;
/** The largest request body taken, in bytes. */
export const MAX_BODY = 1 << 20;

// ---- the script file ----------------------------------------------------------------------------------------------

/** One slide's entry in the script file as this page can use it. */
export interface Entry {
  /** the entry's text; "" when the file has no entry for the slide */
  value: string;
  /** the file has an entry for the slide */
  present: boolean;
  /** a save can write it back */
  editable: boolean;
  /** why it is read-only */
  why?: string;
}

/** The value node of a slide's entry: its Scalar, undefined when the file has none, "other" when it is not text. */
function locate(doc: Document, id: string, inDeck: boolean): Scalar | undefined | "other" {
  const value = (v: unknown) => {
    if (v === undefined || v === null || (isScalar(v) && (v.value === null || v.value === undefined))) return undefined;
    return isScalar(v) && typeof v.value === "string" ? (v as Scalar) : "other";
  };
  if (inDeck) {
    for (const section of ["slides", "appendix"]) {
      const list = doc.get(section, true);
      if (!isSeq(list)) continue;
      for (const item of list.items) if (isMap(item) && item.get("id") === id) return value(item.get("notes", true));
    }
    return undefined;
  }
  const top = doc.contents;
  if (!isMap(top)) return undefined;
  for (const pair of top.items) if (isScalar(pair.key) && String(pair.key.value) === id) return value(pair.value);
  return undefined;
}

/** The source text of a node's value. */
const spanOf = (node: Scalar): [number, number] => [node.range![0], node.range![1]];

/**
 * A script file read and parsed once for one request: its text, its Document, and the Document printed (the printout
 * is what an entry's text is compared with, to know whether a save can write it back).
 */
class ScriptFile {
  readonly file: string;
  /** the file is deck.yaml (the script is the slides' own notes), not a meta.notes file */
  readonly inDeck: boolean;
  readonly src: string;
  readonly doc: Document;
  /** why no entry of the file can be written, when none can */
  readonly problem?: string;
  private readonly printed?: Document;
  private readonly printout?: string;

  constructor(file: string, inDeck: boolean) {
    this.file = file;
    this.inDeck = inDeck;
    this.src = readFileSync(file, "utf8");
    this.doc = parseDocument(this.src);
    if (this.doc.errors.length) {
      this.problem = `it is not valid YAML (${this.doc.errors[0]!.message.split("\n")[0]})`;
      return;
    }
    this.printout = this.doc.toString();
    this.printed = parseDocument(this.printout);
  }

  /** The slide's entry; `reason`: why an entry that is there cannot be written, as a clause after "the entry of <id>". */
  entry(id: string): Entry & { reason?: string } {
    const node = locate(this.doc, id, this.inDeck);
    if (node === undefined) {
      return { value: "", present: false, editable: false, why: `no entry for this slide in ${this.file} yet: its first draft goes into the file, and the page rewrites it from there` };
    }
    if (node === "other") return { value: "", present: true, editable: false, why: `its entry in ${this.file} is not text`, reason: "is not text" };
    const value = node.value as string;
    if (this.problem) return { value, present: true, editable: false, why: `${this.file} cannot be written here: ${this.problem}`, reason: this.problem };
    const again = locate(this.printed!, id, this.inDeck);
    const [a, b] = spanOf(node);
    const mine = this.src.slice(a, b);
    const printed = again === undefined || again === "other" ? undefined : this.printout!.slice(...spanOf(again));
    if (printed !== mine) {
      // a block that ends the file with no line break after it prints with one
      if (b === this.src.length && !this.src.endsWith("\n") && printed === `${mine}\n`) {
        const reason = "ends the file, and the file does not end with a newline";
        return { value, present: true, editable: false, why: `its entry in ${this.file} ${reason}: add one at its end, then reload the page`, reason };
      }
      const reason = "has an indentation or quoting of its own, which the page would not write back as it is";
      return { value, present: true, editable: false, why: `its entry in ${this.file} ${reason}: edit it in the file by hand`, reason };
    }
    return { value, present: true, editable: true };
  }

  /**
   * The file's text with the slide's entry set to `value`, everything else as it was; or why that cannot be done.
   * Call only for an editable entry.
   */
  withEntry(id: string, value: string): { text: string } | { why: string } {
    const node = locate(this.doc, id, this.inDeck) as Scalar;
    const [a, b] = spanOf(node);
    const want = withData(this.doc.toJS(), id, this.inDeck, value);
    const was = node.value;
    let out: string;
    try {
      node.value = value; // the node keeps its style (a |- block stays one; a value with a final line break prints as |)
      out = this.doc.toString();
    } finally {
      node.value = was;
    }
    const again = locate(parseDocument(out), id, this.inDeck);
    if (again === undefined || again === "other") return { why: "the printed file lost the entry" };
    const text = this.src.slice(0, a) + out.slice(...spanOf(again)) + this.src.slice(b);
    const check = parseDocument(text);
    if (check.errors.length) return { why: `the result would not be valid YAML (${check.errors[0]!.message.split("\n")[0]})` };
    const got = locate(check, id, this.inDeck);
    if (got === undefined || got === "other" || got.value !== value) return { why: "the result would not hold the new text exactly" };
    if (!Bun.deepEquals(check.toJS(), want, true)) return { why: "the result would change more than this slide's entry" };
    return { text };
  }
}

/** A script file's data (as toJS gives it) with the slide's entry set to `value`: all that a write may change. */
function withData(data: unknown, id: string, inDeck: boolean, value: string): unknown {
  const out = structuredClone(data) as Record<string, unknown>;
  if (!inDeck) {
    out[id] = value;
    return out;
  }
  for (const section of ["slides", "appendix"]) {
    const list = out[section];
    if (!Array.isArray(list)) continue;
    for (const item of list as Record<string, unknown>[]) {
      if (item && typeof item === "object" && item.id === id) {
        item.notes = value;
        return out;
      }
    }
  }
  return out;
}

/** Every editable entry: the page can write the file (what the "Rewrite done" action asks before it touches the header). */
function fileWhy(sf: ScriptFile, deck: LoadedDeck): string | undefined {
  if (sf.problem) return sf.problem;
  for (const s of deck.spec.slides) {
    const e = sf.entry(s.id);
    if (e.present && !e.editable) return `the entry of ${s.id} ${e.reason}`;
  }
  return undefined;
}

/**
 * `src` with the owner-rewrite line of its header (the lines above the first entry) set to `date`: the header's first
 * such line rewritten in place; else a new line right below the header's last comment line; else, with no comment
 * above the first entry, a new first line and an empty line after it. Nothing else changes.
 */
export function withOwnerRewrite(src: string, date: string): string {
  const lines = src.split("\n"); // a CRLF file keeps its \r at each line's end
  let lastComment = -1;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const t = raw.trim();
    // the header as ownerRewrite reads it, a leading "---" included
    if (!inHeader(t)) break;
    if (!t.startsWith("#")) continue;
    if (REWRITE.test(t)) {
      lines[i] = raw.slice(0, raw.indexOf("#")) + ownerRewriteLine(date) + (raw.endsWith("\r") ? "\r" : "");
      return lines.join("\n");
    }
    lastComment = i;
  }
  const cr = src.includes("\r\n") ? "\r" : "";
  if (lastComment >= 0) lines.splice(lastComment + 1, 0, ownerRewriteLine(date) + cr);
  else lines.splice(0, 0, ownerRewriteLine(date) + cr, cr);
  return lines.join("\n");
}

/** Today's date on this machine's clock, YYYY-MM-DD (the owner's day, not UTC's). */
export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---- what the page shows ------------------------------------------------------------------------------------------

/** One clip of a slide, with its audio when narrate has made it. */
export interface ClipRow {
  key: string;
  hold: number;
  cue?: string;
  /** the mp3 in the audio folder, served at voice/<file> */
  file?: string;
  duration?: number;
  /** the mp3 was voiced from other words than the script has now: narrate would not keep it */
  stale?: boolean;
}

/** One slide on the page. */
export interface Row {
  id: string;
  title: string;
  appendix: boolean;
  /** its script as the file has it ("" with no entry): the box's text, and the `before` of its next save */
  text: string;
  present: boolean;
  editable: boolean;
  why?: string;
  /** the slide's own notes, when the script is a second language's: the facts it carries */
  source?: string;
  /** its clips as the script parses today (none when it does not parse) */
  clips: ClipRow[];
  /** what the script check finds on the slide */
  findings: Finding[];
}

/** The whole page's data. */
export interface PageData {
  title: string;
  deck: string;
  scriptFile: string;
  /** the narration language: the boxes' lang */
  lang: string;
  /** the slides' own language: the lang of their own notes */
  slidesLang: string;
  /** what the script file's header records of the owner's rewrite */
  rewrite: { date?: string; text: string };
  /** why the page cannot record the rewrite in the file (the "Rewrite done" action is refused), when it cannot */
  rewriteRefused?: string;
  rows: Row[];
}

const titleOf = (s: SlideSpec) => s.title ?? (typeof s.params.text === "string" ? s.params.text : s.id);

function readManifest(audio: string): Manifest {
  try {
    const raw = JSON.parse(readFileSync(join(audio, "manifest.json"), "utf8")) as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Manifest) : {};
  } catch {
    return {};
  }
}

/** The manifest entry has its mp3 in the audio folder (a plain file name, no folder). */
const voiced = (m: Manifest[string] | undefined, audio: string): m is Manifest[string] =>
  !!m && typeof m.file === "string" && /^[^/\\]+\.mp3$/.test(m.file) && existsSync(join(audio, m.file));

/** A slide's clips from `text` (its script), or undefined when that does not parse. */
function clipsOf(s: SlideSpec, text: string, n: Narration): Clip[] | undefined {
  try {
    return clips({ [s.id]: text }, [s], n.lexicon);
  } catch {
    return undefined;
  }
}

/** The rows of `only` (default: every slide, in deck order), checked against the deck as it is on disk now. */
async function rowsOf(deck: LoadedDeck, n: Narration, sf: ScriptFile, only?: string[]): Promise<Row[]> {
  const pick = only ? deck.spec.slides.filter((s) => only.includes(s.id)) : deck.spec.slides;
  const check = await checkScript(deck, n, { slides: pick.map((s) => s.id) });
  const manifest = readManifest(n.audio);
  return pick.map((s): Row => {
    const e = sf.entry(s.id);
    const cs = e.present ? clipsOf(s, e.value, n) ?? [] : [];
    return {
      id: s.id, title: titleOf(s), appendix: s.appendix,
      text: e.value, present: e.present, editable: e.editable, ...(e.why === undefined ? {} : { why: e.why }),
      ...(n.parity ? { source: s.notes ?? "" } : {}),
      clips: cs.map((c) => {
        const m = manifest[c.key];
        return {
          key: c.key, hold: c.hold, ...(c.cue === undefined ? {} : { cue: c.cue }),
          ...(voiced(m, n.audio) ? { file: m.file, duration: m.duration, stale: m.sent !== sentHash(c.tts) } : {}),
        };
      }),
      findings: check.findings.filter((f) => f.slide === s.id),
    };
  });
}

async function pageData(deckPath: string): Promise<PageData> {
  const deck = await loadDeck(deckPath);
  const n = loadNarration(deck);
  const sf = new ScriptFile(n.scriptFile, !n.parity);
  const r = ownerRewrite(n.scriptFile);
  const why = fileWhy(sf, deck);
  return {
    title: deck.spec.meta.title, deck: deck.path, scriptFile: n.scriptFile, lang: n.lang, slidesLang: deck.spec.meta.lang,
    rewrite: r.date !== undefined ? { date: r.date, text: `owner-rewrite: ${r.date}` } : { text: `owner-rewrite: none yet (${rewriteMissing(r)})` },
    ...(why === undefined ? {} : { rewriteRefused: byHand(n.scriptFile, why) }),
    rows: await rowsOf(deck, n, sf),
  };
}

/** The refusal of the "Rewrite done" action on a file the page cannot write. */
const byHand = (file: string, why: string) =>
  `the page cannot write ${file} (${why}), so it does not record the rewrite there either: once the rewrite is done, add the line "${ownerRewriteLine("<YYYY-MM-DD>")}" to the header of ${file} by hand`;

// ---- the server ----------------------------------------------------------------------------------------------------

export interface ScriptEditOptions {
  /** the port on 127.0.0.1 (default SCRIPT_EDIT_PORT; 0: any free port) */
  port?: number;
  /** today's date as YYYY-MM-DD, for the "Rewrite done" action (default: localDate) */
  today?: () => string;
  /** one line per save, refusal and notice (default: none) */
  log?: (line: string) => void;
}

export interface ScriptEditing {
  /** http://localhost:<port>/: the page, to open in Chrome on this machine */
  url: string;
  port: number;
  stop(): Promise<void>;
}

/** A refusal, answered as JSON `{ error, ...extra }` with its status. */
class HttpError extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown>;
  /** the request's body was cut off unread: the connection is closed after the answer */
  readonly close: boolean;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}, close = false) {
    super(message);
    this.status = status;
    this.extra = extra;
    this.close = close;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * How much of a body that is refused (too big, or not ours) is still read and dropped, so that the connection, which
 * the client may reuse, carries its next request cleanly. A body past this is cut off and the connection closed.
 */
const DRAIN_MAX = 16 * MAX_BODY;

/**
 * Reads what is left of a request's body, keeping at most `keep` bytes. Returns the text when the whole body fit,
 * undefined when it did not; `cut` when it went past DRAIN_MAX and was not read to its end.
 */
async function readBody(req: Request, keep: number): Promise<{ text?: string; cut: boolean }> {
  if (!req.body || req.bodyUsed) return { text: "", cut: false };
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > DRAIN_MAX) {
        await reader.cancel().catch(() => undefined);
        return { cut: true };
      }
      if (size <= keep) parts.push(value);
    }
  } catch {
    return { cut: true }; // the client went away
  }
  return size <= keep ? { text: new TextDecoder().decode(Buffer.concat(parts)), cut: false } : { cut: false };
}

/** A clip's mp3 as narrate names it: no folder, no dot first. */
const MP3 = /^\/voice\/([A-Za-z0-9][A-Za-z0-9._-]*\.mp3)$/;

/**
 * Serves the script page of a narrated deck on 127.0.0.1 until stop(). Throws a DeckSpecError when the deck or its
 * narration settings do not load, and an Error when the port is taken.
 */
export async function scriptEdit(deckPath: string, o: ScriptEditOptions = {}): Promise<ScriptEditing> {
  const first = await loadDeck(deckPath);
  const n0 = loadNarration(first);
  const log = o.log ?? (() => undefined);
  for (const notice of n0.notices) log(notice);
  const deck = first.path;
  const audio = n0.audio; // as meta.narration stood when the page started
  const today = o.today ?? (() => localDate());
  const port = o.port ?? SCRIPT_EDIT_PORT;
  const hosts = new Set<string>();
  const origins = new Set<string>();

  /** Why a request that writes is not the page's own, or undefined when it is. */
  const foreign = (req: Request): [number, string] | undefined => {
    const origin = req.headers.get("origin");
    if (origin !== null && !origins.has(origin)) return [403, "forbidden: not this page's origin"];
    const site = req.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin" && site !== "none") return [403, "forbidden: not this page's origin"];
    const type = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/json") return [415, "the body must be application/json"];
    return undefined;
  };

  /** The JSON body of a write, checked against the page's own origin and the size cap. */
  const body = async (req: Request): Promise<Record<string, unknown>> => {
    const bad = foreign(req);
    if (bad) throw new HttpError(bad[0], bad[1]);
    const { text, cut } = Number(req.headers.get("content-length") ?? 0) > MAX_BODY ? { text: undefined, cut: false } : await readBody(req, MAX_BODY);
    if (text === undefined) throw new HttpError(413, `the body is over ${MAX_BODY} bytes`, {}, cut);
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      throw new HttpError(400, "the body is not JSON");
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "the body must be a JSON object");
    return v as Record<string, unknown>;
  };

  const loaded = async () => {
    try {
      const d = await loadDeck(deck);
      return { deck: d, n: loadNarration(d) };
    } catch (e) {
      throw new HttpError(500, `the deck does not load as it is on disk now: ${(e as Error).message}`);
    }
  };

  /** POST /save {slide, before, after}: that slide's script written back, or refused. */
  const save = async (req: Request): Promise<Response> => {
    const b = await body(req);
    if (typeof b.slide !== "string" || typeof b.before !== "string" || typeof b.after !== "string") {
      throw new HttpError(400, "the body must be { slide, before, after }, all text");
    }
    const id = b.slide;
    const after = b.after.replace(/\r\n?/g, "\n").trim();
    if (!after) throw new HttpError(400, "a slide's script cannot be emptied here: the deck needs some text in an entry it has");
    const { deck: d, n } = await loaded();
    const slide = d.spec.slides.find((s) => s.id === id);
    if (!slide) throw new HttpError(404, `no slide with the id ${id} in ${d.path}`);
    // From here to the write nothing awaits: what is compared is what is written over.
    const sf = new ScriptFile(n.scriptFile, !n.parity);
    const e = sf.entry(id);
    if (e.value !== b.before) {
      log(`refused a save of ${id}: its script changed in ${n.scriptFile} since the page read it`);
      throw new HttpError(409, `${id}: its script changed in ${n.scriptFile} since the page read it, and nothing was written`, { current: e.value });
    }
    if (!e.editable) throw new HttpError(422, `${id}: ${e.why}`);
    // the box's text with the line breaks the entry's value ends with (a `notes: |` block ends with one)
    const value = after + /\n*$/.exec(e.value)![0];
    // the slide had at least one clip voiced before this save: only then can a save leave clips stale
    const manifest = readManifest(n.audio);
    const hadClips = Object.keys(manifest).some((k) => k.startsWith(`${id}/`) && voiced(manifest[k], n.audio));
    let saved = false;
    if (after !== e.value.replace(/\r\n?/g, "\n").trim()) {
      const w = sf.withEntry(id, value);
      if ("why" in w) throw new HttpError(422, `${id}: not written, ${w.why}: edit that entry in ${n.scriptFile} by hand`);
      writeFileSync(n.scriptFile, w.text);
      saved = true;
      log(`saved ${id} into ${n.scriptFile}`);
    }
    const old = clipsOf(slide, e.value, n);
    const now = clipsOf(slide, value, n);
    const words = (cs?: Clip[]) => JSON.stringify(cs?.map((c) => [c.key, c.tts]));
    const changed = saved && hadClips && words(old) !== words(now);
    const fresh = await loaded();
    const [row] = await rowsOf(fresh.deck, fresh.n, new ScriptFile(fresh.n.scriptFile, !fresh.n.parity), [id]);
    return json(200, {
      saved, row,
      ...(changed
        ? { stale: `The words of ${id} changed, so its clips are now stale: voice the slide again (anim deck narrate ${d.path} --slide ${id}), then restart anim deck present if it is running.` }
        : {}),
    });
  };

  /** POST /rewrite-done {seen}: the owner-rewrite line of the script file's header set to today. */
  const rewriteDone = async (req: Request): Promise<Response> => {
    const b = await body(req);
    const seen = b.seen;
    if (!seen || typeof seen !== "object" || Array.isArray(seen) || Object.values(seen).some((v) => typeof v !== "string")) {
      throw new HttpError(400, "the body must be { seen: { <slide id>: <its script as the page shows it> } }");
    }
    const { deck: d, n } = await loaded();
    // starter text is not the owner's wording: no rewrite is recorded while a spoken line still holds a placeholder
    const left = (await checkScript(d, n)).findings.filter((f) => f.level === "error" && f.message.startsWith(PLACEHOLDER_LEFT));
    if (left.length) {
      const where = left.map((f) => `${f.slide} Hold ${f.hold}`).join(", ");
      log(`refused to record the rewrite: ${left.length} placeholder(s) left in ${n.scriptFile}`);
      throw new HttpError(422, `the script still holds ${left.length === 1 ? "a placeholder" : `${left.length} placeholders`} of the starter script (${where}), and nothing was written: write the words to say in ${left.length === 1 ? "its" : "their"} place, save, then record the rewrite`);
    }
    const sf = new ScriptFile(n.scriptFile, !n.parity);
    const why = fileWhy(sf, d);
    if (why !== undefined) throw new HttpError(422, byHand(n.scriptFile, why));
    const now: Record<string, string> = {};
    for (const s of d.spec.slides) {
      const e = sf.entry(s.id);
      if (e.present) now[s.id] = e.value;
    }
    if (!Bun.deepEquals(now, seen, true)) {
      log(`refused to record the rewrite: the script in ${n.scriptFile} changed since the page read it`);
      throw new HttpError(409, `the script in ${n.scriptFile} changed since the page read it, and nothing was written: reload the page, read the changes, then record the rewrite again`);
    }
    const date = today();
    const text = withOwnerRewrite(sf.src, date);
    const check = parseDocument(text);
    if (check.errors.length || !Bun.deepEquals(check.toJS(), sf.doc.toJS(), true)) throw new HttpError(422, byHand(n.scriptFile, "the header line would change its data"));
    if (text !== sf.src) writeFileSync(n.scriptFile, text);
    const r = ownerRewrite(n.scriptFile);
    if (r.date !== date) {
      writeFileSync(n.scriptFile, sf.src);
      throw new HttpError(500, byHand(n.scriptFile, "the line written was not read back"));
    }
    log(`recorded owner-rewrite ${date} in ${n.scriptFile}`);
    return json(200, { rewrite: { date, text: `owner-rewrite: ${date}` } });
  };

  const answer = async (req: Request): Promise<Response> => {
    if (!hosts.has(req.headers.get("host") ?? "")) return new Response("forbidden", { status: 403 });
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url).pathname);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    const read = req.method === "GET" || req.method === "HEAD";
    try {
      if (path === "/save" || path === "/rewrite-done") {
        if (req.method !== "POST") return new Response("only POST", { status: 405 });
        return path === "/save" ? await save(req) : await rewriteDone(req);
      }
      if (!read) return new Response("only GET and HEAD", { status: 405 });
      if (path === "/") {
        let html: string;
        try {
          html = pageHtml(await pageData(deck));
        } catch (e) {
          html = errorHtml((e as Error).message);
        }
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
      const m = MP3.exec(path);
      if (m) {
        const f = Bun.file(join(audio, m[1]!));
        if (!(await f.exists())) return new Response("no such clip", { status: 404 });
        return new Response(f, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-cache" } });
      }
      return new Response("not found", { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) {
        const res = json(e.status, { error: e.message, ...e.extra });
        if (e.close) res.headers.set("Connection", "close");
        return res;
      }
      return json(500, { error: (e as Error).message });
    }
  };

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      async fetch(req) {
        const res = await answer(req);
        // A request refused before its body was read (too big, or not ours) may still be sending it, and its client
        // may send the next request on the same connection: the body is read to its end and dropped first, or, past
        // DRAIN_MAX, cut off with the connection closed.
        if (req.body && !req.bodyUsed && (await readBody(req, 0)).cut) res.headers.set("Connection", "close");
        return res;
      },
    });
  } catch (e) {
    throw new Error(`cannot listen on 127.0.0.1:${port} (${e instanceof Error ? e.message : String(e)}): is the script page open already? Give another --port`);
  }
  for (const h of ["localhost", "127.0.0.1"]) {
    hosts.add(`${h}:${server.port}`);
    origins.add(`http://${h}:${server.port}`);
  }
  return { url: `http://localhost:${server.port}/`, port: server.port!, stop: () => server.stop(true) };
}

// ---- the page ------------------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const STYLE = `:root{color-scheme:light dark;--bg:#f7f7f5;--card:#fff;--fg:#1b1b1b;--dim:#666;--rule:#d9d9d4;--accent:#b85c00;--ok:#2f7d4a;--bad:#b3261e;--box:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--card:#1d1d1d;--fg:#e9e9e6;--dim:#a0a0a0;--rule:#333;--accent:#f0a040;--ok:#6fcf8f;--bad:#ff8a80;--box:#111}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,"Noto Sans Thai","Leelawadee UI",sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--card);border-bottom:1px solid var(--rule);padding:10px 16px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}
header h1{font-size:18px;margin:0}
header .grow{flex:1}
#rewrite-state{font-size:14px;color:var(--dim)}
main{max-width:1200px;margin:0 auto;padding:16px 16px 96px}
.help{color:var(--dim);font-size:14px;margin:0 0 16px}
code{font:13px ui-monospace,monospace}
.slide{background:var(--card);border:1px solid var(--rule);border-left:4px solid var(--rule);border-radius:8px;padding:12px 16px;margin:12px 0}
.slide.changed{border-left-color:var(--accent)}
.slide h2{font-size:16px;margin:0 0 8px}
.slide h2 .id{font:600 13px ui-monospace,monospace;color:var(--dim);margin-right:8px}
.badge{font-size:12px;color:var(--dim);border:1px solid var(--rule);border-radius:4px;padding:0 6px;margin-left:8px}
.cols{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:16px}
.cols.one{grid-template-columns:minmax(0,1fr)}
@media (max-width:820px){.cols{grid-template-columns:minmax(0,1fr)}}
textarea{width:100%;min-height:8em;background:var(--box);color:var(--fg);border:1px solid var(--rule);border-radius:6px;padding:8px 10px;font:inherit;resize:vertical}
textarea[readonly]{opacity:.75}
.source pre,.conflict pre{white-space:pre-wrap;font:inherit;font-size:14px;margin:4px 0;padding:8px 10px;border:1px dashed var(--rule);border-radius:6px}
.source h3{font-size:13px;color:var(--dim);margin:0;font-weight:600}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}
button{font:inherit;font-size:14px;color:var(--fg);background:transparent;border:1px solid var(--rule);border-radius:6px;padding:4px 12px;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button:disabled{opacity:.45;cursor:default}
.status{font-size:14px;color:var(--dim)}
.stale,.why{font-size:14px;color:var(--accent);margin:4px 0}
.conflict{border:1px solid var(--bad);border-radius:6px;padding:8px 10px;margin:6px 0}
.findings{margin:4px 0;padding-left:20px;font-size:14px}
.findings .error{color:var(--bad)}
.findings .warning{color:var(--accent)}
.clips{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--dim)}
.clips>div{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}
.clips audio{height:30px;flex:1 1 260px;max-width:420px}
code,.stale,.why{overflow-wrap:anywhere}
#confirm{flex-basis:100%;font-size:14px}`;

/**
 * The page's own script (plain JS, run as the page loads). It builds one section per row of #script-data with DOM
 * calls only (no markup from the data). Drafts not yet saved stay in localStorage, keyed by the script file and the
 * slide, and come back only while the file's text is still the one they were written against.
 */
export const PAGE_SCRIPT = String.raw`(() => {
"use strict";
const DATA = JSON.parse(document.getElementById("script-data").textContent);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const clock = () => new Date().toTimeString().slice(0, 8);
let store = null;
try { store = window.localStorage; } catch (e) { store = null; }
const draftKey = (id) => "deck-script-edit:" + DATA.scriptFile + ":" + id;
const readDraft = (row) => {
  try {
    const d = JSON.parse(store.getItem(draftKey(row.id)) || "null");
    return d && d.before === row.text && typeof d.after === "string" ? d.after : null;
  } catch (e) { return null; }
};
const writeDraft = (row, after) => {
  try {
    if (after === null || after === row.text) store.removeItem(draftKey(row.id));
    else store.setItem(draftKey(row.id), JSON.stringify({ before: row.text, after: after }));
  } catch (e) { /* no storage: drafts live only in the page */ }
};
const post = async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let b = {};
  try { b = await r.json(); } catch (e) { b = { error: "HTTP " + r.status }; }
  return { status: r.status, ok: r.ok, body: b };
};

const list = document.getElementById("list");
const unsavedEl = document.getElementById("unsaved");
const rewriteState = document.getElementById("rewrite-state");
const rewriteBtn = document.getElementById("rewrite");
const confirmBox = document.getElementById("confirm");
const slides = new Map();

function drawRewrite() { rewriteState.textContent = DATA.rewrite.text; }

function refreshAll() {
  let n = 0, busy = false;
  for (const s of slides.values()) { if (s.ta.value !== s.row.text) n++; if (s.busy) busy = true; }
  unsavedEl.textContent = n ? n + (n === 1 ? " slide" : " slides") + " not saved" : "all saved";
  rewriteBtn.disabled = n > 0 || busy;
  rewriteBtn.title = n ? "Save every slide first" : "";
}

function refresh(s) {
  const changed = s.ta.value !== s.row.text;
  s.el.classList.toggle("changed", changed);
  s.save.disabled = !changed || !s.row.editable || s.busy;
  s.revert.hidden = !changed;
  refreshAll();
}

function drawFindings(s) {
  s.findings.replaceChildren();
  for (const f of s.row.findings) {
    const li = el("li", f.level, f.level + ": " + (f.hold === undefined ? "" : "Hold " + f.hold + ": ") + f.message);
    s.findings.append(li);
  }
}

function drawClips(s) {
  s.clips.replaceChildren();
  for (const c of s.row.clips) {
    if (!c.file) continue;
    const line = el("div");
    line.append(el("span", "", c.key + (c.cue ? " (waits for: " + c.cue + ")" : "") + (c.stale ? " · voiced from other words than the box has: stale until the slide is voiced again" : "")));
    const a = el("audio"); a.controls = true; a.preload = "none"; a.src = "voice/" + c.file;
    a.addEventListener("play", () => { for (const o of document.querySelectorAll("audio")) if (o !== a) o.pause(); });
    line.append(a);
    s.clips.append(line);
  }
}

function showConflict(s, current) {
  s.conflict.hidden = false;
  s.conflict.replaceChildren(el("p", "", "Not saved: this slide's script changed in the file since the page read it. The file has now:"), el("pre", "", current));
  s.conflict.lastChild.lang = DATA.lang;
  const take = el("button", "take", "Put the file's text in the box");
  const keep = el("button", "keep", "Keep my text");
  take.onclick = () => {
    const mine = s.ta.value;
    s.row.text = current;
    s.ta.value = current;
    writeDraft(s.row, null);
    s.conflict.replaceChildren(el("p", "", "Your text as it was, to copy back what you need:"), el("pre", "", mine));
    s.conflict.lastChild.lang = DATA.lang;
    s.status.textContent = "The box has the file's text now.";
    refresh(s);
  };
  keep.onclick = () => {
    s.row.text = current;
    s.conflict.hidden = true;
    writeDraft(s.row, s.ta.value);
    s.status.textContent = "Your text stays in the box: Save now writes it over the file's text.";
    refresh(s);
  };
  const bar = el("div", "bar"); bar.append(take, keep);
  s.conflict.append(bar);
}

async function save(s) {
  s.busy = true; refresh(s);
  s.status.textContent = "Saving…";
  let r;
  try { r = await post("save", { slide: s.row.id, before: s.row.text, after: s.ta.value }); }
  catch (e) { s.busy = false; s.status.textContent = "Not saved: " + e.message; refresh(s); return; }
  s.busy = false;
  if (r.ok) {
    s.row = r.body.row;
    s.ta.value = s.row.text;
    writeDraft(s.row, null);
    s.conflict.hidden = true;
    drawFindings(s); drawClips(s);
    const errors = s.row.findings.filter((f) => f.level === "error").length;
    s.status.textContent = (r.body.saved ? "Saved at " + clock() + "." : "Nothing changed, nothing written.") + (errors ? " The script check finds " + errors + (errors === 1 ? " error" : " errors") + " here (below)." : "");
    s.stale.textContent = r.body.stale || "";
    s.stale.hidden = !r.body.stale;
  } else if (r.status === 409) {
    showConflict(s, typeof r.body.current === "string" ? r.body.current : "");
    s.status.textContent = "";
  } else {
    s.status.textContent = "Not saved: " + (r.body.error || "HTTP " + r.status);
  }
  refresh(s);
}

for (const row of DATA.rows) {
  const s = { row: row, busy: false };
  s.el = el("section", "slide"); s.el.id = "slide-" + row.id; s.el.dataset.slide = row.id;
  const h = el("h2"); h.append(el("span", "id", row.id), row.title);
  if (row.appendix) h.append(el("span", "badge", "appendix"));
  const cols = el("div", row.source === undefined ? "cols one" : "cols");
  const main = el("div", "main");
  if (!row.editable) main.append(el("p", "why", "Read-only here: " + row.why));
  s.ta = el("textarea"); s.ta.lang = DATA.lang; s.ta.spellcheck = false; s.ta.readOnly = !row.editable;
  s.ta.value = (row.editable ? readDraft(row) : null) ?? row.text;
  s.ta.rows = Math.min(24, Math.max(6, s.ta.value.split("\n").length + 1));
  const bar = el("div", "bar");
  s.save = el("button", "primary save", "Save");
  s.revert = el("button", "revert", "Back to the file's text");
  s.status = el("span", "status");
  bar.append(s.save, s.revert, s.status);
  s.stale = el("p", "stale"); s.stale.hidden = true;
  s.conflict = el("div", "conflict"); s.conflict.hidden = true;
  s.findings = el("ul", "findings");
  s.clips = el("div", "clips");
  main.append(s.ta, bar, s.stale, s.conflict, s.findings, s.clips);
  cols.append(main);
  if (row.source !== undefined) {
    const aside = el("aside", "source");
    const pre = el("pre", "", row.source); pre.lang = DATA.slidesLang;
    aside.append(el("h3", "", "The slide's own notes: the facts to carry"), pre);
    cols.append(aside);
  }
  s.el.append(h, cols);
  list.append(s.el);
  s.ta.addEventListener("input", () => { writeDraft(s.row, s.ta.value); s.status.textContent = ""; refresh(s); });
  s.save.onclick = () => save(s);
  s.revert.onclick = () => { s.ta.value = s.row.text; writeDraft(s.row, null); refresh(s); };
  slides.set(row.id, s);
  drawFindings(s); drawClips(s); refresh(s);
}

drawRewrite();
refreshAll();
rewriteBtn.onclick = () => {
  confirmBox.hidden = false;
  if (DATA.rewriteRefused) {
    confirmBox.replaceChildren(el("span", "", "Not recorded here: " + DATA.rewriteRefused + "."));
    return;
  }
  confirmBox.replaceChildren(el("span", "", "This records today as the day the owner's rewrite of the script was done, in the header of " + DATA.scriptFile + ". After it, narrate may make real audio. "));
  const yes = el("button", "primary", "Record it");
  const no = el("button", "", "Cancel");
  no.onclick = () => { confirmBox.hidden = true; };
  yes.onclick = async () => {
    yes.disabled = true;
    const seen = {};
    for (const s of slides.values()) if (s.row.present) seen[s.row.id] = s.row.text;
    let r;
    try { r = await post("rewrite-done", { seen: seen }); }
    catch (e) { confirmBox.replaceChildren(el("span", "", "Not recorded: " + e.message)); return; }
    if (r.ok) { DATA.rewrite = r.body.rewrite; drawRewrite(); confirmBox.replaceChildren(el("span", "", "Recorded: " + r.body.rewrite.text + ".")); }
    else confirmBox.replaceChildren(el("span", "", "Not recorded: " + (r.body.error || "HTTP " + r.status)));
  };
  confirmBox.append(yes, no);
};
window.addEventListener("beforeunload", (e) => { for (const s of slides.values()) if (s.ta.value !== s.row.text) { e.preventDefault(); return; } });
})();`;

/** The page: the data as JSON in a script element (every "<" escaped), the page script after it. */
export function pageHtml(data: PageData): string {
  const inline = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Script: ${esc(data.title)}</title>
<style>
${STYLE}
</style></head><body>
<header><h1>Script: ${esc(data.title)}</h1><span id="rewrite-state"></span><span class="grow"></span><span id="unsaved" class="status"></span><button id="rewrite">Rewrite done…</button><div id="confirm" hidden></div></header>
<main>
<p class="help">Each box is one slide's whole script as it stands in <code>${esc(data.scriptFile)}</code>: its <code>Hold N</code> paragraphs, the <code>[tags]</code> that open each spoken line, stage and cue lines in round brackets, and the paragraphs about the whole slide. Rewrite it in your own words and press Save under the box: that slide's text is written into the file at once, and nothing else in the file changes. A box not saved yet stays as a draft in this browser. Nothing on this page makes audio. When the whole rewrite is done, press <b>Rewrite done</b> at the top: that, and nothing else here, records the day in the file's header, which a narration with a real voice waits for.</p>
<div id="list"></div>
</main>
<script type="application/json" id="script-data">${inline}</script>
<script>
${PAGE_SCRIPT}
</script>
</body></html>
`;
}

/** The page when the deck does not load: the message, and to reload once it is fixed. */
function errorHtml(message: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Script: the deck does not load</title>
<style>
${STYLE}
</style></head><body><main><h1>The deck does not load as it is on disk now</h1><pre>${esc(message)}</pre><p class="help">Fix the file it names, then reload this page.</p></main></body></html>
`;
}
