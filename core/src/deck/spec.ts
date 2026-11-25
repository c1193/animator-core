// deck.yaml loader: validates a live deck and returns it with every file path made absolute.
// Node code. Every error is a DeckSpecError whose message starts with "deck.yaml: " and names the slide and field.
import { dirname, extname, resolve } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { parse } from "yaml";
import type { Mark } from "./runtime/types.ts";

export const LAYOUT_NAMES = ["title", "statement", "bullets", "table", "columns", "stats", "figure", "timeline", "agenda", "end", "video"] as const;
export type LayoutName = (typeof LAYOUT_NAMES)[number];
export interface SlideSpec {
  id: string;
  layout?: LayoutName;
  scene?: string;                 // absolute path after loading
  title?: string; tag?: string; notes?: string;
  /** the slide's notes in each second language (meta.notes) it has an entry in, by language */
  notesAlt?: Record<string, string>;
  /** one short line the page frame draws above the footer (at most 140 characters) */
  footnote?: string;
  transition: "swap" | "cut";     // default "swap"
  budget?: number;
  chrome: boolean;                // default true; default false for layout title and end; always false for a video with frame: bleed
  appendix: boolean;
  /** an art column beside the text (ART_LAYOUTS only); src or scene is absolute after loading */
  art?: ArtSpec;
  /**
   * layout fields (everything that is not a common field), or the scene's `params`. A video slide's `marks` is
   * always a list after loading: a marks file is read and checked by the loader.
   */
  params: Record<string, unknown>;
}
/**
 * A column of illustration beside a classic slide's text: a still picture (`src`) or a small scene module
 * (`scene`, exporting mount(root, ctx)), exactly one of them. `size` is its share of the content width.
 */
export interface ArtSpec { src?: string; scene?: string; side: "right" | "left"; size: number }
/**
 * meta.narration: the deck is narrated, in `lang`. Paths are absolute after loading. The script is the notes in
 * `lang`: the meta.notes file of that language, or the slides' own notes when `lang` is meta.lang.
 * narration/config.ts turns this into the settings the tools use (defaults, the voice read and checked).
 */
export interface NarrationSpec {
  /** meta.lang, or a language of meta.notes */
  lang: string;
  /** a voice file (yaml) or an inline voice mapping, checked by narration/config.ts; absent: the fake voice */
  voice?: string | Record<string, unknown>;
  /** the pronunciation lexicon (yaml, whole words); never the video pipeline's lexicon.yaml */
  lexicon?: string;
  /** the deck's script-checker rules (yaml) */
  rules?: string;
  /** the folder of the clips, their manifest and the listen page; it may not exist yet */
  audio?: string;
  /** loudness (LUFS), peak (dBFS) and lead-in silence (s) of each clip */
  processing?: { lufs?: number; peak?: number; head?: number };
  /** speech rate for timing a script before audio exists, in spoken characters per second */
  charsPerSec?: number;
  /** the port a presenting server listens on */
  port?: number;
}
export interface DeckSpec {
  /**
   * notes: a second language's notes file (absolute after loading), by language. runtime: the deck's own browser
   * module (absolute), bundled with the deck and never imported in Bun; its attach(h, data) runs once the deck has started.
   */
  meta: {
    title: string; aspect: "16:9"; lang: string; theme?: string; brand?: { logo?: string; footer?: string }; notes?: Record<string, string>;
    runtime?: string; narration?: NarrationSpec;
  };
  slides: SlideSpec[];            // main then appendix
}
export interface LoadedDeck { spec: DeckSpec; path: string; dir: string }
/** File-valued layout fields, as paths into params ("src", "items[].icon"). The loader makes them absolute. */
export const LAYOUT_FILES: Record<LayoutName, string[]> = {
  title: [], statement: [], bullets: ["items[].icon"], table: [], columns: ["items[].icon"], stats: ["items[].icon"], figure: ["src"],
  timeline: ["phases[].icon"], agenda: ["items[].icon"], end: [], video: ["src", "intro.icon"],
};
/**
 * Layout fields that hold text which is never drawn by itself: a `mark` is a phrase of its item's text. The text
 * collection (text.ts) leaves them out.
 */
export const LAYOUT_MARKS: Partial<Record<LayoutName, string[]>> = { statement: ["mark"], bullets: ["items[].mark"] };
/** The classic layouts with one text column, which take an `art` column beside it. */
export const ART_LAYOUTS: LayoutName[] = ["title", "statement", "bullets", "stats", "agenda", "end"];
/** What an `icon` or an `art.src` may be: an .svg is inlined and drawn in its own colours, the rest are pictures. */
export const PICTURE_EXTS = [".svg", ".png", ".webp", ".jpg", ".jpeg"];
/** `art` defaults and the range of `size` (a share of the content width). */
export const ART_DEFAULTS = { side: "right", size: 0.36, min: 0.25, max: 0.5 } as const;
/**
 * The longest footnote, in characters (code points): a loose cap, not a fit. At --fs-deck-small across the content
 * width, 140 Thai characters fit one line, but English text wraps from about 135; a wrapped footnote runs onto the
 * footer and `anim deck check` reports it (text-overflow, overlap).
 */
const FOOTNOTE_MAX = 140;
export class DeckSpecError extends Error {
  override name = "DeckSpecError";
}

function fail(msg: string): never {
  throw new DeckSpecError(`deck.yaml: ${msg}`);
}

type Rec = Record<string, unknown>;
type Bad = (msg: string) => never;
/** Checks one value; `at` names it in messages (for example `rows[2]`). */
type Check = (v: unknown, at: string, bad: Bad) => void;

const isObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const show = (v: unknown): string => JSON.stringify(v) ?? String(v);
const absent = (v: unknown): boolean => v === undefined || v === null;
/** False for any stat failure: throwIfNoEntry only covers ENOENT, and ENOTDIR or EACCES would escape as raw errors. */
const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const text: Check = (v, at, bad) => {
  if (typeof v === "string" && v.trim() !== "") return;
  if (absent(v)) bad(`${at} is required`);
  if (typeof v === "number" || typeof v === "boolean") bad(`${at} must be text, got ${v}: quote it ("${v}")`);
  bad(`${at} must be a non-empty string, got ${show(v)}`);
};
/** Text of at most `max` characters. */
const shortText = (max: number): Check => (v, at, bad) => {
  text(v, at, bad);
  const n = [...(v as string)].length;
  if (n > max) bad(`${at} must be at most ${max} characters, got ${n}`);
};
const number = (ok: (n: number) => boolean, what: string): Check => (v, at, bad) => {
  if (!isNum(v) || !ok(v)) bad(`${at} must be ${what}, got ${show(v)}`);
};
const nonNeg = number((n) => n >= 0, "a number >= 0");
const positive = number((n) => n > 0, "a number > 0");
const whole = number((n) => Number.isInteger(n) && n >= 0, "a whole number >= 0");
const bool: Check = (v, at, bad) => {
  if (typeof v !== "boolean") bad(`${at} must be true or false, got ${show(v)}`);
};
const oneOf = (...vals: string[]): Check => (v, at, bad) => {
  if (!vals.includes(v as string)) bad(`${at} must be ${vals.join(" | ")}, got ${show(v)}`);
};
const list = (item: Check, min = 1, max = Infinity): Check => (v, at, bad) => {
  if (!Array.isArray(v)) bad(`${at} must be a list, got ${show(v)}`);
  const n = (v as unknown[]).length;
  const want = max === Infinity ? `at least ${min} item${min === 1 ? "" : "s"}` : `${min} to ${max} items`;
  if (n < min || n > max) bad(`${at} needs ${want}, got ${n}`);
  (v as unknown[]).forEach((x, i) => item(x, `${at}[${i}]`, bad));
};

/** Rejects keys outside `allowed`. `at` is the mapping's own path ("" at slide level). */
function unknownKeys(o: Rec, allowed: string[], at: string, bad: Bad, hint = `allowed: ${allowed.join(", ")}`): void {
  const k = Object.keys(o).find((key) => !allowed.includes(key));
  if (k !== undefined) bad(`${at ? `${at}: ` : ""}unknown field "${k}" (${hint})`);
}
/** Required fields must be present; an optional field left empty (YAML null) counts as absent and is removed. */
function fields(o: Rec, req: Record<string, Check>, opt: Record<string, Check>, at: string, bad: Bad): void {
  const path = (k: string) => (at ? `${at}.${k}` : k);
  for (const [k, check] of Object.entries(req)) {
    if (absent(o[k])) bad(`${path(k)} is required`);
    check(o[k], path(k), bad);
  }
  for (const [k, check] of Object.entries(opt)) {
    if (o[k] === null) delete o[k];
    else if (o[k] !== undefined) check(o[k], path(k), bad);
  }
}
const obj = (req: Record<string, Check>, opt: Record<string, Check> = {}): Check => (v, at, bad) => {
  if (!isObj(v)) bad(`${at} must be a mapping with ${Object.keys(req).join(", ")}, got ${show(v)}`);
  unknownKeys(v as Rec, [...Object.keys(req), ...Object.keys(opt)], at, bad);
  fields(v as Rec, req, opt, at, bad);
};

const bullet: Check = (v, at, bad) => {
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return text(v, at, bad);
  if (!isObj(v)) bad(`${at} must be text or { text, sub }, got ${show(v)}`);
  obj({ text }, { sub: list(text), icon: text, mark: text })(v, at, bad);
};
/** A `mark` must be a phrase of the text it marks, character for character. */
function markIn(mark: unknown, of: unknown, at: string, bad: Bad): void {
  if (typeof mark === "string" && typeof of === "string" && !of.includes(mark)) {
    bad(`${at}: the phrase ${show(mark)} is not in the text it marks (${show(of)}); a mark is an exact phrase of that text`);
  }
}
/** A table cell: text, or "" for an empty cell. */
const cell: Check = (v, at, bad) => {
  if (v !== "") text(v, at, bad);
};
const textOrNumber: Check = (v, at, bad) => {
  if (!isNum(v)) text(v, at, bad);
};
/** A video slide's `marks`: a list, or a path to a .json file holding one (loadMarks reads it). */
const marks: Check = (v, at, bad) => {
  if (!Array.isArray(v) && !(typeof v === "string" && /\.json$/i.test(v.trim()))) {
    bad(`${at} must be a list of marks or a path to a .json file, got ${show(v)}`);
  }
};
/** The fastest a video slide may play a stretch of its clip (`rate`, exclusive of 0). */
export const MARK_RATE_MAX = 4;
const MARK_KEYS = ["t", "hold", "spot", "caption", "rate"];
const spotBox = obj({ x: nonNeg, y: nonNeg, w: positive, h: positive });
/**
 * The frame a mark's `t` lands on: the build encodes every clip at 30 fps and moves each mark to its frame,
 * round(t × 30 − 0.5) (media.ts snapMarks). Frame 0 is every t below 1/30 s, the recorder's 0.016667 included.
 */
const markFrame = (t: number) => Math.round(t * 30 - 0.5);

/**
 * The rules of a marks list that need no clip: each mark's shape, `t` >= 0 and in order (equal times are allowed),
 * `rate` in (0, MARK_RATE_MAX]. `spot: null` and `caption: null` are kept (they turn the spot or the caption off,
 * where an absent field leaves it as it is); an empty `hold` or `rate` counts as absent and is removed. The rules
 * that need the clip (`t` within it, the spot inside the source frame) are checked by the build (media.ts).
 */
export function checkMarks(v: unknown, bad: (msg: string) => never): Mark[] {
  if (!Array.isArray(v)) bad(`marks must be a list of marks, got ${show(v)}`);
  const list = v as unknown[];
  list.forEach((m, i) => {
    const at = `marks[${i}]`;
    if (!isObj(m)) bad(`${at} must be a mapping with t (and hold, spot, caption, rate), got ${show(m)}`);
    const o = m as Rec;
    unknownKeys(o, MARK_KEYS, at, bad);
    if (absent(o.t)) bad(`${at}.t is required`);
    nonNeg(o.t, `${at}.t`, bad);
    for (const k of ["hold", "rate"]) if (o[k] === null) delete o[k];
    if (o.hold !== undefined) bool(o.hold, `${at}.hold`, bad);
    if (o.spot !== undefined && o.spot !== null) spotBox(o.spot, `${at}.spot`, bad);
    if (o.caption !== undefined && o.caption !== null) text(o.caption, `${at}.caption`, bad);
    if (o.rate !== undefined) number((n) => n > 0 && n <= MARK_RATE_MAX, `a playback rate above 0 and at most ${MARK_RATE_MAX}`)(o.rate, `${at}.rate`, bad);
    const prev = i > 0 ? ((list[i - 1] as Rec).t as number) : 0;
    if (i > 0 && (o.t as number) < prev) bad(`${at}.t must not be before marks[${i - 1}].t (${o.t} < ${prev})`);
  });
  return list as Mark[];
}

/** A video slide's marks as a list: given inline, or read from the .json file it names (relative to the deck folder). */
function loadMarks(v: unknown, dir: string, bad: Bad): Mark[] {
  if (typeof v !== "string") return checkMarks(v, bad);
  const file = resolve(dir, v.trim());
  if (!isFile(file)) bad(`marks: file not found: ${file}`);
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (e) {
    bad(`marks: cannot read ${file}: ${(e as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (e) {
    bad(`marks: ${file} is not valid JSON: ${(e as Error).message}`);
  }
  return checkMarks(parsed, (msg) => bad(`${msg} (in ${file})`));
}

interface LayoutDef {
  req: Record<string, Check>;
  opt: Record<string, Check>;
  /** rules across fields, once every field has its shape */
  rules?: (p: Rec, bad: Bad) => void;
}
const BUILD = oneOf("all", "each");
type Phase = { from?: number; to?: number };

const LAYOUTS: Record<LayoutName, LayoutDef> = {
  title: { req: {}, opt: { subtitle: text, kicker: text } },
  statement: {
    req: { text },
    opt: { sub: text, mark: text },
    rules(p, bad) {
      markIn(p.mark, p.text, "mark", bad);
    },
  },
  bullets: {
    req: { items: list(bullet, 1, 8) },
    opt: { build: BUILD },
    rules(p, bad) {
      (p.items as unknown[]).forEach((it, i) => {
        if (isObj(it)) markIn(it.mark, it.text, `items[${i}].mark`, bad);
      });
    },
  },
  table: {
    req: { columns: list(text, 2, 6), rows: list(list(cell, 0)) },
    opt: { build: oneOf("all", "rows"), emphasis: whole, widths: list(positive) },
    rules(p, bad) {
      const n = (p.columns as string[]).length;
      (p.rows as string[][]).forEach((row, i) => {
        if (row.length !== n) bad(`rows[${i}] has ${row.length} cells, columns has ${n}`);
      });
      if (p.emphasis !== undefined && (p.emphasis as number) >= n) bad(`emphasis must be a column index from 0 to ${n - 1}, got ${p.emphasis}`);
      if (p.widths !== undefined && (p.widths as number[]).length !== n) bad(`widths has ${(p.widths as number[]).length} entries, columns has ${n}`);
    },
  },
  columns: {
    req: { items: list(obj({ heading: text }, { text, points: list(text), icon: text }), 2, 4) },
    opt: { build: BUILD, arrows: bool },
  },
  stats: {
    req: { items: list(obj({ value: textOrNumber, label: text }, { prefix: text, suffix: text, decimals: whole, note: text, icon: text }), 1, 4) },
    opt: { build: BUILD },
  },
  figure: {
    req: { src: text },
    opt: { caption: text, spots: list(obj({ x: nonNeg, y: nonNeg, w: positive, h: positive }, { label: text })) },
  },
  timeline: {
    req: { phases: list(obj({ label: text }, { from: nonNeg, to: nonNeg, note: text, icon: text }), 2, 8) },
    opt: { total: positive, unit: text, milestones: list(obj({ label: text, at: nonNeg })), build: BUILD },
    rules(p, bad) {
      const phases = p.phases as Phase[];
      const total = p.total as number | undefined;
      if (phases.some((ph) => ph.from !== undefined || ph.to !== undefined)) {
        if (total === undefined) bad("total is required when a phase has from or to");
        phases.forEach(({ from, to }, i) => {
          if (from === undefined || to === undefined) return bad(`phases[${i}] needs from and to (once one phase has them, every phase does)`);
          if (!(from < to && to <= total!)) bad(`phases[${i}] needs from < to <= total (${total}), got from ${from}, to ${to}`);
        });
      }
      if (p.milestones !== undefined) {
        if (total === undefined) bad("milestones need total (at is a point on its scale)");
        (p.milestones as { at: number }[]).forEach((m, i) => {
          if (m.at > total!) bad(`milestones[${i}].at must be at most total (${total}), got ${m.at}`);
        });
      }
    },
  },
  agenda: {
    req: { items: list(obj({ label: text }, { tag: text, minutes: positive, icon: text }), 2, 12) },
    opt: { current: number((n) => Number.isInteger(n) && n >= 1, "an item number from 1") },
    rules(p, bad) {
      const n = (p.items as unknown[]).length;
      if (p.current !== undefined && (p.current as number) > n) bad(`current must be an item number from 1 to ${n}, got ${p.current}`);
    },
  },
  end: { req: {}, opt: { lines: list(text) } },
  video: {
    req: { src: text, marks },
    opt: {
      from: nonNeg, to: positive, frame: oneOf("plain", "browser", "bleed"), url: text, captionAt: oneOf("bottom", "top"),
      intro: obj({ title: text }, { kicker: text, sub: text, icon: text }),
    },
    rules(p, bad) {
      if (p.from !== undefined && p.to !== undefined && !((p.from as number) < (p.to as number))) bad(`from must be before to, got from ${p.from}, to ${p.to}`);
      const frame = (p.frame as string | undefined) ?? "plain";
      if (p.captionAt !== undefined && frame !== "bleed") {
        bad(`captionAt is for frame: bleed, where the caption sits over the clip; on frame: ${frame} it has its own room under the clip: remove captionAt`);
      }
      // the card is only ever seen while the clip waits on its first frame
      if (p.intro !== undefined && !(p.marks as Mark[]).some((m) => m.hold === true && markFrame(m.t) <= 0)) {
        bad("intro needs a hold on the clip's first frame (a mark { t: 0, hold: true }): the card is shown while the clip waits there");
      }
    },
  },
};
/** Layouts whose `title` (a common field) is required. */
const TITLED: LayoutName[] = ["title", "end"];

const COMMON: Record<string, Check> = {
  title: text, tag: text, notes: text, footnote: shortText(FOOTNOTE_MAX), transition: oneOf("swap", "cut"), budget: positive, chrome: bool,
};
const COMMON_KEYS = ["id", ...Object.keys(COMMON)];

/**
 * Calls `fn` for each value at `path` inside `node`, with its path for messages. A segment ending in `[]`
 * ("items[].icon") is a list whose items hold the rest of the path. Also used by the build (media.ts).
 */
export function eachAt(node: unknown, path: string, at: string, fn: (holder: Rec, key: string, at: string) => void): void {
  const [head, ...rest] = path.split(".");
  if (!isObj(node)) return;
  const many = head.endsWith("[]");
  const key = many ? head.slice(0, -2) : head;
  const here = at ? `${at}.${key}` : key;
  const v = node[key];
  if (v === undefined) return;
  if (!rest.length) return fn(node, key, here);
  if (!many) return eachAt(v, rest.join("."), here, fn);
  if (Array.isArray(v)) v.forEach((x, i) => eachAt(x, rest.join("."), `${here}[${i}]`, fn));
}

function loadSlide(raw: unknown, label: string, appendix: boolean, dir: string, seen: Map<string, string>): SlideSpec {
  let bad: Bad = (msg) => fail(`${label}: ${msg}`);
  if (!isObj(raw)) bad(`must be a mapping with id and layout or scene, got ${show(raw)}`);
  const o = raw as Rec;
  if (absent(o.id) || o.id === "") bad("id is required");
  if (typeof o.id === "number") bad(`id must be text: quote it ("${o.id}")`);
  if (typeof o.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(o.id)) bad(`id must be lowercase letters, digits and - (starting with a letter or digit), got ${show(o.id)}`);
  const id = o.id as string;
  bad = (msg) => fail(`slide "${id}": ${msg}`);
  if (seen.has(id)) bad(`duplicate id (also ${seen.get(id)})`);
  seen.set(id, label);

  const hasLayout = !absent(o.layout);
  const hasScene = !absent(o.scene);
  if (hasLayout && hasScene) bad("give either layout or scene, not both");
  if (!hasLayout && !hasScene) bad("give a layout or a scene");
  const layout = o.layout as LayoutName;
  if (hasLayout && !LAYOUT_NAMES.includes(layout)) bad(`unknown layout ${show(o.layout)} (layouts: ${LAYOUT_NAMES.join(", ")})`);
  const def = hasLayout ? LAYOUTS[layout] : undefined;
  const own = def ? [...Object.keys(def.req), ...Object.keys(def.opt)] : ["params"];
  const kind = def ? `layout ${layout}` : "a scene slide";
  const takesArt = hasLayout && ART_LAYOUTS.includes(layout);
  unknownKeys(o, [...COMMON_KEYS, def ? "layout" : "scene", ...own, ...(takesArt ? ["art"] : [])], "", bad,
    o.art !== undefined && !takesArt
      ? `art is for the layouts with one text column: ${ART_LAYOUTS.join(", ")}`
      : `${kind} takes ${[...own, ...(takesArt ? ["art"] : [])].join(", ") || "no fields of its own"}; every slide takes ${Object.keys(COMMON).join(", ")}`);
  fields(o, {}, COMMON, "", bad);

  // a video with frame: bleed covers the whole stage: it has no page frame, whatever `chrome` says
  const bleed = layout === "video" && o.frame === "bleed";
  const slide: SlideSpec = {
    id,
    transition: (o.transition as SlideSpec["transition"] | undefined) ?? "swap",
    chrome: bleed ? false : (o.chrome as boolean | undefined) ?? !(def && TITLED.includes(layout)),
    appendix,
    params: {},
  };
  if (o.title !== undefined) slide.title = o.title as string;
  if (o.tag !== undefined) slide.tag = o.tag as string;
  if (o.notes !== undefined) slide.notes = o.notes as string;
  if (o.footnote !== undefined) {
    // the page frame draws the footnote: a slide without one has nowhere to put it
    if (bleed) bad("footnote needs the page frame, and a video with frame: bleed has none: remove the footnote or use frame plain or browser");
    if (!slide.chrome) bad(`footnote needs the page frame, and this slide has none (chrome: false${o.chrome === undefined ? `, the default for layout ${layout}` : ""}): remove the footnote or set chrome: true`);
    slide.footnote = o.footnote as string;
  }
  if (o.budget !== undefined) slide.budget = o.budget as number;

  if (!def) {
    text(o.scene, "scene", bad);
    const scene = resolve(dir, o.scene as string);
    if (!isFile(scene)) bad(`scene not found: ${scene}`);
    slide.scene = scene;
    if (o.params === null) delete o.params;
    if (o.params !== undefined && !isObj(o.params)) bad(`params must be a mapping, got ${show(o.params)}`);
    slide.params = (o.params as Rec | undefined) ?? {};
    return slide;
  }

  slide.layout = layout;
  if (TITLED.includes(layout) && slide.title === undefined) bad(`title is required (layout ${layout})`);
  fields(o, def.req, def.opt, "", bad);
  for (const k of own) if (o[k] !== undefined) slide.params[k] = o[k];
  // a marks file is read here, so the loaded deck always holds the list (its captions are on-screen text)
  if (layout === "video") slide.params.marks = loadMarks(slide.params.marks, dir, bad);
  def.rules?.(slide.params, bad);
  for (const path of LAYOUT_FILES[layout]) {
    eachAt(slide.params, path, "", (holder, key, at) => {
      const file = resolve(dir, holder[key] as string);
      if (!isFile(file)) bad(`${at}: file not found: ${file}`);
      if (key === "icon") picture(file, at, bad);
      holder[key] = file;
    });
  }
  if (takesArt && !absent(o.art)) slide.art = loadArt(o.art, dir, bad);
  return slide;
}

/** `file` is a picture an icon or an art column can show. */
function picture(file: string, at: string, bad: Bad): void {
  if (!PICTURE_EXTS.includes(extname(file).toLowerCase())) bad(`${at}: must be a picture (${PICTURE_EXTS.join(" ")}), got ${file}`);
}

/** The `art` field: exactly one of src and scene (made absolute, the file must exist), side and size with their defaults. */
function loadArt(raw: unknown, dir: string, bad: Bad): ArtSpec {
  const D = ART_DEFAULTS;
  obj({}, {
    src: text, scene: text, side: oneOf("right", "left"),
    size: number((n) => n >= D.min && n <= D.max, `a share of the content width from ${D.min} to ${D.max}`),
  })(raw, "art", bad);
  const a = raw as Rec;
  if ((a.src === undefined) === (a.scene === undefined)) bad("art: give either src (a picture) or scene (a module exporting mount), one of them");
  const art: ArtSpec = { side: (a.side as ArtSpec["side"] | undefined) ?? D.side, size: (a.size as number | undefined) ?? D.size };
  const key = a.src !== undefined ? "src" : "scene";
  const file = resolve(dir, a[key] as string);
  if (!isFile(file)) bad(`art.${key}: file not found: ${file}`);
  if (key === "src") picture(file, "art.src", bad);
  art[key] = file;
  return art;
}

/** A path from meta, resolved against the deck folder; the file must exist. */
function metaFile(v: unknown, at: string, dir: string): string {
  text(v, at, fail);
  const file = resolve(dir, v as string);
  if (!isFile(file)) fail(`${at}: file not found: ${file}`);
  return file;
}

function loadMeta(raw: unknown, dir: string): DeckSpec["meta"] {
  if (!isObj(raw)) fail(`meta is required: a mapping with title, aspect and lang, got ${show(raw)}`);
  const m = raw as Rec;
  unknownKeys(m, ["title", "aspect", "lang", "theme", "brand", "notes", "runtime", "narration"], "meta", fail);
  text(m.title, "meta.title", fail);
  if (m.aspect !== "16:9") fail(`meta.aspect must be "16:9" (the one stage size, 1920×1080), got ${show(m.aspect)}`);
  text(m.lang, "meta.lang", fail);
  const meta: DeckSpec["meta"] = { title: m.title as string, aspect: "16:9", lang: m.lang as string };
  if (!absent(m.theme)) {
    const theme = metaFile(m.theme, "meta.theme", dir);
    const selector = ':root[data-aspect="16:9"]';
    let css: string;
    try {
      css = readFileSync(theme, "utf8");
    } catch (e) {
      fail(`meta.theme: cannot read ${theme}: ${(e as Error).message}`);
    }
    if (!css.includes(selector)) {
      fail(`meta.theme: ${theme} must use the selector ${selector} (a bare :root loses to the core tokens)`);
    }
    meta.theme = theme;
  }
  if (!absent(m.brand)) {
    if (!isObj(m.brand)) fail(`meta.brand must be a mapping with logo and/or footer, got ${show(m.brand)}`);
    const b = m.brand as Rec;
    unknownKeys(b, ["logo", "footer"], "meta.brand", fail);
    const brand: NonNullable<DeckSpec["meta"]["brand"]> = {};
    if (!absent(b.logo)) brand.logo = metaFile(b.logo, "meta.brand.logo", dir);
    if (!absent(b.footer)) {
      text(b.footer, "meta.brand.footer", fail);
      brand.footer = b.footer as string;
    }
    meta.brand = brand;
  }
  if (!absent(m.notes)) {
    if (!isObj(m.notes) || Object.keys(m.notes).length === 0) {
      fail(`meta.notes must be a mapping of language to notes file ({ th: notes.th.yaml }), got ${show(m.notes)}`);
    }
    const notes: Record<string, string> = {};
    for (const [lang, file] of Object.entries(m.notes as Rec)) {
      if (!LANG.test(lang)) fail(`meta.notes: "${lang}" is not a language code (en, th, zh-Hant)`);
      if (lang === meta.lang) fail(`meta.notes.${lang}: ${lang} is meta.lang, whose notes are the slides' own \`notes\``);
      notes[lang] = metaFile(file, `meta.notes.${lang}`, dir);
    }
    meta.notes = notes;
  }
  if (!absent(m.runtime)) meta.runtime = metaFile(m.runtime, "meta.runtime", dir);
  // after meta.notes: the narration's language is meta.lang or one of those
  if (!absent(m.narration)) meta.narration = loadNarrationMeta(m.narration, meta, dir);
  return meta;
}

/** A voice: a path to a voice file, or a mapping that narration/config.ts checks field by field. */
const voiceRef: Check = (v, at, bad) => {
  if (typeof v === "string") return text(v, at, bad);
  if (!isObj(v)) bad(`${at} must be a voice file (voice.yaml) or a mapping { provider, model, voice }, got ${show(v)}`);
};
const processingFields = obj({}, {
  lufs: number((n) => n < 0, "a loudness in LUFS below 0"),
  peak: number((n) => n <= 0, "a peak in dBFS at most 0"),
  head: number((n) => n >= 0 && n <= 2, "seconds of silence from 0 to 2"),
});
const processing: Check = (v, at, bad) => {
  if (!isObj(v)) bad(`${at} must be a mapping with lufs, peak and/or head, got ${show(v)}`);
  processingFields(v, at, bad);
};
const NARRATION_OPT: Record<string, Check> = {
  voice: voiceRef, lexicon: text, rules: text, audio: text, processing,
  charsPerSec: positive,
  port: number((n) => Number.isInteger(n) && n >= 0 && n <= 65535, "a port number from 0 to 65535"),
};

/**
 * meta.narration: `lang` is required and must be meta.lang (the script is then the slides' own notes) or a language of
 * meta.notes (the script is that file). voice (a file), lexicon and rules must exist; audio is a folder that a narrate
 * run creates, so it is only resolved. An inline voice is kept as given for narration/config.ts to check.
 */
function loadNarrationMeta(raw: unknown, meta: DeckSpec["meta"], dir: string): NarrationSpec {
  const at = "meta.narration";
  if (!isObj(raw)) fail(`${at} must be a mapping with lang (and ${Object.keys(NARRATION_OPT).join(", ")}), got ${show(raw)}`);
  const o = raw as Rec;
  obj({ lang: text }, NARRATION_OPT)(o, at, fail);
  const lang = o.lang as string;
  const second = Object.keys(meta.notes ?? {});
  if (lang !== meta.lang && !second.includes(lang)) {
    if (!LANG.test(lang)) fail(`${at}.lang: "${lang}" is not a language code (en, th, zh-Hant)`);
    fail(`${at}.lang: "${lang}" is neither meta.lang (${meta.lang}) nor a language of meta.notes (${second.join(", ") || "none"}): the script is the notes in that language`);
  }
  const out: NarrationSpec = { lang };
  if (o.voice !== undefined) out.voice = typeof o.voice === "string" ? metaFile(o.voice, `${at}.voice`, dir) : { ...(o.voice as Rec) };
  if (o.lexicon !== undefined) out.lexicon = metaFile(o.lexicon, `${at}.lexicon`, dir);
  if (o.rules !== undefined) out.rules = metaFile(o.rules, `${at}.rules`, dir);
  if (o.audio !== undefined) out.audio = resolve(dir, o.audio as string);
  if (o.processing !== undefined) out.processing = { ...(o.processing as NonNullable<NarrationSpec["processing"]>) };
  if (o.charsPerSec !== undefined) out.charsPerSec = o.charsPerSec as number;
  if (o.port !== undefined) out.port = o.port as number;
  return out;
}

/** A language code for meta.notes: the lang attribute of the notes shown in it. */
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * meta.notes onto the slides: each file is a mapping of slide id to notes text (the format of a slide's `notes`). An
 * id that is not a slide is an error; a slide without an entry, or with an empty one, has none in that language.
 */
function loadNotes(slides: SlideSpec[], files: Record<string, string>): void {
  const by = new Map(slides.map((s) => [s.id, s]));
  for (const [lang, file] of Object.entries(files)) {
    const at = `meta.notes.${lang}`;
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch (e) {
      fail(`${at}: cannot read ${file}: ${(e as Error).message}`);
    }
    let doc: unknown;
    try {
      doc = parse(source);
    } catch (e) {
      fail(`${at}: ${file} is not valid YAML: ${(e as Error).message}`);
    }
    if (absent(doc)) continue;
    if (!isObj(doc)) fail(`${at}: ${file} must be a mapping of slide id to notes text, got ${Array.isArray(doc) ? "a list" : show(doc)}`);
    for (const [id, v] of Object.entries(doc as Rec)) {
      const slide = by.get(id);
      if (!slide) fail(`${at}: "${id}" in ${file} is not a slide id`);
      if (absent(v)) continue;
      text(v, `${at}: "${id}" in ${file}`, fail);
      slide.notesAlt = { ...slide.notesAlt, [lang]: v as string };
    }
  }
}

export async function loadDeck(path: string): Promise<LoadedDeck> {
  const abs = resolve(path);
  const dir = dirname(abs);
  let source: string;
  try {
    source = readFileSync(abs, "utf8");
  } catch (e) {
    fail(`cannot read ${abs}: ${(e as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = parse(source);
  } catch (e) {
    fail(`not valid YAML (${abs}): ${(e as Error).message}`);
  }
  if (!isObj(doc)) fail(`${abs} must be a mapping with meta and slides`);
  const d = doc as Rec;
  unknownKeys(d, ["meta", "slides", "appendix"], "", fail);
  const meta = loadMeta(d.meta, dir);
  if (!Array.isArray(d.slides) || d.slides.length === 0) fail(`slides must be a list of at least one slide, got ${show(d.slides)}`);
  if (!absent(d.appendix) && !Array.isArray(d.appendix)) fail(`appendix must be a list of slides, got ${show(d.appendix)}`);
  const seen = new Map<string, string>();
  const slides = [
    ...(d.slides as unknown[]).map((s, i) => loadSlide(s, `slide #${i + 1}`, false, dir, seen)),
    ...((d.appendix as unknown[] | null | undefined) ?? []).map((s, i) => loadSlide(s, `appendix slide #${i + 1}`, true, dir, seen)),
  ];
  // by slide id: known once every slide has loaded
  if (meta.notes) loadNotes(slides, meta.notes);
  return { spec: { meta, slides }, path: abs, dir };
}
