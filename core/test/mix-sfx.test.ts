// finalizeAudio with an SFX bus: summed after the music ducking (the duck key stays the narration), before
// limiter/loudnorm. Bands keep the parts apart: narration 1 kHz, music bed 220 Hz, SFX 5 kHz.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeDuration, run } from "../src/audio/probe.ts";
import { finalizeAudio } from "../src/audio/mix.ts";

const T = 60_000;
const dir = mkdtempSync(join(tmpdir(), "anim-mix-sfx-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const p = (name: string): string => join(dir, name);
const OPTS = { targetLufs: -14, truePeak: -1.5 };

async function lavfi(expr: string, d: number, out: string, ch: "mono" | "stereo", fmt = "pcm_s16le"): Promise<string> {
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc=exprs='${expr}':s=48000:d=${d}:c=${ch}`, "-c:a", fmt, p(out)]);
  return p(out);
}
/** 8 s mono narration: 1 kHz from 3 to 5 s and 6 to 7.5 s, silent elsewhere. */
const narration = () => lavfi("0.25*(between(t\\,3\\,5)+between(t\\,6\\,7.5))*sin(2*PI*1000*t)", 8, "narr.wav", "mono");
/** 8 s stereo float SFX bus: one 5 kHz hit from 1.0 to 1.5 s. */
const sfxBus = () => lavfi("0.3*between(t\\,1\\,1.5)*sin(2*PI*5000*t)", 8, "sfx.wav", "stereo", "pcm_f32le");

/** Mean level (dB) of one band in [start, end). */
async function band(wav: string, filter: string, start: number, end: number): Promise<number> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav,
    "-af", `atrim=start=${start}:end=${end},${filter},volumedetect`, "-f", "null", "-"]);
  const m = stderr.match(/mean_volume: (-?[\d.]+) dB/);
  if (!m) throw new Error(`no volumedetect output:\n${stderr.slice(-500)}`);
  return Number(m[1]);
}
const HIGH = "highpass=f=3000,highpass=f=3000"; // the SFX band
const LOW = "lowpass=f=300,lowpass=f=300"; // the music bed band

test("the SFX bus is in the final mix at its time (1.0 s) and not at 0.3 s; length and format as before", async () => {
  const narr = await narration();
  const out = p("final-sfx.wav");
  await finalizeAudio(narr, out, { ...OPTS, sfx: await sfxBus() });
  const at = await band(out, HIGH, 1.05, 1.45);
  const before = await band(out, HIGH, 0.2, 0.6);
  console.log(`mix-sfx: 5 kHz band at the hit ${at} dB, before it ${before} dB`);
  expect(at).toBeGreaterThan(-40);
  expect(at - before).toBeGreaterThan(30);
  expect(Math.abs((await probeDuration(out)) - (await probeDuration(narr)))).toBeLessThanOrEqual(0.01);
}, T);

test("SFX do not duck the music bed: the bed under the hit is as loud as with nothing on; under narration it ducks", async () => {
  const narr = await narration();
  const music = p("bed.wav");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=2.5",
    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", music]); // loops
  const out = p("final-bed-sfx.wav");
  await finalizeAudio(narr, out, { ...OPTS, music: { path: music, gainDb: -12, duck: true }, sfx: await sfxBus() });
  const hit = await band(out, HIGH, 1.05, 1.45);
  const bedUnderHit = await band(out, LOW, 1.05, 1.45);
  const bedAlone = await band(out, LOW, 2.0, 2.4);
  const bedUnderVoice = await band(out, LOW, 3.6, 4.4);
  console.log(`mix-sfx: hit ${hit} dB; bed under hit ${bedUnderHit}, alone ${bedAlone}, under voice ${bedUnderVoice} dB`);
  expect(hit - (await band(out, HIGH, 2.0, 2.4))).toBeGreaterThan(30); // the hit really is there
  expect(Math.abs(bedUnderHit - bedAlone)).toBeLessThanOrEqual(1);
  expect(bedAlone - bedUnderVoice).toBeGreaterThan(3); // and the ducking still works
}, T);
