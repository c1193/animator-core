// Import boundary between the live deck (core/src/deck) and the video pipeline (spec, timing, captions and the rest
// of core/src). The two engines share a set of modules and never import each other:
//   rule 1  an edge leaving core/src/deck/** reaches only a shared module: kit/, runtime/, thai/, audio/, tts/, util/,
//           assets/, credentials.ts or render/hyperframes.ts (tts, util and credentials.ts are on the list ahead of the
//           narration move into deck/; assets/ for the icon fetch and cache). Anything else fails with file:line and the
//           specifier: spec/, timing/, captions/, the rest of render/, check/, media/, sfx/, cli/, eval/, or a path
//           outside core/src.
//   rule 2  nothing in the video pipeline imports anything under deck/: core/src/{spec,timing,captions,render}/**,
//           render/hyperframes.ts aside (the one render module the deck may import, so it is shared, not pipeline).
//   rule 3  nothing under core/src/kit/** imports anything under deck/ (the kit is the look both engines share).
// The rules cover direct edges only. Shared modules type-import the pipeline today: runtime/types.ts,
// runtime/safe-area.ts and runtime/captions-layer.ts import spec and captions types, tts/* imports spec types,
// audio/mix.ts a timing type. That is allowed; a transitive rule would fail on day one.
// Every .ts under core/src is read as source text. An edge is any relative specifier after `from`, `import`,
// `import(` or `require(`, so it catches import ... from, import type, export ... from, import "x", import("x") and
// typeof import("x"), across line breaks. Comments are not stripped: a specifier quoted in a comment counts as an edge,
// which fails loudly rather than hiding one. The last tests keep the parser honest (a parser that finds nothing passes
// every rule).
import { test, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

/** Where an edge leaving deck/ may land: a shared directory (anything under it) or a shared file. Paths under core/src. */
const DECK_MAY_REACH = ["kit", "runtime", "thai", "audio", "tts", "util", "assets", "credentials.ts", "render/hyperframes.ts"];
/** The video pipeline that must never import deck/: these directories, less the shared files in PIPELINE_SHARED. */
const PIPELINE = ["spec", "timing", "captions", "render"];
/** Files under PIPELINE that the deck may import (they are on DECK_MAY_REACH): shared, not pipeline. */
const PIPELINE_SHARED = ["render/hyperframes.ts"];
/** `rel` (a path under core/src) is part of the video pipeline. */
const inPipeline = (rel: string) => PIPELINE.some((p) => under(rel, p)) && !PIPELINE_SHARED.some((p) => under(rel, p));

/** A relative specifier after from / import / import( / require(, with its 1-based line. */
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*(["'])(\.\.?\/[^"'\n]*)\1/g;

function specifiers(text: string): { spec: string; line: number }[] {
  return [...text.matchAll(SPECIFIER)].map((m) => ({ spec: m[2]!, line: text.slice(0, m.index).split("\n").length }));
}

interface Edge { from: string; line: number; spec: string; to: string } // from, to: posix paths relative to core/src

/** `rel` is `p` itself or lies under the directory `p`. */
const under = (rel: string, p: string) => rel === p || rel.startsWith(p + "/");
const posix = (p: string) => p.split("\\").join("/");

function edges(): Edge[] {
  const files = (readdirSync(SRC, { recursive: true }) as string[]).map(posix).filter((f) => f.endsWith(".ts")).sort();
  return files.flatMap((from) =>
    specifiers(readFileSync(join(SRC, from), "utf8")).map(({ spec, line }) => ({
      from,
      line,
      spec,
      to: posix(relative(SRC, resolve(SRC, dirname(from), spec))),
    })),
  );
}

const ALL = edges();
const show = (e: Edge) => `${e.from}:${e.line} imports "${e.spec}" (${e.to})`;
const leavingDeck = ALL.filter((e) => under(e.from, "deck") && !under(e.to, "deck"));

test("rule 1: an edge leaving core/src/deck reaches only a shared module", () => {
  expect(leavingDeck.filter((e) => !DECK_MAY_REACH.some((p) => under(e.to, p))).map(show)).toEqual([]);
});

test("rule 2: spec, timing, captions and render (render/hyperframes.ts aside) never import deck", () => {
  expect(ALL.filter((e) => inPipeline(e.from) && under(e.to, "deck")).map(show)).toEqual([]);
  // the pipeline side is what it says: every render module but the shared one, and nothing outside the four
  expect(["spec/load.ts", "timing/build.ts", "captions/chunk.ts", "render/plan.ts", "render/write.ts"].every(inPipeline)).toBe(true);
  expect(["render/hyperframes.ts", "deck/browser.ts", "kit/util.ts", "cli/anim.ts", "renderer.ts"].some(inPipeline)).toBe(false);
  expect(PIPELINE_SHARED.every((f) => DECK_MAY_REACH.includes(f) && existsSync(join(SRC, f)))).toBe(true);
});

test("rule 3: the kit never imports deck", () => {
  expect(ALL.filter((e) => under(e.from, "kit") && under(e.to, "deck")).map(show)).toEqual([]);
});

test("the scan is not vacuous: real edges of every import kind are found and resolve to files", () => {
  expect(leavingDeck.length).toBeGreaterThanOrEqual(40);
  const has = (from: string, to: string) => ALL.some((e) => e.from === from && e.to === to);
  expect(has("deck/browser.ts", "render/hyperframes.ts")).toBe(true); // value import
  expect(has("deck/media.ts", "audio/probe.ts")).toBe(true); // value import
  expect(has("deck/runtime/driver.ts", "kit/util.ts")).toBe(true); // import type
  expect(has("deck/index.ts", "kit/index.ts")).toBe(true); // export * from
  expect(ALL.filter((e) => !existsSync(join(SRC, e.to))).map(show)).toEqual([]);
});

test("the parser catches every import kind, across lines, and skips package specifiers", () => {
  const src = [
    'import { a } from "./a.ts";', // 1
    "import type { B } from './b.ts';", // 2
    "import {", // 3
    "  c,", // 4
    "  type D,", // 5
    '} from "../c.ts";', // 6
    'export * from "./e.ts";', // 7
    'export type { F } from "./f.ts";', // 8
    'import "./g.css";', // 9
    'const h = await import("../h.ts");', // 10
    'type I = typeof import("./i.ts");', // 11
    'import { gsap } from "gsap";', // 12
    'import { join } from "node:path";', // 13
    'const j = require("./j.ts");', // 14
    "export {", // 15
    "  k,", // 16
    '} from "./k.ts";', // 17
  ].join("\n");
  expect(specifiers(src)).toEqual([
    { spec: "./a.ts", line: 1 },
    { spec: "./b.ts", line: 2 },
    { spec: "../c.ts", line: 6 },
    { spec: "./e.ts", line: 7 },
    { spec: "./f.ts", line: 8 },
    { spec: "./g.css", line: 9 },
    { spec: "../h.ts", line: 10 },
    { spec: "./i.ts", line: 11 },
    { spec: "./j.ts", line: 14 },
    { spec: "./k.ts", line: 17 },
  ]);
});
