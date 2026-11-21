// Deck text helper. Browser code (also imported by the Node side for the shared split rule).
// Thai strings must be pre-segmented at build; other strings split on whitespace, here or at build.
import { createTextHelper, renderSegments } from "../../runtime/thai-spans.ts";
import type { TextHelper } from "../../runtime/types.ts";

export const hasThai = (s: string): boolean => /[฀-๿]/.test(s);

/** Words and whitespace runs, each its own segment (no empty strings); rejoins to `s`. */
export function splitPlain(s: string): string[] {
  return s.split(/(\s+)/).filter((x) => x !== "");
}

/** Like createTextHelper, but a string that is not in `segments` and has no Thai is split with splitPlain. A missing Thai string still throws. */
export function createDeckText(segments: Record<string, string[]>): TextHelper {
  const known = createTextHelper(segments);
  return {
    th(el, text, opts) {
      if (Object.hasOwn(segments, text) || hasThai(text)) return known.th(el, text, opts);
      renderSegments(el, splitPlain(text), { maxWidth: opts?.maxWidth });
    },
  };
}
