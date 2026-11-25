// Deck text helper. Browser code (also imported by the Node side for the shared split rule).
// Thai strings must be pre-segmented at build; other strings split on whitespace, here or at build.
import { createTextHelper, renderSegments } from "../../runtime/thai-spans.ts";
import type { TextHelper } from "../../runtime/types.ts";

export const hasThai = (s: string): boolean => /[฀-๿]/.test(s);

/** Words and whitespace runs, each its own segment (no empty strings); rejoins to `s`. */
export function splitPlain(s: string): string[] {
  // Works around a runtime string bug seen in Bun 1.3.11: after other work in the same process, the pieces of a regex
  // split (or match) of a plain ASCII string came back with NUL bytes between their letters. Splitting a fresh copy
  // of the string avoids it. TextEncoder and TextDecoder exist in the browser and in Bun alike. ignoreBOM keeps a
  // leading U+FEFF, which the decoder would otherwise drop; a lone surrogate does not survive the copy (the encoder
  // writes U+FFFD in its place). Remove the copy once test/deck passes without it on a newer Bun.
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(new TextEncoder().encode(s)).split(/(\s+)/).filter((x) => x !== "");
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
