import { dirname, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import type { VideoSpec } from "./types.ts";
import { parseNarration, type Sentence } from "./cues.ts";
import { loadSfxConfig } from "../sfx/library.ts";
import type { SfxConfig } from "../sfx/types.ts";

export interface LoadedSentence {
  sequenceId: string;
  beatId: string;
  sentence: Sentence;
}

export interface LoadedSpec {
  spec: VideoSpec;
  dir: string;
  sentences: LoadedSentence[];
  lexicon: Record<string, string>;
  dictPaths: string[];
  /** the sfx library and bus gain: only when the spec places sound effects or has a library */
  sfx?: SfxConfig;
}

const CORE_DICT = resolve(import.meta.dir, "../../thai/dict.txt");

function fail(msg: string): never {
  throw new Error(`video spec: ${msg}`);
}

export interface LoadOpts {
  /** Keep only these sequence ids (spec order, deduped). Every sequence is still validated, but only selected
   *  worlds must exist, so one sequence can be iterated on before the others are written. Unknown id: throws. */
  sequences?: string[];
}

export async function loadVideoSpec(path: string, opts: LoadOpts = {}): Promise<LoadedSpec> {
  const abs = resolve(path);
  const dir = dirname(abs);
  const spec = parse(readFileSync(abs, "utf8")) as VideoSpec;
  if (!spec?.meta) fail("missing meta");
  const m = spec.meta;
  if (m.aspect !== "16:9" && m.aspect !== "9:16") fail(`aspect must be "16:9" or "9:16", got ${m.aspect}`);
  if (!Number.isInteger(m.fps) || m.fps <= 0) fail(`fps must be a positive integer, got ${m.fps}`);
  if (!m.voice?.provider || !m.voice.model || !m.voice.voice) fail("meta.voice needs provider, model, voice");
  if (!Array.isArray(spec.sequences) || spec.sequences.length === 0) fail("no sequences");
  const selected = opts.sequences && new Set(opts.sequences);
  if (selected?.size === 0) fail("no sequences selected");

  const seqIds = new Set<string>();
  const beatIds = new Set<string>();
  const sentences: LoadedSentence[] = [];
  for (const seq of spec.sequences) {
    if (!seq.id) fail("sequence without id");
    if (seqIds.has(seq.id)) fail(`duplicate sequence id ${seq.id}`);
    seqIds.add(seq.id);
    if (!seq.world) fail(`sequence ${seq.id} has no world`);
    seq.world = resolve(dir, seq.world);
    if ((!selected || selected.has(seq.id)) && !existsSync(seq.world)) fail(`sequence ${seq.id} world not found: ${seq.world}`);
    seq.transitionOut ??= "cut";
    if (seq.transitionOut !== "cut" && seq.transitionOut !== "fade") fail(`sequence ${seq.id} transitionOut must be cut|fade`);
    if (seq.tail !== undefined && !(typeof seq.tail === "number" && seq.tail >= 0 && seq.tail <= 30)) fail(`sequence ${seq.id} tail must be a number of seconds in 0..30`);
    if (!Array.isArray(seq.beats) || seq.beats.length === 0) fail(`sequence ${seq.id} has no beats`);
    const cueNames = new Set<string>();
    for (const beat of seq.beats) {
      if (!beat.id) fail(`beat without id in sequence ${seq.id}`);
      if (beatIds.has(beat.id)) fail(`duplicate beat id ${beat.id}`);
      beatIds.add(beat.id);
      if (typeof beat.source !== "string" || beat.source.trim() === "") fail(`beat ${beat.id} has no source`);
      const parsed = parseNarration(beat.id, beat.narration ?? "");
      if (parsed.length === 0) fail(`beat ${beat.id} has no narration`);
      for (const s of parsed) {
        for (const c of s.cues) {
          if (cueNames.has(c.name)) fail(`duplicate cue "${c.name}" in sequence ${seq.id}`);
          cueNames.add(c.name);
        }
        sentences.push({ sequenceId: seq.id, beatId: beat.id, sentence: s });
      }
    }
  }

  // every sequence's placements, selected or not, like the rest of the spec
  const sfx = loadSfxConfig(spec, dir);

  if (selected) {
    const unknown = [...selected].filter((id) => !seqIds.has(id));
    if (unknown.length) fail(`unknown sequence ${unknown.map((id) => `"${id}"`).join(", ")}; valid ids: ${[...seqIds].join(", ")}`);
    spec.sequences = spec.sequences.filter((seq) => selected.has(seq.id));
  }

  const lexPath = resolve(dir, "lexicon.yaml");
  const lexicon: Record<string, string> = existsSync(lexPath) ? (parse(readFileSync(lexPath, "utf8")) ?? {}) : {};
  const dictPaths = [CORE_DICT];
  const localDict = resolve(dir, "dict.txt");
  if (existsSync(localDict)) dictPaths.push(localDict);

  const kept = selected ? sentences.filter((ls) => selected.has(ls.sequenceId)) : sentences;
  return sfx ? { spec, dir, sentences: kept, lexicon, dictPaths, sfx } : { spec, dir, sentences: kept, lexicon, dictPaths };
}
