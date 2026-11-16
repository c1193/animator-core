import { dirname, extname, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import type { BeatSpec, MediaSpec, SequenceSpec, VideoSpec } from "./types.ts";
import { CAPTION_FONT_PX, SAFE_AREA } from "../runtime/safe-area.ts";
import { parseNarration, type Sentence } from "./cues.ts";
import { loadSfxConfig } from "../sfx/library.ts";
import type { SfxConfig } from "../sfx/types.ts";

export interface LoadedSentence {
  sequenceId: string;
  beatId: string;
  sentence: Sentence;
  /** a soundbite beat's sentence: its audio is this window of the file (never the TTS) */
  soundbite?: { file: string; from: number; to: number; gainDb: number };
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

/** Media files that are a single image (re-encoded upright once, no frames extracted); every other extension is a video. */
export const STILL_EXTS = [".jpg", ".jpeg", ".png", ".webp"];

export function isStill(file: string): boolean {
  return STILL_EXTS.includes(extname(file).toLowerCase());
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Validates `seq.media` in place (files resolved against `dir`). Files must exist only when `mustExist`. */
function loadMedia(seq: SequenceSpec, dir: string, mustExist: boolean): void {
  if (seq.media === null) delete seq.media; // `media:` with every entry commented out
  if (seq.media === undefined) return;
  if (!isObj(seq.media)) fail(`sequence ${seq.id} media must map ids to { file, from?, to? }`);
  const out: Record<string, MediaSpec> = {};
  for (const [id, raw] of Object.entries(seq.media as Record<string, unknown>)) {
    const bad = (msg: string): never => fail(`sequence ${seq.id} media "${id}"${msg}`);
    if (!isObj(raw)) bad(" must be a mapping: { file, from?, to? }");
    const m = raw as Record<string, unknown>;
    const extra = Object.keys(m).find((k) => k !== "file" && k !== "from" && k !== "to");
    if (extra) bad(`: unknown key "${extra}" (allowed: file, from, to)`);
    if (typeof m.file !== "string" || m.file.trim() === "") bad(": file must be a non-empty path (relative to video.yaml)");
    const file = resolve(dir, m.file as string);
    if (isStill(file)) {
      if (m.from !== undefined || m.to !== undefined) bad(`: a still (${STILL_EXTS.join(", ")}) takes no from/to`);
      out[id] = { file };
    } else {
      const { from, to } = m;
      if (!isNum(from) || !isNum(to)) bad(": a video needs from and to (seconds in the file)");
      if (!((from as number) >= 0 && (from as number) < (to as number))) bad(`: needs 0 <= from < to, got from ${from}, to ${to}`);
      out[id] = { file, from: from as number, to: to as number };
    }
    if (mustExist && !existsSync(file)) bad(`: file not found: ${file}`);
  }
  seq.media = out;
}

/**
 * A soundbite beat's one sentence: display = the subtitle, whitespace collapsed, otherwise as written (no cue or tag
 * parsing: `[applause]` is shown). Its window comes from the sequence's (already validated) media item.
 */
function soundbiteSentence(seq: SequenceSpec, beat: BeatSpec): LoadedSentence {
  const bad = (msg: string): never => fail(`beat ${beat.id} soundbite${msg}`);
  const sb = beat.soundbite as unknown;
  if (!isObj(sb)) bad(" must be a mapping: { media, subtitle, gainDb? }");
  const o = sb as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => k !== "media" && k !== "subtitle" && k !== "gainDb");
  if (extra) bad(`: unknown key "${extra}" (allowed: media, subtitle, gainDb)`);
  const media = seq.media ?? {};
  const item = typeof o.media === "string" ? media[o.media] : undefined;
  if (!item) {
    const declared = Object.keys(media);
    bad(`: no media "${String(o.media)}" in sequence ${seq.id} (declared: ${declared.length ? declared.join(", ") : "none"})`);
  }
  if (isStill(item!.file)) bad(`: media "${o.media}" is a still; a soundbite needs a video with from/to`);
  const display = typeof o.subtitle === "string" ? o.subtitle.replace(/\s+/g, " ").trim() : "";
  if (display === "") bad(": subtitle must be a non-empty string (what the captions show)");
  if (o.gainDb !== undefined && !isNum(o.gainDb)) bad(`: gainDb must be a number, got ${String(o.gainDb)}`);
  return {
    sequenceId: seq.id,
    beatId: beat.id,
    sentence: { id: `${beat.id}#0`, display, cues: [], tags: [] },
    soundbite: { file: item!.file, from: item!.from!, to: item!.to!, gainDb: (o.gainDb as number | undefined) ?? 0 },
  };
}

const CAPTION_KEYS = ["maxGraphemes", "breakAt", "align", "fontPx", "bottomPx", "maxWidthPx", "fit", "minFontPx"];

/** Validates meta.captions in place (aspect already checked). A key left empty (YAML null) counts as absent. */
function loadCaptions(m: VideoSpec["meta"]): void {
  if (!isObj(m.captions)) fail(`meta.captions must be a mapping like { maxGraphemes: 30 }, got ${JSON.stringify(m.captions)}`);
  const c = m.captions as Record<string, unknown>;
  const extra = Object.keys(c).find((k) => !CAPTION_KEYS.includes(k));
  if (extra) fail(`meta.captions: unknown key "${extra}" (allowed: ${CAPTION_KEYS.join(", ")})`);
  for (const k of CAPTION_KEYS) if (c[k] === null) delete c[k];
  const got = (v: unknown) => `got ${JSON.stringify(v)}`;
  const { maxGraphemes: g, breakAt, align, fontPx, bottomPx, maxWidthPx, fit, minFontPx } = c;
  if (g !== undefined && !(Number.isInteger(g) && (g as number) >= 12 && (g as number) <= 80)) fail(`meta.captions.maxGraphemes must be an integer in 12..80, ${got(g)}`);
  if (breakAt !== undefined && breakAt !== "phrase") fail(`meta.captions.breakAt must be "phrase" (left out: greedy fill), ${got(breakAt)}`);
  if (align !== undefined && align !== "rail" && align !== "frame") fail(`meta.captions.align must be "rail" or "frame", ${got(align)}`);
  if (fontPx !== undefined && !(Number.isInteger(fontPx) && (fontPx as number) >= 24 && (fontPx as number) <= 160)) {
    fail(`meta.captions.fontPx must be an integer in 24..160, ${got(fontPx)}`);
  }
  if (bottomPx !== undefined) {
    if (!isNum(bottomPx)) fail(`meta.captions.bottomPx must be a number of px (frame bottom to plate bottom), ${got(bottomPx)}`);
    const min = SAFE_AREA[m.aspect].bottom;
    if ((bottomPx as number) < min) {
      fail(`meta.captions.bottomPx must be at least ${min} (the ${m.aspect} safe bottom inset, --safe-bottom), got ${bottomPx}: ` +
        "a plate lower than that sits under the platform UI");
    }
  }
  if (maxWidthPx !== undefined && !(isNum(maxWidthPx) && (maxWidthPx as number) > 0)) fail(`meta.captions.maxWidthPx must be a positive number of px, ${got(maxWidthPx)}`);
  if (fit !== undefined && fit !== "shrink") fail(`meta.captions.fit must be "shrink" (left out: off), ${got(fit)}`);
  // Validated with or without fit, so fit can be switched off on its own; it only takes effect with fit: shrink.
  if (minFontPx !== undefined) {
    if (!(Number.isInteger(minFontPx) && (minFontPx as number) >= 24 && (minFontPx as number) <= 160)) {
      fail(`meta.captions.minFontPx must be an integer in 24..160, ${got(minFontPx)}`);
    }
    const font = (fontPx as number | undefined) ?? CAPTION_FONT_PX[m.aspect];
    if ((minFontPx as number) > font) {
      fail(`meta.captions.minFontPx must not exceed the caption font size, ${font} (${fontPx !== undefined ? "fontPx" : `the ${m.aspect} --fs-caption`}), got ${minFontPx}`);
    }
  }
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
  if (m.captions === null) delete m.captions; // an empty `captions:` is no captions settings
  if (m.captions !== undefined) loadCaptions(m);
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
    loadMedia(seq, dir, !selected || selected.has(seq.id));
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
      if (beat.soundbite !== undefined && beat.soundbite !== null) {
        if (beat.narration !== undefined && beat.narration !== null) fail(`beat ${beat.id}: narration and soundbite are mutually exclusive`);
        sentences.push(soundbiteSentence(seq, beat));
        continue;
      }
      const parsed = parseNarration(beat.id, beat.narration ?? "");
      if (parsed.length === 0) fail(`beat ${beat.id} has no narration (or soundbite)`);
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
