// Markdown reading shared by the doc tests: fenced blocks blanked, and heading anchors made as GitHub makes them.

/** Blanks every character but newlines, so offsets and line numbers hold. */
export const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** The markdown with its fenced code blocks (``` or ~~~, three or more, indented or not) blanked. */
export const unfenced = (md: string) => md.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, blank);

/**
 * The anchors of a markdown text's headings, as GitHub makes them: lower case, punctuation dropped, spaces to "-",
 * link text kept, a closing run of "#" left out, headings inside fenced blocks skipped; a repeated heading gets -1, -2, ….
 */
export function anchors(md: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const m of unfenced(md).matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
    const base = m[1]!
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}
