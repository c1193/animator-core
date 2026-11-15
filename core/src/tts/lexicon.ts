const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Single pass, longest key wins at each position; replacements are never re-scanned. */
export function applyLexicon(text: string, lexicon: Record<string, string>): string {
  const keys = Object.keys(lexicon).filter((k) => k.length > 0).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return text;
  const re = new RegExp(keys.map(escapeRe).join("|"), "gu");
  return text.replace(re, (m) => lexicon[m]);
}
