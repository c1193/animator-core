const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One alternation of every non-empty key, longest first (so the longest key wins at each position); undefined when none. */
function lexiconRe(lexicon: Record<string, string>): RegExp | undefined {
  const keys = Object.keys(lexicon).filter((k) => k.length > 0).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return undefined;
  return new RegExp(keys.map(escapeRe).join("|"), "gu");
}

/** Single pass, longest key wins at each position; replacements are never re-scanned. */
export function applyLexicon(text: string, lexicon: Record<string, string>): string {
  const re = lexiconRe(lexicon);
  if (!re) return text;
  return text.replace(re, (m) => lexicon[m]);
}

/** One lexicon replacement: input `[ds, de)` became output `[ts, te)` (UTF-16 offsets). */
export interface LexiconSpan { ds: number; de: number; ts: number; te: number }

/**
 * applyLexicon plus where each replacement landed, in order. `text` is produced by the same replace() call, so it is
 * byte-identical to applyLexicon's (the TTS cache key). Text outside the spans is copied unchanged.
 */
export function applyLexiconSpans(text: string, lexicon: Record<string, string>): { text: string; spans: LexiconSpan[] } {
  const re = lexiconRe(lexicon);
  if (!re) return { text, spans: [] };
  const spans: LexiconSpan[] = [];
  let shift = 0; // output length minus input length so far
  const out = text.replace(re, (m: string, offset: number) => {
    const value = lexicon[m];
    const len = String(value).length; // replace() stringifies the value the same way
    spans.push({ ds: offset, de: offset + m.length, ts: offset + shift, te: offset + shift + len });
    shift += len - m.length;
    return value;
  });
  return { text: out, spans };
}
