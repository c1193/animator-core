// Caption chunking: groups PyThaiNLP segments into caption cues.
// Segments are never split; Intl.Segmenter is used only to count graphemes.
// A cue may only end at a legal break (see canBreak). Greedy fill first; when that leaves a chunk
// under minChunk graphemes, the sentence is re-chunked balanced (fewest chunks, even lengths).

import type { CharTime } from "../tts/types.ts";

export interface CaptionCue { start: number; end: number; text: string; segments: string[] }

export interface CaptionItem {
  start: number;
  end: number;
  display: string;
  segments: string[];
  /**
   * Vendor char timings for this sentence's clip (one per UTF-16 unit of display, seconds from the clip start).
   * Pass them only when the spoken text is the display text; ignored unless charTimes.length === display.length.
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

/** May a cue end after non-blank segment `prev` and the next start at non-blank `next`? `spaced`: whitespace between. */
function canBreak(prev: string, next: string, spaced: boolean): boolean {
  const a = [...prev].at(-1)!;
  const b = [...next][0]!;
  if (NO_BREAK_BEFORE.has(b) || NO_BREAK_AFTER.has(a)) return false;
  // v|2.1, 30|%, Microsoft|365 written without a space are one token to the reader.
  if (!spaced && nonThai(a) && nonThai(b)) return false;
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

function toUnits(segments: string[]): Unit[] {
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
    if (cur && !canBreak(last, s, blanks.length > 0)) {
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
const add = (a: Cost, b: Cost): Cost => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
const better = (a: Cost, b: Cost) => {
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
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

export function chunkCaptions(items: CaptionItem[], opts: { maxGraphemes: number }): CaptionCue[] {
  const out: CaptionCue[] = [];
  const max = opts.maxGraphemes;
  const min = minChunk(max);
  for (const item of items) {
    if (item.segments.join("") !== item.display) {
      throw new Error(`chunkCaptions: segments do not rejoin to display ${JSON.stringify(item.display)}`);
    }

    // Chunks are runs of whole units: edge blanks are dropped, so chunk edges are never blank.
    // `offset` is the UTF-16 index of the chunk's first char in display (dropped edge blanks counted).
    const units = toUnits(item.segments);
    let ends = greedy(units, max);
    const lenOf = lengths(units);
    const short = ends.some((e, k) => lenOf(k === 0 ? 0 : ends[k - 1]! + 1, e) < min);
    if (ends.length > 1 && short) ends = balanced(units, max);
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
