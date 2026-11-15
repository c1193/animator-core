import type { ProviderAudio } from "../tts/types.ts";
import { probeDuration, run } from "./probe.ts";

const OUT = ["-c:a", "pcm_s16le", "-ar", "24000", "-ac", "1", "-f", "wav"];

export async function toWavMono24k(input: Uint8Array, format: ProviderAudio["format"], outWav: string): Promise<void> {
  const inArgs = format === "pcm_s16le_24k" ? ["-f", "s16le", "-ar", "24000", "-ac", "1"] : [];
  await run(["ffmpeg", "-v", "error", "-y", ...inArgs, "-i", "pipe:0", ...OUT, outWav], input);
}

const EPS = 0.005;

/** Trims leading silence (anchored at 0) and trailing silence (anchored at EOF) below -50 dB. */
export async function trimSilence(inWav: string, outWav: string): Promise<{ leadTrimmed: number }> {
  const total = await probeDuration(inWav);
  // silencedetect logs at info level on stderr: no "-v error" here
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", inWav,
    "-af", "silencedetect=noise=-50dB:d=0.05", "-f", "null", "-"]);
  const spans: { start: number; end: number }[] = [];
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+(?:e[-+]?\d+)?)/g)) {
    const t = Number(m[2]);
    if (m[1] === "start") spans.push({ start: Math.max(0, t), end: total });
    else if (spans.length > 0) spans[spans.length - 1].end = t;
  }
  const first = spans[0], last = spans[spans.length - 1];
  const lead = first && first.start <= EPS ? first.end : 0;
  const end = last && last.end >= total - EPS && last.start > lead ? last.start : total;
  if (end - lead <= 0) throw new Error(`trimSilence: ${inWav} is silent`);
  await run(["ffmpeg", "-v", "error", "-y", "-i", inWav,
    "-af", `atrim=start=${lead}:end=${end},asetpts=PTS-STARTPTS`, ...OUT, outWav]);
  return { leadTrimmed: lead };
}
