// The project `anim new presentation <name>` writes checks clean in a real browser (Chrome, the bundled faces
// loaded), as `anim deck check` checks it: the starter deck, its dev deck and its look reference, each with no issue
// and no warning (notes that do not match the holds are a warning). Once with the defaults (the speech language is
// the slides'), once with a second speech language, whose notes file the check reads too.
// The project is scaffolded into a temporary root that holds a `core` symlink to this core, so the scenes reach core
// at the real ../../../ depth; the real project/ folder is never written. Same harness as layouts-browser.test.ts.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { scaffold } from "../../src/cli/new.ts";
import { checkDeck, type DeckCheck } from "../../src/deck/check.ts";
import { loadDeck } from "../../src/deck/spec.ts";

const CORE = resolve(import.meta.dir, "../..");
/** A check of a small deck on a loaded machine: a build, a browser, a still per hold. */
const T = 240_000;

let work: string;
let root: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "deck-scaffold-"));
  root = join(work, "root"); // the animationTool root: core linked in, the project written under project/
  mkdirSync(root);
  symlinkSync(CORE, join(root, "core"));
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The stills' file names of a check, without their folder. */
const names = (c: DeckCheck) => c.stills.map((s) => basename(s));

test("the scaffolded deck, its dev deck and its look reference check clean", async () => {
  const { dir } = await scaffold({ template: "presentation", name: "trial", root, title: "A Trial: Talk #1 ภาพรวมระบบ", date: "2026-01-02" });
  const deck = await checkDeck(join(dir, "deck.yaml"), join(work, "check-deck"));
  expect(deck.issues).toEqual([]);
  expect(deck.warnings).toEqual([]);
  // every slide was shot at every hold; the starter scene has its two
  const ids = (await loadDeck(join(dir, "deck.yaml"))).spec.slides.map((s) => s.id);
  expect(ids).toEqual(["title", "agenda", "example", "end"]);
  for (const [i, id] of ids.entries()) expect(names(deck).some((n) => n.startsWith(`${String(i + 1).padStart(2, "0")}-${id}-h1`))).toBe(true);
  expect(names(deck)).toEqual(expect.arrayContaining(["03-example-h1.png", "03-example-h2.png"]));
  expect(names(deck)).not.toContain("03-example-h3.png");
  expect(existsSync(deck.contact)).toBe(true);
  expect(existsSync(deck.pdf)).toBe(true);

  for (const dev of ["dev-example.yaml", "dev-look.yaml"]) {
    const c = await checkDeck(join(dir, dev), join(work, `check-${dev}`));
    expect([dev, c.issues, c.warnings]).toEqual([dev, [], []]);
    expect(c.stills.length).toBeGreaterThan(0);
  }
}, T * 3);

test("with a second speech language the deck still checks clean, its notes file read", async () => {
  const { dir, files } = await scaffold({ template: "presentation", name: "two-lang", root, lang: "en", speech: "th", date: "2026-01-02" });
  expect(files).toContain("notes.th.yaml");
  const c = await checkDeck(join(dir, "deck.yaml"), join(work, "check-two-lang"));
  expect(c.issues).toEqual([]);
  expect(c.warnings).toEqual([]);
  expect(names(c)).toEqual(expect.arrayContaining(["03-example-h1.png", "03-example-h2.png"]));
}, T);
