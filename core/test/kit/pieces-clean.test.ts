// Keeps the kit fit to publish. Core is meant to go public, and the kit is the look both engines share, so its
// code (every .ts under core/src/kit) and its docs (every .md under core/kit) get three checks:
// - the publish guard's word lists (./helpers/deny.ts): the public generic patterns, plus the private list when this
//   machine has one; a hit is reported as file:line and the pattern, never the text;
// - no import specifier that reaches into the deck engine (a `deck` folder in the path): the kit stays shared;
// - no hex colour in the code: a piece writes tokens. Allowed: the figure markup of pieces/figures.ts (upstream art,
//   kept as it is) and the named spots in HEX_OK below, which are not colours of a piece, each pinned to the number of
//   times it is written today, so a second use fails too.
// The docs are not held to the last two: STYLE.md's palette table lists the tokens' hex values on purpose.
import { test, expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findHits, loadDeny } from "../helpers/deny.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url)); // the animationTool root
const KIT_SRC = join(ROOT, "core/src/kit");
const KIT_DOCS = join(ROOT, "core/kit");

/** Files under `dir` ending in `ext`, as paths relative to it (posix), sorted. */
const files = (dir: string, ext: string, deep: boolean) =>
  (readdirSync(dir, { recursive: deep }) as string[]).map((f) => f.split("\\").join("/")).filter((f) => f.endsWith(ext)).sort();

const CODE = files(KIT_SRC, ".ts", true).map((f) => ({ path: `core/src/kit/${f}`, rel: f, text: readFileSync(join(KIT_SRC, f), "utf8") }));
const DOCS = files(KIT_DOCS, ".md", false).map((f) => ({ path: `core/kit/${f}`, text: readFileSync(join(KIT_DOCS, f), "utf8") }));

/** Every import, export-from, dynamic import or require specifier in `text`, with its 1-based line. */
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*(["'])([^"'\n]+)\1/g;
const specifiers = (text: string) =>
  [...text.matchAll(SPECIFIER)].map((m) => ({ spec: m[2]!, line: text.slice(0, m.index).split("\n").length }));
/** A path with a `deck` folder in it: ../deck/…, ../../src/deck/…, deck/… */
const INTO_DECK = /(?:^|\/)deck(?:\/|$)/;
const deckImports = (text: string) => specifiers(text).filter((s) => INTO_DECK.test(s.spec)).map((s) => `${s.line} ${s.spec}`);

/** A CSS hex colour: #rgb, #rgba, #rrggbb or #rrggbbaa (and the odd lengths between, which are no colour either). */
const HEX = /#[0-9a-fA-F]{3,8}\b/g;
/** Kit files (relative to core/src/kit) and the hex strings each holds, with how many times; "any": no limit. */
const HEX_OK: Record<string, "any" | Record<string, number>> = {
  "pieces/figures.ts": "any",
  // the white of the mask that reveals a dashed path: a mask reads luminance, it is not painted
  "path.ts": { "#fff": 1 },
  // a doc comment's example key of a recolour map (the source colour an art file uses)
  "character.ts": { "#f3eef8": 1 },
};
/** "<line> <hex>" for a hex the file may not hold, "<hex> <n> times, <m> allowed" for a pinned one whose count moved. */
const hexes = (rel: string, text: string) => {
  const ok = HEX_OK[rel] ?? {};
  if (ok === "any") return [];
  const found = text.split("\n").flatMap((l, i) => [...l.matchAll(HEX)].map((m) => ({ line: i + 1, hex: m[0] })));
  const out = found.filter((f) => !Object.hasOwn(ok, f.hex)).map((f) => `${f.line} ${f.hex}`);
  for (const [hex, n] of Object.entries(ok)) {
    const seen = found.filter((f) => f.hex === hex).length;
    if (seen !== n) out.push(`${hex} ${seen} times, ${n} allowed`);
  }
  return out;
};

test("the scan reads the kit's code and docs, the pieces included", () => {
  const code = CODE.map((f) => f.rel);
  expect(code).toEqual(expect.arrayContaining(["index.ts", "type.ts", "show.ts", "pieces/index.ts", "pieces/paper.ts"]));
  expect(code.length).toBeGreaterThan(20);
  expect(DOCS.map((f) => f.path)).toContain("core/kit/STYLE.md");
});

test("no kit file or kit doc matches a deny pattern (generic, plus the private list when present)", () => {
  const deny = loadDeny(ROOT);
  const hits = [...CODE, ...DOCS].flatMap(({ path, text }) => findHits(text, deny).map((h) => `${path}:${h}`));
  expect(hits).toEqual([]);
  // the scan does find what it looks for (the sample is built in pieces, so this file passes the publish guard)
  expect(findHits(`see /ho${"me"}/someone/notes`, deny)).toEqual(["1 generic:home-path"]);
});

test("no kit file imports from the deck engine", () => {
  expect(CODE.flatMap(({ path, text }) => deckImports(text).map((h) => `${path}:${h}`))).toEqual([]);
  // the check reads specifiers, not prose: a path in a comment passes, an import into deck/ does not
  expect(deckImports([
    'import { x } from "../../deck/index.ts";',
    'export type { Y } from "../deck/runtime/types.ts";',
    'const m = await import("../deck/player.ts");',
    'import { label } from "./label.ts";',
    "// the gallery fixture under core/test/fixtures/deck/gallery shows it",
  ].join("\n"))).toEqual(["1 ../../deck/index.ts", "2 ../deck/runtime/types.ts", "3 ../deck/player.ts"]);
});

test("no hex colour in the kit's code outside the figure markup and the named spots", () => {
  expect(CODE.flatMap(({ path, rel, text }) => hexes(rel, text).map((h) => `${path}:${h}`))).toEqual([]);
  // a hex written into a piece is caught; a token is not, and figures.ts may hold any
  expect(hexes("pieces/paper.ts", 'const a = "var(--paper)";\nconst b = "#fbf7ee";\nconst c = "#FFF";')).toEqual(["2 #fbf7ee", "3 #FFF"]);
  expect(hexes("pieces/figures.ts", 'const f = "<path fill=\\"#fbf7ee\\"/>";')).toEqual([]);
  expect(hexes("path.ts", 'stroke:#fff;fill:#000')).toEqual(["1 #000"]);
  // a named spot is pinned to its count: a second use fails, and so does a stale entry
  expect(hexes("path.ts", 'stroke:#fff;\nfill:#fff')).toEqual(["#fff 2 times, 1 allowed"]);
  expect(hexes("path.ts", "stroke:var(--paper)")).toEqual(["#fff 0 times, 1 allowed"]);
});
