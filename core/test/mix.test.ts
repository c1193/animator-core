import { test, expect, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TimedSentence, TimingPlan } from "../src/timing/build.ts";
import { filterComplexFileArgs, probeDuration, run } from "../src/audio/probe.ts";
import { buildNarrationTrack, finalizeAudio, muxVideoAudio } from "../src/audio/mix.ts";

const T = 60_000; // ffmpeg-heavy tests
const dir = mkdtempSync(join(tmpdir(), "anim-mix-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const p = (name: string): string => join(dir, name);

/** Sine clip at 24 kHz mono, like prep.ts output. */
async function sine(name: string, freq: number, dur: number, gainDb = 0): Promise<string> {
  const out = p(name);
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${dur}`,
    "-af", `volume=${gainDb}dB`, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", out]);
  return out;
}

function plan(clips: { start: number; dur: number; wav: string }[], duration: number): TimingPlan {
  const sentences: TimedSentence[] = clips.map((c, i) => ({
    id: `s${i}`, sequenceId: "q", beatId: "b", start: c.start, end: c.start + c.dur, wavPath: c.wav, display: "x",
  }));
  return { duration, sentences, beats: [], sequences: [] };
}

/** silencedetect spans; `ends` are sound onsets (the EOF end that closes trailing silence is dropped). */
async function silences(wav: string): Promise<{ starts: number[]; ends: number[] }> {
  const total = await probeDuration(wav);
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav,
    "-af", "silencedetect=noise=-50dB:d=0.1", "-f", "null", "-"]);
  const starts: number[] = [], ends: number[] = [];
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+(?:e[-+]?\d+)?)/g)) {
    (m[1] === "start" ? starts : ends).push(Number(m[2]));
  }
  return { starts, ends: ends.filter((t) => t < total - 0.001) };
}

async function loudness(path: string): Promise<{ i: number; tp: number }> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", path,
    "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const i = summary.match(/I:\s+(-?[\d.]+|-inf) LUFS/);
  const tp = summary.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/);
  if (!i || !tp) throw new Error(`no ebur128 summary:\n${summary}`);
  return { i: Number(i[1].replace("-inf", "-Infinity")), tp: Number(tp[1].replace("-inf", "-Infinity")) };
}

interface Stream { codec_type: string; codec_name: string; channels?: number; sample_rate?: string; duration?: string }
async function streams(path: string): Promise<Stream[]> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries",
    "stream=codec_type,codec_name,channels,sample_rate,duration", "-of", "json", path]);
  return JSON.parse(stdout).streams;
}

const ONE_SAMPLE = 1 / 48000;

test("buildNarrationTrack places clips at 0.5 s and 2.0 s, mono 48 kHz, exact length", async () => {
  const a = await sine("a.wav", 440, 0.4);
  const b = await sine("b.wav", 660, 0.6);
  const out = p("narr2.wav");
  await buildNarrationTrack(plan([{ start: 0.5, dur: 0.4, wav: a }, { start: 2.0, dur: 0.6, wav: b }], 3.0), out);

  const { ends } = await silences(out);
  expect(ends.length).toBe(2);
  expect(Math.abs(ends[0] - 0.5)).toBeLessThanOrEqual(0.02);
  expect(Math.abs(ends[1] - 2.0)).toBeLessThanOrEqual(0.02);

  const [s] = await streams(out);
  expect(s).toMatchObject({ codec_type: "audio", codec_name: "pcm_s16le", channels: 1, sample_rate: "48000" });
  expect(Math.abs((await probeDuration(out)) - 3.0)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

test("buildNarrationTrack: one sentence at t=0 is padded to timing.duration", async () => {
  const a = await sine("one.wav", 440, 0.4);
  const out = p("narr1.wav");
  await buildNarrationTrack(plan([{ start: 0, dur: 0.4, wav: a }], 1.0), out);

  const { starts, ends } = await silences(out);
  expect(ends.length).toBe(0); // no leading silence
  expect(starts.length).toBe(1);
  expect(Math.abs(starts[0] - 0.4)).toBeLessThanOrEqual(0.02);
  expect(Math.abs((await probeDuration(out)) - 1.0)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

test("buildNarrationTrack: trims to timing.duration when the last clip runs past it", async () => {
  const a = await sine("long.wav", 440, 1.5);
  const out = p("narr-trim.wav");
  await buildNarrationTrack(plan([{ start: 0.5, dur: 1.5, wav: a }], 1.2), out);
  expect(Math.abs((await probeDuration(out)) - 1.2)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

test("buildNarrationTrack handles 70 sentences, every onset in place", async () => {
  const c = await sine("tick.wav", 880, 0.1);
  const starts = Array.from({ length: 70 }, (_, k) => 0.5 + 0.3 * k);
  const duration = starts[starts.length - 1] + 0.1 + 0.5;
  const out = p("narr70.wav");
  await buildNarrationTrack(plan(starts.map((start) => ({ start, dur: 0.1, wav: c })), duration), out);

  const { ends } = await silences(out);
  expect(ends.length).toBe(70);
  for (let k = 0; k < 70; k++) expect(Math.abs(ends[k] - starts[k])).toBeLessThanOrEqual(0.02);
  expect(Math.abs((await probeDuration(out)) - duration)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

/** ~9 s narration, clips at different levels so the loudness range is non-zero. */
async function speechLikeNarration(name: string): Promise<string> {
  const loud = await sine("loud.wav", 440, 1.2, 0);
  const soft = await sine("soft.wav", 330, 1.2, -9);
  const clips = [0.5, 2.0, 3.5, 5.0, 6.5].map((start, k) => ({ start, dur: 1.2, wav: k % 2 ? soft : loud }));
  const out = p(name);
  await buildNarrationTrack(plan(clips, 8.5), out);
  return out;
}

test("finalizeAudio: two-pass loudnorm to -14 LUFS, true peak <= -1.5, stereo 48 kHz", async () => {
  const narr = await speechLikeNarration("narr-ln.wav");
  const out = p("final.wav");
  await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 });

  const [s] = await streams(out);
  expect(s).toMatchObject({ codec_type: "audio", channels: 2, sample_rate: "48000" });
  const l = await loudness(out);
  console.log(`finalizeAudio (no music): I=${l.i} LUFS, TP=${l.tp} dBTP`);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.0);
  expect(Math.abs((await probeDuration(out)) - (await probeDuration(narr)))).toBeLessThanOrEqual(0.01);
}, T);

test("finalizeAudio: looped music bed with ducking, stereo, -14 LUFS", async () => {
  const narr = await speechLikeNarration("narr-mus.wav");
  const music = p("music.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=2.5",
    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", music]); // shorter than narration → must loop
  const out = p("final-music.wav");
  await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5, music: { path: music, gainDb: -12, duck: true } });

  expect(existsSync(out)).toBe(true);
  const [s] = await streams(out);
  expect(s).toMatchObject({ codec_type: "audio", channels: 2, sample_rate: "48000" });
  const l = await loudness(out);
  console.log(`finalizeAudio (music+duck): I=${l.i} LUFS, TP=${l.tp} dBTP`);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(Math.abs((await probeDuration(out)) - (await probeDuration(narr)))).toBeLessThanOrEqual(0.01);
}, T);

/**
 * Peaky narration like real speech (G1: −22.4 LUFS, −8.49 dBTP): a 330 Hz tone stepping between two levels every
 * 3 s (so LRA > 0) plus a 2 ms 2 kHz click every 0.75 s. About −22 LUFS and −8 dBTP once upmixed to stereo,
 * so the +8 dB linear gain to −14 LUFS alone would put the true peak near 0 dBTP.
 */
async function highCrestNarration(name: string): Promise<string> {
  const out = p(name);
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='0.168*(1-0.6*mod(floor(t/3)\\,2))*sin(2*PI*330*t) + 0.4*lt(mod(t\\,0.75)\\,0.002)*sin(2*PI*2000*t)':s=48000:d=12",
    "-ac", "1", "-c:a", "pcm_s16le", out]);
  return out;
}

test("finalizeAudio: high-crest narration is peak-limited first, so loudnorm stays linear (-14 LUFS, TP <= -1)", async () => {
  const narr = await highCrestNarration("narr-crest.wav");
  const out = p("final-crest.wav");
  const r = await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 });
  console.log(`finalizeAudio (high crest): ${JSON.stringify(r)}`);
  // Precondition (loudnorm pass 1 on the premix): linear gain alone would overshoot the true-peak target.
  expect(Math.abs(r.input.i - -22)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.input.tp - -8)).toBeLessThanOrEqual(1);
  expect(r.input.tp + (-14 - r.input.i)).toBeGreaterThan(-1.5);

  expect(r.normalizationType).toBe("linear");
  const l = await loudness(out);
  console.log(`finalizeAudio (high crest): I=${l.i} LUFS, TP=${l.tp} dBTP`);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.0);
  expect(Math.abs((await probeDuration(out)) - (await probeDuration(narr)))).toBeLessThanOrEqual(0.01);
}, T);

test("finalizeAudio: deep limiting (peaks ~5 dB over) still ends linear: the ceiling tightens for the loudness it removes", async () => {
  // Like highCrestNarration but with clicks twice as loud: limiting them also lowers I by ~0.7 dB, and the extra
  // linear gain that needs would overrun the margin of a single limiter pass.
  const narr = p("narr-deep.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='0.168*(1-0.6*mod(floor(t/3)\\,2))*sin(2*PI*330*t) + 0.8*lt(mod(t\\,0.75)\\,0.002)*sin(2*PI*2000*t)':s=48000:d=12",
    "-ac", "1", "-c:a", "pcm_s16le", narr]);
  const out = p("final-deep.wav");
  const r = await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 });
  console.log(`finalizeAudio (deep limiting): ${JSON.stringify(r)}`);
  expect(r.input.tp + (-14 - r.input.i)).toBeGreaterThan(-1.5 + 3); // precondition: > 3 dB of limiting needed
  expect(r.normalizationType).toBe("linear");
  const l = await loudness(out);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.0);
}, T);

test("finalizeAudio: peaks that live between samples (12 kHz clicks at 45° phase) are limited on true peak, linear", async () => {
  // Sample peaks of these clicks sit ~3 dB under their true peak, so a sample-peak limiter never touches them.
  const narr = p("narr-isp.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='0.168*(1-0.6*mod(floor(t/3)\\,2))*sin(2*PI*330*t) + 0.3*lt(mod(t\\,0.75)\\,0.004)*sin(2*PI*12000*t+PI/4)':s=48000:d=12",
    "-ac", "1", "-c:a", "pcm_s16le", narr]);
  const out = p("final-isp.wav");
  const r = await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 });
  console.log(`finalizeAudio (inter-sample peaks): ${JSON.stringify(r)}`);
  expect(r.input.tp + (-14 - r.input.i)).toBeGreaterThan(-1.5); // precondition: needs limiting
  expect(r.normalizationType).toBe("linear");
  const l = await loudness(out);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.0);
  // The reported output peak is the true peak (loudnorm's own linear-mode output_tp is a sample peak, ~3 dB low here).
  expect(Math.abs(r.output.tp - l.tp)).toBeLessThanOrEqual(0.3);
}, T);

/** ebur128 loudness range (LU) of a file. */
async function lra(path: string): Promise<number> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128", "-f", "null", "-"]);
  const m = stderr.slice(stderr.lastIndexOf("Summary:")).match(/LRA:\s+(-?[\d.]+) LU/);
  if (!m) throw new Error("no ebur128 LRA");
  return Number(m[1]);
}

test("finalizeAudio: 30 s voice + 12 s bed-only tail (bed gainDb -26) has LRA > 11; a static gain still lands -14 LUFS, TP <= -1.5", async () => {
  // The reviewer's case: per-sequence tail + music bed. Voice stand-in: noise "syllables" at 5 Hz in 3.4 s
  // sentences, levels 0 / -2 / -4 dB (LRA ~4.5, linear-safe on its own), silent from 30 s to 42 s.
  const narr = p("narr-tail.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='lt(t\\,30)*pow(10\\,-0.1*mod(floor(t/4)\\,3))*lt(mod(t\\,4)\\,3.4)*pow(0.5+0.5*sin(2*PI*5*t)\\,2)*(random(0)*2-1)*0.3':s=48000:d=42",
    "-ac", "1", "-c:a", "pcm_s16le", narr]);
  // Bed: a chord mastered ~8 dB hotter than the raw voice (as real music is), at gainDb -26 and ducked. In the
  // tail it comes back up to ~18 dB under the voice: inside loudnorm's -20 LU gate, so it widens LRA past 11.
  const music = p("bed-hot.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='0.25*(sin(2*PI*220*t)+sin(2*PI*277*t)+sin(2*PI*330*t))':s=44100:d=5", "-ac", "2", "-c:a", "pcm_s16le", music]);
  expect(await lra(narr)).toBeLessThanOrEqual(11); // precondition: the voice alone would stay linear

  const out = p("final-tail.wav");
  const r = await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5, music: { path: music, gainDb: -26, duck: true } });
  console.log(`finalizeAudio (voice + bed tail): ${JSON.stringify(r)}`);
  expect(r.input.lra).toBeGreaterThan(11); // precondition: loudnorm's linear mode is off the table
  expect(r.normalizationType).toBe("static");
  const l = await loudness(out);
  console.log(`finalizeAudio (voice + bed tail): I=${l.i} LUFS, TP=${l.tp} dBTP`);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.5 + 0.5);
  expect(Math.abs(r.output.i - l.i)).toBeLessThanOrEqual(0.3); // the report is the written file's measure
  expect(Math.abs(r.output.tp - l.tp)).toBeLessThanOrEqual(0.3);
  const [s] = await streams(out);
  expect(s).toMatchObject({ codec_type: "audio", codec_name: "pcm_s16le", channels: 2, sample_rate: "48000" });
  expect(Math.abs((await probeDuration(out)) - (await probeDuration(narr)))).toBeLessThanOrEqual(0.01);
}, T);

test("finalizeAudio: LRA 17 LU (no limiter fixes that) plus clicks over the TP target: static gain + limiter, -14 LUFS, TP <= -1", async () => {
  // 330 Hz tone at 0 / -6 / -12 / -18 dB, 3 s each (LRA ≈ 17 LU, fails loudnorm's linear gate), plus 2 kHz clicks
  // that the gain to -14 LUFS would push past -1.5 dBTP.
  const narr = p("narr-wide.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=exprs='0.3*pow(10\\,-0.3*mod(floor(t/3)\\,4))*sin(2*PI*330*t) + 0.4*lt(mod(t\\,0.75)\\,0.002)*sin(2*PI*2000*t)':s=48000:d=12",
    "-ac", "1", "-c:a", "pcm_s16le", narr]);
  const out = p("final-wide.wav");
  const r = await finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 });
  console.log(`finalizeAudio (LRA 17 + clicks): ${JSON.stringify(r)}`);
  expect(r.input.lra).toBeGreaterThan(11);
  expect(r.input.tp + (-14 - r.input.i)).toBeGreaterThan(-1.5); // precondition: plain gain would overshoot TP
  expect(r.normalizationType).toBe("static");
  const l = await loudness(out);
  expect(Math.abs(l.i - -14)).toBeLessThanOrEqual(1);
  expect(l.tp).toBeLessThanOrEqual(-1.0);
}, T);

test("finalizeAudio throws on silent narration and leaves no output behind", async () => {
  const narr = p("narr-silent.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "3", "-c:a", "pcm_s16le", narr]);
  const out = p("final-silent.wav");
  await expect(finalizeAudio(narr, out, { targetLufs: -14, truePeak: -1.5 })).rejects.toThrow(/silent/);
  expect(existsSync(out)).toBe(false); // no plausible-looking output left behind
}, T);

async function blackVideo(name: string, d: number): Promise<string> {
  const out = p(name);
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=320x240:d=${d}:r=30`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", out]);
  return out;
}

for (const audioDur of [2, 4]) {
  test(`muxVideoAudio keeps the full 3 s video with ${audioDur} s audio (1 video + 1 audio, durations ±0.05 s)`, async () => {
    const video = await blackVideo("black.mp4", 3);
    const audio = p(`mux-in-${audioDur}.wav`);
    await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${audioDur}`,
      "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", audio]);
    const out = p(`muxed-${audioDur}.mp4`);
    await muxVideoAudio(video, audio, out);

    const ss = await streams(out);
    const v = ss.filter((s) => s.codec_type === "video");
    const a = ss.filter((s) => s.codec_type === "audio");
    expect(v.length).toBe(1);
    expect(a.length).toBe(1);
    expect(v[0].codec_name).toBe("h264"); // stream copied
    expect(a[0].codec_name).toBe("aac");
    const srcV = Number((await streams(video))[0].duration);
    expect(Math.abs(Number(v[0].duration) - srcV)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(Number(a[0].duration) - Number(v[0].duration))).toBeLessThanOrEqual(0.05);
    expect(Math.abs((await probeDuration(out)) - srcV)).toBeLessThanOrEqual(0.05);
  }, T);
}

test("filter graph from a file: the old flag before ffmpeg 7, -/filter_complex from 7 on and on git snapshots", () => {
  const f = "g.filter";
  const old = ["-filter_complex_script", f];
  const neu = ["-/filter_complex", f];
  expect(filterComplexFileArgs("ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers", f)).toEqual(old);
  expect(filterComplexFileArgs("ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright", f)).toEqual(old);
  expect(filterComplexFileArgs("ffmpeg version n6.0 Copyright", f)).toEqual(old);
  expect(filterComplexFileArgs("ffmpeg version 7.0.2 Copyright", f)).toEqual(neu);
  expect(filterComplexFileArgs("ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers", f)).toEqual(neu);
  expect(filterComplexFileArgs("ffmpeg version 10.0 Copyright", f)).toEqual(neu);
  expect(filterComplexFileArgs("ffmpeg version N-117000-g1234abcd Copyright", f)).toEqual(neu);
});
