// On-screen text of a deck: collected from deck.yaml and scene `texts`, then segmented at build.
// Node code. Thai strings go through PyThaiNLP (needs uv); every other string is split on whitespace in JS.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { segmentTexts } from "../thai/segment.ts";
import { hasThai, splitPlain } from "./runtime/text.ts";
import { LAYOUT_FILES, LAYOUT_MARKS, type LoadedDeck, type SlideSpec } from "./spec.ts";

export { hasThai, splitPlain };

const CORE_DICT = resolve(import.meta.dir, "../../thai/dict.txt");

/** String leaves of `v`, except those at a `skip` path ("src", "items[].icon": file paths, not text). */
function stringLeaves(v: unknown, at: string, skip: string[], out: string[]): void {
  if (skip.includes(at)) return;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringLeaves(x, `${at}[]`, skip, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) stringLeaves(x, at ? `${at}.${k}` : k, skip, out);
}

/**
 * A scene module's `texts` export (imported in Bun: scenes do not touch the DOM at module top level). `params` is
 * what a function-valued `texts` receives: the slide's params for a scene slide, none for an art scene.
 */
async function sceneTexts(slide: SlideSpec, scene: string, params: Record<string, unknown>): Promise<string[]> {
  const m = (await import(pathToFileURL(scene).href)) as { texts?: unknown };
  const texts = typeof m.texts === "function" ? (m.texts as (p: Record<string, unknown>) => unknown)(params) : m.texts;
  if (texts === undefined) return [];
  if (!Array.isArray(texts) || texts.some((t) => typeof t !== "string")) {
    throw new Error(`slide "${slide.id}": export "texts" must be a string array, or a function of params returning one (${scene})`);
  }
  return texts as string[];
}

/**
 * Every string leaf of meta.brand, slide title/tag/footnote and slide params, plus the `texts` of each scene module
 * and of each art scene (`art.scene`). Unique, in first-seen order. Notes are left out (they never go through th()),
 * and so are file paths (brand.logo, the LAYOUT_FILES fields, `art`), which are absolute after loading and never
 * shown, and marks (LAYOUT_MARKS: a phrase of a text that is already collected).
 */
export async function collectStrings(deck: LoadedDeck): Promise<string[]> {
  const all: string[] = [];
  const footer = deck.spec.meta.brand?.footer;
  if (footer !== undefined) all.push(footer);
  for (const slide of deck.spec.slides) {
    if (slide.title !== undefined) all.push(slide.title);
    if (slide.tag !== undefined) all.push(slide.tag);
    if (slide.footnote !== undefined) all.push(slide.footnote);
    stringLeaves(slide.params, "", slide.layout ? [...LAYOUT_FILES[slide.layout], ...(LAYOUT_MARKS[slide.layout] ?? [])] : [], all);
    if (slide.scene !== undefined) all.push(...(await sceneTexts(slide, slide.scene, slide.params)));
    if (slide.art?.scene !== undefined) all.push(...(await sceneTexts(slide, slide.art.scene, {})));
  }
  return [...new Set(all)];
}

/** Thai strings through PyThaiNLP (one call, skipped when there are none), the rest through splitPlain. */
export async function segmentDeck(strings: string[], dictPaths: string[] = [CORE_DICT]): Promise<Record<string, string[]>> {
  const unique = [...new Set(strings)];
  const thai = unique.filter(hasThai);
  const segs = thai.length ? await segmentTexts(thai, dictPaths) : [];
  const thaiSegs = new Map(thai.map((t, i) => [t, segs[i]!]));
  return Object.fromEntries(unique.map((s) => [s, thaiSegs.get(s) ?? splitPlain(s)]));
}
