import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { filterComplexFromFile, run } from "./probe.ts";

const SR = 48000;
/** Normalised sounds peak here before their gain (placement + bus) is applied. */
export const SFX_REF_PEAK_DB = -6;

/**
 * One sound on the SFX bus: start time (s), file, gain (bus + placement, dB) and, when it is to be normalised, its
 * measured sample peak (dBFS): it is then first brought to SFX_REF_PEAK_DB, so every one-shot sits at the same level.
 */
export interface SfxClip { t: number; wavPath: string; gainDb: number; peakDb?: number }

const clipGain = (c: SfxClip): number => Math.round((c.gainDb + (c.peakDb === undefined ? 0 : SFX_REF_PEAK_DB - c.peakDb)) * 100) / 100;

/**
 * Stereo 48 kHz float WAV of exactly `duration` s: each clip gain-adjusted, delayed (in samples) to its time and summed
 * with amix normalize=0. Float, so overlapping hits are not clipped before finalizeAudio's limiter sees them. The graph
 * goes through a script file so many clips are fine.
 */
export async function buildSfxTrack(clips: SfxClip[], duration: number, outWav: string): Promise<void> {
  if (clips.length === 0) throw new Error("buildSfxTrack: no events");
  const total = Math.round(duration * SR);
  if (total <= 0) throw new Error(`buildSfxTrack: bad duration ${duration}`);

  const graph = clips.map((c, i) =>
    `[${i}:a]aresample=${SR},aformat=channel_layouts=stereo,volume=${clipGain(c)}dB,` +
    `adelay=delays=${Math.max(0, Math.round(c.t * SR))}S:all=1[s${i}];`);
  graph.push(`${clips.map((_, i) => `[s${i}]`).join("")}amix=inputs=${clips.length}:normalize=0:duration=longest,` +
    `apad=whole_len=${total},atrim=end_sample=${total}[out]`);

  const dir = mkdtempSync(join(tmpdir(), "anim-sfx-"));
  try {
    const script = join(dir, "sfx.filter");
    writeFileSync(script, graph.join("\n"));
    await run(["ffmpeg", "-v", "error", "-y", ...clips.flatMap((c) => ["-i", resolve(c.wavPath)]),
      ...(await filterComplexFromFile(script)), "-map", "[out]", "-c:a", "pcm_f32le", "-ar", String(SR), "-ac", "2", outWav]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
