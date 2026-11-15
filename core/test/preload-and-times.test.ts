import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { FONT_FACES } from "../src/runtime/compose.ts";
import { checkTimes } from "../src/cli/anim.ts";
import type { TimingPlan } from "../src/timing/build.ts";

test("every static-weight @font-face in fonts.css is preloaded by compose", () => {
  const css = readFileSync(new URL("../fonts/fonts.css", import.meta.url), "utf8");
  const faces = [...css.matchAll(/font-family:\s*"([^"]+)";[\s\S]*?font-weight:\s*([0-9]+)(\s+[0-9]+)?;/g)];
  for (const [, family, weight, range] of faces) {
    if (range) expect(FONT_FACES.some((f) => f.endsWith(`"${family}"`))).toBe(true);
    else expect(FONT_FACES).toContain(`${weight} 16px "${family}"`);
  }
});

test("checkTimes also audits the middle of every caption cue", () => {
  const timing = { duration: 10, sentences: [], beats: [{ id: "b1", sequenceId: "s", start: 0.5, end: 9 }],
    sequences: [{ id: "s", start: 0, end: 10, cues: { a: 2 } }] } as unknown as TimingPlan;
  const t = checkTimes(timing, [{ start: 4, end: 6, text: "ก", segments: ["ก"] }]);
  expect(t).toEqual([0.5, 2, 5]);
});
