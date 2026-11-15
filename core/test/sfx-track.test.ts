// The SFX bus: every event's sound delayed to its time, gain applied, summed (no normalisation), exact length.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeDuration, run } from "../src/audio/probe.ts";
import { buildSfxTrack, SFX_REF_PEAK_DB } from "../src/audio/sfx-track.ts";
import { measureSfx } from "../src/sfx/generate.ts";

const T = 60_000; // ffmpeg-heavy tests
const dir = mkdtempSync(join(tmpdir(), "anim-sfx-track-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const p = (name: string): string => join(dir, name);
const ONE_SAMPLE = 1 / 48000;

/** Mono 24 kHz tone burst, like a short sound effect. */
async function burst(name: string, freq: number, dur: number): Promise<string> {
  const out = p(name);
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${dur}`,
    "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", out]);
  return out;
}

/** volumedetect over [start, end): mean and max level in dB (silence reads about -91). */
async function windowDb(wav: string, start: number, end: number): Promise<{ mean: number; max: number }> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav,
    "-af", `atrim=start=${start}:end=${end},volumedetect`, "-f", "null", "-"]);
  const mean = stderr.match(/mean_volume: (-?[\d.]+|-inf) dB/);
  const max = stderr.match(/max_volume: (-?[\d.]+|-inf) dB/);
  if (!mean || !max) throw new Error(`no volumedetect output:\n${stderr.slice(-800)}`);
  const n = (s: string) => (s === "-inf" ? -Infinity : Number(s));
  return { mean: n(mean[1]!), max: n(max[1]!) };
}

/** First sound onset (end of the leading silence), or 0 when the track starts loud. */
async function onset(wav: string): Promise<number> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav, "-af", "silencedetect=noise=-50dB:d=0.05", "-f", "null", "-"]);
  const m = stderr.match(/silence_end: (-?[\d.]+)/);
  return m ? Number(m[1]) : 0;
}

async function stream(path: string): Promise<{ codec_name: string; sample_rate: string; channels: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name,sample_rate,channels", "-of", "json", path]);
  return JSON.parse(stdout).streams[0];
}

test("an event at t = 1.0 s puts energy around 1.0 s and none at 0.3 s; stereo 48 kHz float, exact length", async () => {
  const tick = await burst("tick.wav", 1000, 0.2);
  const out = p("one.wav");
  await buildSfxTrack([{ t: 1.0, wavPath: tick, gainDb: 0 }], 2.0, out);

  const at = await windowDb(out, 1.0, 1.2);
  const before = await windowDb(out, 0.2, 0.4);
  const after = await windowDb(out, 1.4, 1.9);
  expect(at.mean).toBeGreaterThan(-40); // lavfi sine is 1/8 amplitude, -3 dB more upmixed to stereo: about -24
  expect(before.max).toBeLessThan(-80);
  expect(after.max).toBeLessThan(-80);
  expect(Math.abs((await onset(out)) - 1.0)).toBeLessThanOrEqual(0.01);

  expect(await stream(out)).toEqual({ codec_name: "pcm_f32le", sample_rate: "48000", channels: 2 });
  expect(Math.abs((await probeDuration(out)) - 2.0)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

test("gainDb applies per event: -8 dB reads 8 dB lower", async () => {
  const tick = await burst("tick-g.wav", 1000, 0.3);
  const a = p("g0.wav"), b = p("g8.wav");
  await buildSfxTrack([{ t: 0.5, wavPath: tick, gainDb: 0 }], 1.5, a);
  await buildSfxTrack([{ t: 0.5, wavPath: tick, gainDb: -8 }], 1.5, b);
  const la = await windowDb(a, 0.55, 0.75), lb = await windowDb(b, 0.55, 0.75);
  expect(Math.abs(la.mean - lb.mean - 8)).toBeLessThanOrEqual(0.3);
}, T);

test("overlapping events add up (no amix normalisation): the same sound twice at once is +6 dB", async () => {
  const tick = await burst("tick-sum.wav", 1000, 0.3);
  const one = p("sum1.wav"), two = p("sum2.wav");
  await buildSfxTrack([{ t: 0.5, wavPath: tick, gainDb: -12 }], 1.5, one);
  await buildSfxTrack([{ t: 0.5, wavPath: tick, gainDb: -12 }, { t: 0.5, wavPath: tick, gainDb: -12 }], 1.5, two);
  const l1 = await windowDb(one, 0.55, 0.75), l2 = await windowDb(two, 0.55, 0.75);
  expect(Math.abs(l2.mean - l1.mean - 6.02)).toBeLessThanOrEqual(0.3);
}, T);

test("an event running past the end is cut at the duration; one at t = 0 starts at once", async () => {
  const long = await burst("long.wav", 500, 1.5);
  const out = p("cut.wav");
  await buildSfxTrack([{ t: 0, wavPath: long, gainDb: 0 }], 1.0, out);
  expect(await onset(out)).toBe(0);
  expect(Math.abs((await probeDuration(out)) - 1.0)).toBeLessThanOrEqual(ONE_SAMPLE);
}, T);

test("many events (40), each in place", async () => {
  const tick = await burst("tick-many.wav", 2000, 0.05);
  const starts = Array.from({ length: 40 }, (_, k) => 0.3 + 0.25 * k);
  const out = p("many.wav");
  await buildSfxTrack(starts.map((t) => ({ t, wavPath: tick, gainDb: -6 })), starts.at(-1)! + 0.5, out);
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", out, "-af", "silencedetect=noise=-50dB:d=0.1", "-f", "null", "-"]);
  const ends = [...stderr.matchAll(/silence_end: (-?[\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < starts.at(-1)! + 0.4);
  expect(ends.length).toBe(40);
  ends.forEach((t, k) => expect(Math.abs(t - starts[k]!)).toBeLessThanOrEqual(0.01));
}, T);

test("no events is a caller error", async () => {
  await expect(buildSfxTrack([], 1.0, p("none.wav"))).rejects.toThrow(/no events/);
});

/** Stereo 48 kHz 1 kHz tone, 0.3 s, at the given sample peak (dBFS). */
async function atPeak(name: string, peakDb: number): Promise<string> {
  const out = p(name);
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
    `aevalsrc=exprs='${(10 ** (peakDb / 20)).toFixed(6)}*sin(2*PI*1000*t)':s=48000:d=0.3:c=stereo`, "-c:a", "pcm_s16le", out]);
  return out;
}

test("peak normalisation: a -42 dBFS sound and a -3 dBFS one at the same t land within 1 dB, at ref + gain", async () => {
  expect(SFX_REF_PEAK_DB).toBe(-6);
  const quiet = await atPeak("quiet.wav", -42), loud = await atPeak("loud.wav", -3);
  const [mq, ml] = [await measureSfx(quiet), await measureSfx(loud)];
  expect(Math.abs(mq.peakDb - -42)).toBeLessThanOrEqual(0.2); // precondition: the inputs really are that far apart
  expect(Math.abs(ml.peakDb - -3)).toBeLessThanOrEqual(0.2);
  const a = p("norm-quiet.wav"), b = p("norm-loud.wav");
  await buildSfxTrack([{ t: 1.0, wavPath: quiet, gainDb: -8, peakDb: mq.peakDb }], 2.0, a);
  await buildSfxTrack([{ t: 1.0, wavPath: loud, gainDb: -8, peakDb: ml.peakDb }], 2.0, b);
  const [wa, wb] = [await windowDb(a, 0.9, 1.4), await windowDb(b, 0.9, 1.4)];
  expect(Math.abs(wa.max - wb.max)).toBeLessThanOrEqual(1);
  expect(Math.abs(wa.max - (SFX_REF_PEAK_DB - 8))).toBeLessThanOrEqual(1);
}, T);

test("no peakDb (normalize: false): the sound keeps its own level, only gainDb applies", async () => {
  const quiet = await atPeak("quiet-raw.wav", -42), loud = await atPeak("loud-raw.wav", -3);
  const a = p("raw-quiet.wav"), b = p("raw-loud.wav");
  await buildSfxTrack([{ t: 0.5, wavPath: quiet, gainDb: 0 }], 1.5, a);
  await buildSfxTrack([{ t: 0.5, wavPath: loud, gainDb: 0 }], 1.5, b);
  const [wa, wb] = [await windowDb(a, 0.4, 0.9), await windowDb(b, 0.4, 0.9)];
  expect(Math.abs(wb.max - wa.max - 39)).toBeLessThanOrEqual(1);
}, T);
