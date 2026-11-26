// The pieces fixture deck (core/test/fixtures/deck/pieces) checked in a real browser, as `anim deck check` checks a
// deck: Chrome with the bundled faces, one audit and one still per hold. The kit's pieces must come out clean there:
// no text past its line box, no lines overlapping, nothing under 28 px, no stroke under 2 px. The stills and the
// contact sheet go to a temporary folder, never into the fixture.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { checkDeck } from "../../src/deck/check.ts";
import { loadDeck } from "../../src/deck/spec.ts";

const DECK = resolve(import.meta.dir, "../fixtures/deck/pieces/deck.yaml");
/** A check of a small deck on a loaded machine: a build, a browser, a still per hold. */
const T = 240_000;

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "deck-pieces-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

test("the pieces deck checks clean, with a still at every hold of every slide", async () => {
  const c = await checkDeck(DECK, join(work, "check"));
  expect(c.issues).toEqual([]);
  expect(c.warnings).toEqual([]);
  const names = c.stills.map((s) => basename(s));
  // the paper slide builds in three presses, so its entrances are seen half-way and settled
  expect(names.filter((n) => n.startsWith("01-paper-"))).toEqual(["01-paper-h1.png", "01-paper-h2.png", "01-paper-h3.png"]);
  // the diagram slide too: each line and the node it reaches are checked before and after they come in
  expect(names.filter((n) => n.startsWith("02-flow-"))).toEqual(["02-flow-h1.png", "02-flow-h2.png", "02-flow-h3.png"]);
  // the prints slide: the claim alone, then the two framed screens beside it with the pill under them
  expect(names.filter((n) => n.startsWith("03-proof-"))).toEqual(["03-proof-h1.png", "03-proof-h2.png"]);
  const ids = (await loadDeck(DECK)).spec.slides.map((s) => s.id);
  for (const [i, id] of ids.entries()) expect(names.some((n) => n.startsWith(`${String(i + 1).padStart(2, "0")}-${id}-h1`))).toBe(true);
  expect(existsSync(c.contact)).toBe(true);
  expect(c.contact.startsWith(work)).toBe(true);
}, T);
