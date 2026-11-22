import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { DECK_FACES } from "../src/deck/runtime/player.ts";
import { FONT_FACES } from "../src/runtime/compose.ts";
import { checkTimes } from "../src/cli/anim.ts";
import type { TimingPlan } from "../src/timing/build.ts";

test("every static-weight @font-face in fonts.css is preloaded: the video faces by compose, the deck face by the deck player", () => {
  const css = readFileSync(new URL("../fonts/fonts.css", import.meta.url), "utf8");
  const faces = [...css.matchAll(/font-family:\s*"([^"]+)";[\s\S]*?font-weight:\s*([0-9]+)(\s+[0-9]+)?;/g)];
  // Kanit is the live deck's face only (tokens/deck.css): the deck player loads it, with compose's list, before it mounts
  expect(faces.filter(([, family]) => family === "Kanit").map(([, family, weight]) => `${weight} 16px "${family}"`).sort()).toEqual([...DECK_FACES].sort());
  for (const [, family, weight, range] of faces) {
    if (family === "Kanit") continue;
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
