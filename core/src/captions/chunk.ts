// Caption chunking: groups PyThaiNLP segments into caption cues.
// Segments are never split; Intl.Segmenter is used only to count graphemes.
// A cue may only end at a legal break (see canBreak). Greedy fill first; when that leaves a chunk
// under minChunk graphemes, the sentence is re-chunked balanced (fewest chunks, even lengths).
// breakAt: "phrase" chunks by Thai phrases instead (see phraseEnds).

import type { CharTime } from "../tts/types.ts";

export interface CaptionCue { start: number; end: number; text: string; segments: string[] }

export interface ChunkOptions {
  maxGraphemes: number;
  /**
   * "phrase": cues follow the phrases that spaces between Thai words mark (phraseEnds). Left out: greedy fill up to
   * maxGraphemes at any legal break.
   */
  breakAt?: "phrase";
}

export interface CaptionItem {
  start: number;
  end: number;
  display: string;
  segments: string[];
  /**
   * Vendor char timings for this sentence's clip (one per UTF-16 unit of display, seconds from the clip start).
   * Re-index them onto the display first (tts/spoken.ts alignedCharTimes); ignored unless charTimes.length === display.length.
   */
  charTimes?: CharTime[];
}

/** Default cue width for 16:9 (tune at G3). */
export const DEFAULT_MAX_GRAPHEMES = 38;

const graphemeSegmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

function countGraphemes(s: string): number {
  let n = 0;
  for (const _ of graphemeSegmenter.segment(s)) n++;
  return n;
}

const isBlank = (s: string) => s.trim() === "";

/** A cue never starts with these (repeat/abbreviation marks, percent, closing punctuation), even after a space. */
const NO_BREAK_BEFORE = new Set([..."ๆฯ%)]}”’,.!?:;"]);
/** A cue never ends with opening punctuation, even before a space. */
const NO_BREAK_AFTER = new Set([..."([{“‘"]);
const THAI = /[฀-๿]/;
/** Latin, digit or symbol (not Thai, not whitespace). */
const nonThai = (ch: string) => !THAI.test(ch) && !/\s/.test(ch);
/**
 * A segment made only of amount words: multipliers, currencies, percent. newmm splits พันล้าน, หมื่นล้าน and
 * แสนล้าน into two segments (พัน + ล้าน), so each piece counts on its own.
 */
const UNIT = /^(?:พัน|หมื่น|แสน|ล้าน|ดอลลาร์|บาท|เปอร์เซ็นต์)+$/;
const DIGIT_END = /[0-9๐-๙]$/;

/**
 * May a cue end after non-blank segment `prev` and the next start at non-blank `next`? `spaced`: whitespace between.
 * `inThai`: the sentence has Thai, so a non-Thai run in it is a term or a name, not running text.
 */
function canBreak(prev: string, next: string, spaced: boolean, inThai: boolean): boolean {
  const a = [...prev].at(-1)!;
  const b = [...next][0]!;
  if (NO_BREAK_BEFORE.has(b) || NO_BREAK_AFTER.has(a)) return false;
  // v|2.1, 30|%, Microsoft|365 written without a space are one token to the reader. Inside Thai text, a spaced
  // non-Thai run (data center, a person's name) is one phrase too (S2 finding d); a run longer than the cue
  // limit gets a cue of its own. An all-Latin sentence (lang: en) still breaks at its spaces.
  if ((!spaced || inThai) && nonThai(a) && nonThai(b)) return false;
  // An amount reads as one: 108,000 ล้านดอลลาร์, 5 พันล้านบาท, 74 เปอร์เซ็นต์.
  if (UNIT.test(next) && (DIGIT_END.test(prev) || UNIT.test(prev))) return false;
  return true;
}

/**
 * Smallest cue (graphemes) when a sentence needs more than one: ~8 at the 38-grapheme default, scaled
 * down for narrow widths. A shorter chunk is only kept when the alternative is worse (see chunkCaptions).
 */
function minChunk(maxGraphemes: number): number {
  return Math.min(8, Math.floor(maxGraphemes / 4));
}

/** Unbreakable run of segments (no edge blanks) and the blank segments between it and the previous unit. */
interface Unit { segments: string[]; graphemes: number; offset: number; gap: string[]; gapGraphemes: number }
interface Chunk { segments: string[]; graphemes: number; offset: number }

function toUnits(segments: string[], inThai: boolean): Unit[] {
  const units: Unit[] = [];
  let cur: Unit | undefined;
  let last = ""; // last non-blank segment
  let blanks: string[] = [];
  let blankCount = 0;
  let pos = 0;
  for (const s of segments) {
    const at = pos;
    pos += s.length;
    const n = countGraphemes(s);
    if (isBlank(s)) {
      blanks.push(s);
      blankCount += n;
      continue;
    }
    if (cur && !canBreak(last, s, blanks.length > 0, inThai)) {
      cur.segments.push(...blanks, s);
      cur.graphemes += blankCount + n;
    } else {
      cur = { segments: [s], graphemes: n, offset: at, gap: cur ? blanks : [], gapGraphemes: cur ? blankCount : 0 };
      units.push(cur);
    }
    last = s;
    blanks = [];
    blankCount = 0;
  }
  return units;
}

/** Units i..j as one chunk (inner gaps kept, the gap before i dropped). */
function join(units: Unit[], i: number, j: number): Chunk {
  const segments = [...units[i]!.segments];
  let graphemes = units[i]!.graphemes;
  for (let k = i + 1; k <= j; k++) {
    segments.push(...units[k]!.gap, ...units[k]!.segments);
    graphemes += units[k]!.gapGraphemes + units[k]!.graphemes;
  }
  return { segments, graphemes, offset: units[i]!.offset };
}

/** Graphemes of units i..j joined: prefix[j + 1] - prefix[i] - gap of i. */
function lengths(units: Unit[]): (i: number, j: number) => number {
  const prefix = [0];
  for (const u of units) prefix.push(prefix.at(-1)! + u.gapGraphemes + u.graphemes);
  return (i, j) => prefix[j + 1]! - prefix[i]! - units[i]!.gapGraphemes;
}

/** Greedy fill: as many units per chunk as fit in max (a single over-long unit is its own chunk). Returns chunk end indices. */
function greedy(units: Unit[], max: number): number[] {
  const ends: number[] = [];
  let count = 0;
  for (let k = 0; k < units.length; k++) {
    const u = units[k]!;
    if (k > 0 && count + u.gapGraphemes + u.graphemes > max) {
      ends.push(k - 1);
      count = u.graphemes;
    } else {
      count += k > 0 ? u.gapGraphemes + u.graphemes : u.graphemes;
    }
  }
  if (units.length > 0) ends.push(units.length - 1);
  return ends;
}

type Cost = [short: number, overflow: number, chunks: number, squares: number];
/** Element-wise sum of two cost tuples of the same shape. */
const add = <T extends number[]>(a: T, b: T): T => a.map((x, i) => x + b[i]!) as T;
/** Lexicographic: is cost `a` strictly lower than `b`? */
const better = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
};

/**
 * Balanced chunking over legal breaks. Lexicographic cost: fewest chunks under minChunk, then least
 * overflow past max, then fewest chunks, then even lengths (sum of squares). Ties keep the earlier chunk fuller.
 */
function balanced(units: Unit[], max: number): number[] {
  const n = units.length;
  const min = minChunk(max);
  const len = lengths(units);
  const best: { cost: Cost; end: number }[] = new Array(n + 1);
  best[n] = { cost: [0, 0, 0, 0], end: n };
  for (let i = n - 1; i >= 0; i--) {
    let pick: { cost: Cost; end: number } | undefined;
    for (let j = n - 1; j >= i; j--) {
      const l = len(i, j);
      const whole = i === 0 && j === n - 1;
      const own: Cost = [!whole && l < min ? 1 : 0, Math.max(0, l - max), 1, l * l];
      const cost = add(own, best[j + 1]!.cost);
      if (!pick || better(cost, pick.cost)) pick = { cost, end: j };
    }
    best[i] = pick!;
  }
  const ends: number[] = [];
  for (let i = 0; i < n; i = best[i]!.end + 1) ends.push(best[i]!.end);
  return ends;
}

// ---- breakAt: "phrase" ----

/** A cue of at most this many graphemes is an orphan: it flashes by alone. */
const ORPHAN = 3;
/** A cue may run this far past maxGraphemes, and only to take in an orphan. */
const STRETCH = 1.25;
/**
 * A Thai letter, vowel or mark, ๆ and ฯ included (not a Thai digit or ฿). Whitespace with one of these on both sides
 * is a phrase break in written Thai. Whitespace next to Latin, digits or symbols is only typography (a word in another
 * script gets spaces around it), so it is a weak break: a cue may cross it.
 */
const THAI_LETTER = /[\u0E01-\u0E3A\u0E40-\u0E4E]/;
const firstChar = (u: Unit) => [...u.segments[0]!][0]!;
const lastChar = (u: Unit) => [...u.segments.at(-1)!].at(-1)!;

/**
 * Chunk ends for breakAt: "phrase", over the same units (and so the same legal breaks) as the default.
 * 1. Phrases: runs of units between strong breaks (whitespace between Thai letters).
 * 2. A one-word phrase of <= ORPHAN graphemes (แต่, โดย, ส่วน, ถ้า: they open what follows) joins the following
 *    phrase; trailing ones join the previous phrase.
 * 3. Consecutive whole phrases merge, left to right, while the merged text is <= max.
 * 4. A phrase longer than max is split inside itself (splitPhrase).
 * 5. A one-word phrase still alone (the next phrase could not take it, even at STRETCH) joins the previous cue when
 *    that cue is <= max and the two are <= STRETCH * max.
 * So a cue never crosses a strong break except to merge whole phrases or to carry a one-word phrase.
 */
function phraseEnds(units: Unit[], max: number): number[] {
  const n = units.length;
  if (n === 0) return [];
  const len = lengths(units);
  const cap = Math.floor(max * STRETCH);
  const starts = [0];
  for (let k = 1; k < n; k++) {
    const strong = units[k]!.gap.length > 0 && THAI_LETTER.test(lastChar(units[k - 1]!)) && THAI_LETTER.test(firstChar(units[k]!));
    if (strong) starts.push(k);
  }

  // [first unit, last unit] per phrase, one-word orphan phrases glued on.
  const loose = new Set<number>(); // the unit of each one-word orphan phrase
  const phrases: [number, number][] = [];
  let waiting: number | undefined; // first unit of a run of orphan phrases waiting for the next phrase
  starts.forEach((s, p) => {
    const e = (starts[p + 1] ?? n) - 1;
    if (starts.length > 1 && s === e && units[s]!.graphemes <= ORPHAN) {
      loose.add(s);
      waiting ??= s;
      return;
    }
    phrases.push([waiting ?? s, e]);
    waiting = undefined;
  });
  if (waiting !== undefined) {
    if (phrases.length > 0) phrases.at(-1)![1] = n - 1;
    else phrases.push([waiting, n - 1]);
  }

  const ends: number[] = [];
  for (let p = 0; p < phrases.length; ) {
    const [s, e0] = phrases[p]!;
    let q = p;
    while (q + 1 < phrases.length && len(s, phrases[q + 1]![1]) <= max) q++;
    const e = q > p ? phrases[q]![1] : e0;
    if (len(s, e) <= max) ends.push(e);
    else ends.push(...splitPhrase(units, s, e, max, cap, len));
    p = q + 1;
  }

  // An orphan phrase left alone joins the previous cue if it fits.
  for (let k = 1; k < ends.length; k++) {
    const u = ends[k]!;
    if (ends[k - 1] !== u - 1 || !loose.has(u)) continue;
    const from = k >= 2 ? ends[k - 2]! + 1 : 0;
    if (len(from, u - 1) <= max && len(from, u) <= cap) {
      ends.splice(k - 1, 1);
      k--;
    }
  }
  return ends;
}

type PhraseCost = [orphans: number, overflow: number, dangling: number, wordBreaks: number, chunks: number, squares: number];

/**
 * Splits units s..e (one phrase, longer than max) at its legal breaks. Lexicographic cost:
 * 1. fewest orphans
 * 2. least overflow past max
 * 3. fewest inner cues ending on a short Thai word that stands between spaces (`… 7% แต่ ‖ API …`): like a
 *    one-word phrase, it usually opens what follows. Numbers and Latin words do not count (`วันที่ 11`).
 * 4. fewest breaks between unspaced words, so a space next to a Latin or digit run goes first
 * 5. fewest chunks, then even lengths
 * A chunk is at most max graphemes, except a single unbreakable unit (a kept-together group) or one that takes in an
 * orphan unit at either end: at most cap, the rest at most max. Ties keep the earlier chunk fuller.
 */
function splitPhrase(units: Unit[], s: number, e: number, max: number, cap: number, len: (i: number, j: number) => number): number[] {
  const fits = (i: number, j: number, l: number) => l <= max || i === j ||
    (l <= cap && ((units[i]!.graphemes <= ORPHAN && len(i + 1, j) <= max) || (units[j]!.graphemes <= ORPHAN && len(i, j - 1) <= max)));
  const best: { cost: PhraseCost; end: number }[] = [];
  best[e + 1] = { cost: [0, 0, 0, 0, 0, 0], end: e + 1 };
  for (let i = e; i >= s; i--) {
    let pick: { cost: PhraseCost; end: number } | undefined;
    for (let j = e; j >= i; j--) {
      const l = len(i, j);
      if (!fits(i, j, l)) continue;
      const inner = j < e;
      const u = units[j]!;
      const spacedAfter = inner && units[j + 1]!.gap.length > 0;
      const dangling = spacedAfter && j > i && u.gap.length > 0 && u.graphemes <= ORPHAN && THAI_LETTER.test(firstChar(u)) ? 1 : 0;
      const wordBreak = inner && !spacedAfter ? 1 : 0;
      const cost = add<PhraseCost>([l <= ORPHAN ? 1 : 0, Math.max(0, l - max), dangling, wordBreak, 1, l * l], best[j + 1]!.cost);
      if (!pick || better(cost, pick.cost)) pick = { cost, end: j };
    }
    best[i] = pick!; // j = i always fits
  }
  const ends: number[] = [];
  for (let i = s; i <= e; i = best[i]!.end + 1) ends.push(best[i]!.end);
  return ends;
}

export function chunkCaptions(items: CaptionItem[], opts: ChunkOptions): CaptionCue[] {
  const out: CaptionCue[] = [];
  const max = opts.maxGraphemes;
  const min = minChunk(max);
  for (const item of items) {
    if (item.segments.join("") !== item.display) {
      throw new Error(`chunkCaptions: segments do not rejoin to display ${JSON.stringify(item.display)}`);
    }

    // Chunks are runs of whole units: edge blanks are dropped, so chunk edges are never blank.
    // `offset` is the UTF-16 index of the chunk's first char in display (dropped edge blanks counted).
    const units = toUnits(item.segments, THAI.test(item.display));
    let ends: number[];
    if (opts.breakAt === "phrase") {
      ends = phraseEnds(units, max);
    } else {
      ends = greedy(units, max);
      const lenOf = lengths(units);
      const short = ends.some((e, k) => lenOf(k === 0 ? 0 : ends[k - 1]! + 1, e) < min);
      if (ends.length > 1 && short) ends = balanced(units, max);
    }
    const chunks = ends.map((e, k) => join(units, k === 0 ? 0 : ends[k - 1]! + 1, e));

    // Inner boundaries: the vendor time of each chunk's first char when charTimes cover the display char for char,
    // else proportional to kept graphemes. First cue starts at the sentence start, last ends at its end; boundaries
    // are shared (cues contiguous) and clamped so they never run backwards or past the sentence end.
    const ct = item.charTimes && item.charTimes.length === item.display.length ? item.charTimes : undefined;
    const total = chunks.reduce((a, c) => a + c.graphemes, 0);
    const dur = item.end - item.start;
    let cum = 0;
    let prev = item.start;
    chunks.forEach((c, i) => {
      cum += c.graphemes;
      const next = chunks[i + 1];
      let end = item.end;
      if (next) {
        const raw = ct ? item.start + ct[next.offset]!.start : item.start + (dur * cum) / total;
        end = Math.min(item.end, Math.max(prev, raw));
      }
      out.push({ start: prev, end, text: c.segments.join(""), segments: c.segments });
      prev = end;
    });
  }
  return out;
}
