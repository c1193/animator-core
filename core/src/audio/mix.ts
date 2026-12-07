import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TimingPlan } from "../timing/build.ts";
import { filterComplexFromFile, probeDuration, run } from "./probe.ts";

const SR = 48000;
const LRA = 11;

export interface MusicBed { path: string; gainDb: number; duck: boolean }
export interface FinalizeOpts {
  targetLufs: number;
  truePeak: number;
  music?: MusicBed;
  /** SFX bus (buildSfxTrack), summed after the bed's ducking so it never ducks the bed; already at its final gain */
  sfx?: string;
}

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "anim-mix-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Mono 48 kHz PCM: each sentence wav delayed (in samples) to its absolute start and summed with amix normalize=0,
 * then padded/trimmed to exactly timing.duration. The graph goes through a script file so 60+ sentences are fine.
 */
export async function buildNarrationTrack(timing: TimingPlan, outWav: string): Promise<void> {
  const { sentences } = timing;
  if (sentences.length === 0) throw new Error("buildNarrationTrack: timing has no sentences");
  const total = Math.round(timing.duration * SR);
  if (total <= 0) throw new Error(`buildNarrationTrack: bad duration ${timing.duration}`);

  const graph = sentences.map((s, i) =>
    `[${i}:a]aresample=${SR},aformat=channel_layouts=mono,adelay=delays=${Math.max(0, Math.round(s.start * SR))}S:all=1[s${i}];`);
  graph.push(`${sentences.map((_, i) => `[s${i}]`).join("")}amix=inputs=${sentences.length}:normalize=0:duration=longest,` +
    `apad=whole_len=${total},atrim=end_sample=${total}[out]`);

  await withTmp(async (dir) => {
    const script = join(dir, "narration.filter");
    writeFileSync(script, graph.join("\n"));
    await run(["ffmpeg", "-v", "error", "-y", ...sentences.flatMap((s) => ["-i", resolve(s.wavPath)]),
      ...(await filterComplexFromFile(script)), "-map", "[out]", "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "1", outWav]);
  });
}

export interface LoudnormMeasure {
  input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string;
  output_i: string; normalization_type: string;
}

/** What finalizeAudio did, for logs and report.json. */
export interface LoudnessReport {
  /** loudnorm pass 1 on the premix, before any limiting (LUFS, dBTP, LU) */
  input: { i: number; tp: number; lra: number };
  /**
   * Gain from the premix and alimiter ceiling (dB, dBFS) of the last limiter that ran, when the premix was too peaky
   * for linear gain; else null
   */
  limiter: { gainDb: number; ceilingDb: number } | null;
  /** "linear" (loudnorm pass 2) or "static" (one volume gain, when loudnorm would have gone dynamic); never dynamic */
  normalizationType: "linear" | "static";
  /**
   * What was written. linear: i is loudnorm pass 2's own measure; tp is the true peak, i.e. the source's measured true
   * peak plus the linear gain applied (loudnorm's linear-mode output_tp is only a sample peak). static: both measured
   * on the written file.
   */
  output: { i: number; tp: number };
}

/**
 * Transparent look-ahead peak limiter. level=0: no auto make-up gain. latency=1: compensates the look-ahead delay,
 * which would otherwise shift the whole mix late by the attack time.
 */
const LIMITER_OPTS = "attack=5:release=50:level=0:latency=1";
/**
 * alimiter only sees sample peaks; it runs at 4× the rate (as loudnorm measures true peak) so peaks that fall
 * between 48 kHz samples are limited too.
 */
const LIMIT_OVERSAMPLE = 4 * SR;
/** Ceiling headroom under the true-peak target (resampling back to 48 kHz can add a little overshoot). */
const LIMIT_MARGIN_DB = 0.5;
const LIMIT_TRIES = 3;

const round2 = (x: number): number => Math.round(x * 100) / 100;

function loudnormJson(stderr: string): LoudnormMeasure {
  const json = stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1);
  if (!json) throw new Error(`loudnorm: no JSON in output: ${stderr.slice(-500)}`);
  return JSON.parse(json);
}

/** loudnorm pass 1 on `wav` (`target`: "I=..:TP=..:LRA=.."; the input_* values do not depend on it). */
export async function measureLoudness(wav: string, target: string): Promise<LoudnormMeasure> {
  // loudnorm prints its JSON at info level: no "-v error"
  const r = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav, "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"]);
  return loudnormJson(r.stderr);
}

/** dB by which linear gain to the loudness target would push the true peak past its limit (> 0: loudnorm goes dynamic). */
function tpExcess(ms: LoudnormMeasure, opts: FinalizeOpts): number {
  return Number(ms.input_tp) + (opts.targetLufs - Number(ms.input_i)) - opts.truePeak;
}

/**
 * Stereo 48 kHz WAV. Narration (plus optional looped music bed, gain-adjusted and optionally ducked by a
 * sidechain keyed on the narration, plus an optional SFX bus summed after the ducking) is premixed to float, then
 * two-pass loudnorm: measure, then linear with the measured values. Loudnorm sees the final stereo mix so the target
 * holds for what is written.
 *
 * Speech whose crest is too high for linear gain (e.g. -22 LUFS with -8.5 dBTP peaks, target -14 / -1.5) would make
 * loudnorm silently fall back to dynamic, AGC-like mode. So when pass 1 shows that, the premix is pre-gained to
 * the target and peak-limited (alimiter, 4× oversampled) to LIMIT_MARGIN_DB under the true-peak target, then
 * re-measured; overshoot left by the loudness the limiter removed tightens the ceiling (up to LIMIT_TRIES passes,
 * each from the premix).
 *
 * If pass 2 still is not linear (LRA > 11, e.g. a bed-only tail or hold inside the -20 LU gate), its output is
 * dropped for a static gain to the target on the same source (limited again at the ceiling if needed), measured on
 * what is written. Only a final I more than 1 LU off the target throws, and then nothing is written.
 */
export async function finalizeAudio(narrationWav: string, outWav: string, opts: FinalizeOpts): Promise<LoudnessReport> {
  const target = `I=${opts.targetLufs}:TP=${opts.truePeak}:LRA=${LRA}`;
  return withTmp(async (dir) => {
    const premix = join(dir, "premix.wav");
    const inputs = ["-i", narrationWav];
    // Narration (+ ducked bed) ends in [out]; with SFX it ends in [main] and the SFX bus is summed onto it into [out].
    const out = opts.sfx ? "main" : "out";
    let graph = `[0:a]aresample=${SR},aformat=channel_layouts=stereo[${out}]`;
    const m = opts.music;
    if (m) {
      const n = Math.round((await probeDuration(narrationWav)) * SR);
      inputs.push("-stream_loop", "-1", "-i", m.path);
      graph =
        `[0:a]aresample=${SR},aformat=channel_layouts=stereo${m.duck ? ",asplit=2[narr][key]" : "[narr]"};` +
        `[1:a]aresample=${SR},aformat=channel_layouts=stereo,atrim=end_sample=${n},volume=${m.gainDb}dB` +
        (m.duck ? "[bedraw];[bedraw][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[bed];" : "[bed];") +
        `[narr][bed]amix=inputs=2:normalize=0:duration=first[${out}]`;
    }
    if (opts.sfx) {
      const k = m ? 2 : 1;
      inputs.push("-i", opts.sfx);
      graph += `;[${k}:a]aresample=${SR},aformat=channel_layouts=stereo[sfx];[main][sfx]amix=inputs=2:normalize=0:duration=first[out]`;
    }
    await run(["ffmpeg", "-v", "error", "-y", ...inputs, "-filter_complex", graph, "-map", "[out]",
      "-c:a", "pcm_f32le", "-ar", String(SR), "-ac", "2", premix]);

    const first = await measureLoudness(premix, target);
    if (!Number.isFinite(Number(first.input_i))) throw new Error(`finalizeAudio: ${narrationWav} is silent`);

    let src = premix;
    let ms = first;
    let limiter: LoudnessReport["limiter"] = null;
    // Limiting also lowers I, which loudnorm then adds back as gain: tighten the ceiling by whatever overshoot is left.
    for (let k = 0; k < LIMIT_TRIES && tpExcess(ms, opts) > 0; k++) {
      const ceilingDb: number = limiter ? round2(limiter.ceilingDb - tpExcess(ms, opts) - LIMIT_MARGIN_DB) : opts.truePeak - LIMIT_MARGIN_DB;
      limiter = { gainDb: round2(opts.targetLufs - Number(first.input_i)), ceilingDb };
      src = join(dir, "limited.wav");
      await run(["ffmpeg", "-v", "error", "-y", "-i", premix,
        "-af", `volume=${limiter.gainDb}dB,aresample=${LIMIT_OVERSAMPLE},` +
          `alimiter=limit=${(10 ** (ceilingDb / 20)).toFixed(5)}:${LIMITER_OPTS},aresample=${SR}`,
        "-c:a", "pcm_f32le", "-ar", String(SR), src]);
      ms = await measureLoudness(src, target);
    }

    const input = { i: Number(first.input_i), tp: Number(first.input_tp), lra: Number(first.input_lra) };
    const measured = `measured_I=${ms.input_i}:measured_TP=${ms.input_tp}:measured_LRA=${ms.input_lra}` +
      `:measured_thresh=${ms.input_thresh}:offset=${ms.target_offset}`;
    const final = join(dir, "final.wav");
    const pass2 = await run(["ffmpeg", "-hide_banner", "-nostats", "-y", "-i", src,
      "-af", `loudnorm=${target}:${measured}:linear=true:print_format=json,aresample=${SR}`,
      "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "2", final]);
    const o = loudnormJson(pass2.stderr);
    if (o.normalization_type === "linear") {
      copyFileSync(final, outWav);
      return {
        input,
        limiter,
        normalizationType: "linear",
        output: { i: Number(o.output_i), tp: round2(Number(ms.input_tp) + opts.targetLufs - Number(ms.input_i)) },
      };
    }
    // loudnorm would go dynamic (AGC-like pumping), e.g. LRA > 11 from a bed-only tail: one static gain instead.
    const s = await staticGain(src, ms, final, target, opts);
    if (Math.abs(s.i - opts.targetLufs) > 1) {
      throw new Error(`finalizeAudio: static gain missed the target: ${s.i} LUFS, ${s.tp} dBTP (target ${opts.targetLufs} ` +
        `LUFS; loudnorm would have gone ${o.normalization_type}: measured I ${ms.input_i} LUFS, TP ${ms.input_tp} dBTP, LRA ${ms.input_lra} LU)`);
    }
    copyFileSync(final, outWav);
    return {
      input,
      limiter: s.ceilingDb === undefined ? limiter : { gainDb: round2((limiter?.gainDb ?? 0) + s.gainDb), ceilingDb: s.ceilingDb },
      normalizationType: "static",
      output: { i: s.i, tp: s.tp },
    };
  });
}

/**
 * `src` (measured `ms`) to stereo 48 kHz s16 `outWav` at gain = target − I. Should that gain put the true peak over
 * the target (only if the limiter loop above ran out of tries), the same 4× oversampled limiter runs after it at
 * LIMIT_MARGIN_DB under the target. Returns what it applied and the written file's own measure (LUFS, dBTP).
 */
async function staticGain(src: string, ms: LoudnormMeasure, outWav: string, target: string, opts: FinalizeOpts):
  Promise<{ gainDb: number; ceilingDb?: number; i: number; tp: number }> {
  const gainDb = round2(opts.targetLufs - Number(ms.input_i));
  const ceilingDb = Number(ms.input_tp) + gainDb > opts.truePeak ? opts.truePeak - LIMIT_MARGIN_DB : undefined;
  const limit = ceilingDb === undefined ? "" : `,aresample=${LIMIT_OVERSAMPLE},` +
    `alimiter=limit=${(10 ** (ceilingDb / 20)).toFixed(5)}:${LIMITER_OPTS},aresample=${SR}`;
  await run(["ffmpeg", "-v", "error", "-y", "-i", src, "-af", `volume=${gainDb}dB${limit}`,
    "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "2", outWav]);
  const m = await measureLoudness(outWav, target);
  return { gainDb, ceilingDb, i: Number(m.input_i), tp: Number(m.input_tp) };
}

async function videoDuration(path: string): Promise<number> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", path]);
  const d = Number(stdout.trim());
  return Number.isFinite(d) && d > 0 ? d : probeDuration(path);
}

/** Copies the video stream, AAC 192k audio padded with silence or trimmed to the video's duration (no -shortest). */
export async function muxVideoAudio(videoMp4: string, audioWav: string, outMp4: string): Promise<void> {
  const d = await videoDuration(videoMp4);
  await run(["ffmpeg", "-v", "error", "-y", "-i", videoMp4, "-i", audioWav, "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "copy", "-af", `apad=whole_dur=${d},atrim=end=${d}`, "-c:a", "aac", "-b:a", "192k", outMp4]);
}
