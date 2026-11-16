// sfx_in_context: the candidate mixed into a real background (narration and/or music) at its cue, measured against
// that background and judged by the ear on a with/without pair.
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { dbToGain, decode, fileHash, sha256, SR, wavBytes } from "./audio.ts";
import { loudness, toMono } from "./dsp.ts";
import { DEFAULT_EAR_MODEL } from "./gemini.ts";
import { audioPart, earRuns, summarize, type EarDeps, type EarSummary } from "./listen.ts";

export interface InContextArgs {
  /** background wav/any audio: narration + music stem (or narration alone) */
  mixWav: string;
  /** where the effect starts in the background (s) */
  at: number;
  candidate: string;
  /** dB applied to the candidate (after normalizePeakDb, when given); ignored when matchRelativeDb is set */
  gainDb?: number;
  /**
   * Instead of a fixed gain: place the candidate so its max momentary loudness sits this many dB from the
   * background's speech level (e.g. -10). Compares sounds at one level; the gain it took is reported.
   */
  matchRelativeDb?: number;
  brief: string;
  negatives?: string[];
  /** set the candidate's sample peak to this first (dBFS), as the core engine does with -6; omitted: the file as is */
  normalizePeakDb?: number;
  /** snippet length (s), default 6, centred on `at` */
  windowS?: number;
  /** where the two snippets are written (default: <cache>/context/<hash>/) */
  outDir?: string;
  model?: string;
}

export interface ContextLevels {
  /** the candidate as placed (after gains): max momentary loudness (LUFS) */
  candidateLufs: number;
  /** the background over the snippet: gated integrated loudness (LUFS), i.e. the speech level when it is talking */
  backgroundLufs: number;
  /** the background in the 400 ms from the effect's start (LUFS): is there speech right there? */
  backgroundAtEventLufs: number;
  /** candidateLufs - backgroundLufs (dB): how far under (negative) or over the voice the effect sits */
  relativeDb: number;
  /** sample peak of the with-effect sum (dBFS) and whether it would clip at this gain (the real mix then limits it) */
  peakDb: number;
  clipped: boolean;
  /**
   * common gain on the written with/without pair (dB, 0 or negative): when the sum passes -1 dBFS both clips are
   * turned down together, so the ear never hears hard clipping and the relative level is unchanged
   */
  pairGainDb: number;
}

export interface InContextResult {
  candidate: string;
  snippet: { with: string; without: string; start: number; duration: number; eventAt: number };
  /** appliedDb: total dB applied to the file as is (normalisation + gain, or what matching the level took) */
  gain: { gainDb?: number; normalizePeakDb?: number; matchRelativeDb?: number; appliedDb: number };
  levels: ContextLevels;
  ear: EarSummary;
}

/** the written pair's sum never goes over -1 dBFS (see ContextLevels.pairGainDb) */
const PAIR_CEILING = dbToGain(-1);
const r2 = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
const SCORE = { type: "INTEGER", minimum: 1, maximum: 10 } as const;

export function contextPrompt(brief: string, negatives: string[], eventAt: number, duration: number): string {
  return [
    "You are the ears of a sound designer who cannot hear. Two clips follow, each about " +
      `${duration.toFixed(1)} s of the same video soundtrack (voice and/or music).`,
    `Clip A is the soundtrack alone. Clip B is the same soundtrack with ONE sound effect added at about ${eventAt.toFixed(1)} s.`,
    "Compare B with A.",
    "",
    "Step 1: describe literally what the added effect sounds like inside the mix, and say whether you could clearly pick it out (heard).",
    "",
    `Step 2, judge it. The effect's job (brief): ${brief}`,
    "SOUNDS TO AVOID (negatives):",
    negatives.length ? negatives.map((n) => `- "${n}"`).join("\n") : "- (none given)",
    "",
    "Scores are integers from 1 to 10:",
    "- masksSpeech: how much it covers or blurs the words at that moment (1 = every word stays clear).",
    "- sticksOut: how much it jumps out as too loud or too prominent for this mix (1 = sits naturally, 10 = jarring). A good effect is noticed but never startles.",
    "- contextFit: how well it serves the brief in this mix.",
    "- annoyance: how irritating it would be if it came back 10 times in this video (10 = very).",
    "- vocalLike: how much the effect resembles a human or animal vocal or mouth sound: gulp, swallow, voice, hum, lip smack (1 = not at all).",
    "- tonal: how much the effect has a clear musical pitch or tone (1 = pure noise texture).",
    "- matchesNegative: the negatives, copied exactly, that the effect resembles (empty if none).",
    "",
    "Be strict and literal: judge what you hear in clip B against clip A.",
  ].join("\n");
}

export function contextSchema(negatives: string[]): object {
  const keys = ["description", "heard", "masksSpeech", "sticksOut", "contextFit", "sources", "annoyance", "vocalLike", "tonal", "matchesNegative"];
  return {
    type: "OBJECT",
    properties: {
      description: { type: "STRING", description: "literal description of the added effect inside the mix" },
      heard: { type: "BOOLEAN", description: "could you clearly pick out the added effect in clip B" },
      masksSpeech: SCORE, sticksOut: SCORE, contextFit: SCORE,
      sources: { type: "ARRAY", items: { type: "STRING" }, description: "closest everyday sources of the effect" },
      annoyance: SCORE, vocalLike: SCORE, tonal: SCORE,
      matchesNegative: { type: "ARRAY", items: negatives.length ? { type: "STRING", enum: negatives } : { type: "STRING" } },
    },
    required: keys,
    propertyOrdering: keys,
  };
}

/** Background segment + placed candidate, as float channels; pure so it can be tested without files. */
export function placeCandidate(bg: Float32Array[], fx: Float32Array[], offsetS: number, gain: number): { mix: Float32Array[]; fxPlaced: Float32Array[] } {
  const n = bg[0]!.length, off = Math.round(offsetS * SR);
  const fxPlaced = bg.map(() => new Float32Array(n));
  fxPlaced.forEach((ch, c) => {
    const src = fx[Math.min(c, fx.length - 1)]!;
    for (let i = 0; i < src.length && off + i < n; i++) if (off + i >= 0) ch[off + i] = src[i]! * gain;
  });
  const mix = bg.map((ch, c) => ch.map((v, i) => v + fxPlaced[c]![i]!));
  return { mix, fxPlaced };
}

export async function inContext(a: InContextArgs, deps: EarDeps): Promise<InContextResult> {
  for (const p of [a.mixWav, a.candidate]) if (!existsSync(p)) throw new Error(`sfx_in_context: file not found: ${p}`);
  const windowS = a.windowS ?? 6;
  const start = Math.max(0, a.at - windowS / 2);
  const bg = await decode(a.mixWav, { start, duration: windowS });
  const duration = bg[0]!.length / SR;
  if (duration < 1 || a.at - start >= duration) throw new Error(`sfx_in_context: at ${a.at} s is past the end of ${a.mixWav}`);
  const fx = await decode(a.candidate);
  let peak = 0;
  for (const c of fx) for (const v of c) peak = Math.max(peak, Math.abs(v));
  if (!(peak > 0)) throw new Error(`sfx_in_context: ${a.candidate} is silent`);
  const eventAt = a.at - start;
  const backgroundLufs = loudness(bg).integratedLufs;
  let appliedDb: number;
  if (a.matchRelativeDb !== undefined) {
    if (!Number.isFinite(backgroundLufs)) throw new Error(`sfx_in_context: the background is silent around ${a.at} s; give gainDb instead`);
    appliedDb = a.matchRelativeDb - (loudness(fx).momentaryMaxLufs - backgroundLufs);
  } else if (a.gainDb !== undefined) {
    appliedDb = (a.normalizePeakDb !== undefined ? a.normalizePeakDb - 20 * Math.log10(peak) : 0) + a.gainDb;
  } else throw new Error("sfx_in_context: give gainDb (fixed gain) or matchRelativeDb (level-matched)");
  const { mix, fxPlaced } = placeCandidate(bg, fx, eventAt, dbToGain(appliedDb));

  const outDir = a.outDir ? resolve(a.outDir) : join(deps.cacheDir, "context",
    sha256(JSON.stringify([fileHash(a.mixWav), fileHash(a.candidate), a.at, appliedDb, windowS])).slice(0, 16));
  await mkdir(outDir, { recursive: true });
  let mixPeak = 0;
  for (const c of mix) for (const v of c) mixPeak = Math.max(mixPeak, Math.abs(v));
  const pairGain = Math.min(1, PAIR_CEILING / mixPeak);
  const scaled = (chs: Float32Array[]) => (pairGain < 1 ? chs.map((c) => c.map((v) => v * pairGain)) : chs);
  const heardMix = scaled(mix), heardBg = scaled(bg);
  const withWav = wavBytes(heardMix), withoutWav = wavBytes(heardBg);
  const withPath = join(outDir, "with.wav"), withoutPath = join(outDir, "without.wav");
  await Promise.all([Bun.write(withPath, withWav), Bun.write(withoutPath, withoutWav)]);

  const e0 = Math.round(eventAt * SR);
  const candidateLufs = loudness(fxPlaced).momentaryMaxLufs;
  const backgroundAtEventLufs = loudness(bg.map((c) => c.subarray(e0, e0 + Math.round(0.4 * SR)))).integratedLufs;
  const levels: ContextLevels = {
    candidateLufs: r2(candidateLufs), backgroundLufs: r2(backgroundLufs), backgroundAtEventLufs: r2(backgroundAtEventLufs),
    relativeDb: r2(candidateLufs - backgroundLufs), peakDb: r2(20 * Math.log10(mixPeak)), clipped: mixPeak >= 1,
    pairGainDb: r2(20 * Math.log10(pairGain)),
  };

  const negatives = a.negatives ?? [];
  const model = a.model ?? DEFAULT_EAR_MODEL;
  const prompt = contextPrompt(a.brief, negatives, eventAt, duration);
  const mono = (chs: Float32Array[]) => wavBytes([toMono(chs)]);
  const { runs, cached } = await earRuns(deps, {
    model, schema: contextSchema(negatives), negatives, context: true,
    parts: [{ text: prompt }, { text: "Clip A (soundtrack alone):" }, audioPart(mono(heardBg)),
      { text: `Clip B (with the effect at ~${eventAt.toFixed(1)} s):` }, audioPart(mono(heardMix))],
    keyParts: [sha256(withWav), sha256(withoutWav), prompt],
  });
  const ear: EarSummary = { model, runs, cached, ...summarize(runs, ["contextFit", "masksSpeech", "sticksOut", "annoyance", "vocalLike", "tonal"]) };
  return {
    candidate: a.candidate,
    snippet: { with: withPath, without: withoutPath, start: r2(start), duration: r2(duration), eventAt: r2(eventAt) },
    gain: a.matchRelativeDb !== undefined
      ? { matchRelativeDb: a.matchRelativeDb, appliedDb: r2(appliedDb) }
      : { gainDb: a.gainDb, ...(a.normalizePeakDb !== undefined ? { normalizePeakDb: a.normalizePeakDb } : {}), appliedDb: r2(appliedDb) },
    levels,
    ear,
  };
}
