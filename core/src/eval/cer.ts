const STRIP = /[\s\p{P}]/gu;
const seg = new Intl.Segmenter("th", { granularity: "grapheme" });

/** Grapheme clusters after removing whitespace and punctuation (grapheme counting only, never word wrapping). */
function graphemes(s: string): string[] {
  return Array.from(seg.segment(s.replace(STRIP, "")), (g) => g.segment);
}

/**
 * Character error rate: grapheme-level Levenshtein(ref, hyp) / ref grapheme count,
 * after stripping whitespace and punctuation from both. Can exceed 1 (insertions).
 * Throws if ref is empty after stripping but hyp is not.
 */
export function cer(ref: string, hyp: string): number {
  const r = graphemes(ref), h = graphemes(hyp);
  if (r.length === 0) {
    if (h.length === 0) return 0;
    throw new Error("cer: empty reference");
  }
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[h.length] / r.length;
}
