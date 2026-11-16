// Soundbite audio (spec P1 item 9): a window of a media file's sound becomes a narration sentence's audio, never a
// TTS call. Cut with `-ss` after `-i` (sample-accurate: the footage spike measured onsets 0.02 ms from the source),
// mono 24 kHz like the TTS cache, exactly to − from long (never silence-trimmed: the picture plays the same window
// from the beat start), and one static gain to the narration's loudness. The music bed then ducks under it like
// under any narration, and the final mix loudness (-14 LUFS) applies to it as to the voice.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CachedAudio } from "../tts/types.ts";
import { measureLoudness } from "./mix.ts";
import { probeDuration, run } from "./probe.ts";

/**
 * Integrated loudness a soundbite is matched to, LUFS: where the TTS sentences sit before the mix. Measured
 * (ffmpeg ebur128, per cached sentence wav): ElevenLabs eleven_v4, 30 sentences of one voice -22.6..-19.2,
 * median -21.0; 25 sentences of another voice -24.8..-19.6, median -21.7. A beat's gainDb goes on top.
 */
export const SOUNDBITE_LUFS = -21;
/** True-peak ceiling, dBTP: a gain that would pass it is limited (4x oversampled) to LIMIT_DB instead. */
const PEAK_DBTP = -1;
const LIMIT_DB = -1.5;
const LIMIT_TRIES = 3;
const SR = 24000;
/** Bumped when the cut itself changes, so an old cut is never reused for a new recipe. */
const RECIPE = 1;

export interface SoundbiteWindow { file: string; from: number; to: number; gainDb: number }

const round2 = (x: number) => Math.round(x * 100) / 100;

interface CacheEntry { duration: number; source: { from: number; to: number; gainDb: number }; inputLufs: number; gainDb: number; limited: boolean }

async function key(sb: SoundbiteWindow): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of Bun.file(sb.file).stream()) h.update(chunk);
  h.update(`\n${JSON.stringify({ recipe: RECIPE, from: sb.from, to: sb.to, gainDb: sb.gainDb, lufs: SOUNDBITE_LUFS })}`);
  return h.digest("hex");
}

/**
 * The audio of `sb` as a cached sentence: `<cacheDir>/<key>.wav` (mono 24 kHz s16) + `<key>.json` (written last: the
 * hit marker). The key is sha256 of the file bytes, the window, gainDb and the loudness target, so a rerun is a no-op.
 * No char times: cues and caption splits inside a soundbite are proportional. Throws for a file without sound or a
 * silent window.
 */
export async function cutSoundbite(sb: SoundbiteWindow, cacheDir: string): Promise<CachedAudio> {
  const k = await key(sb);
  const wavPath = join(cacheDir, `${k}.wav`);
  const jsonPath = join(cacheDir, `${k}.json`);
  if (existsSync(jsonPath) && existsSync(wavPath)) {
    const e = (await Bun.file(jsonPath).json()) as CacheEntry;
    return { wavPath, duration: e.duration, ttsText: "" };
  }

  const what = `soundbite ${sb.file} ${sb.from}..${sb.to} s`;
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", sb.file]);
  if (stdout.trim() === "") throw new Error(`${what}: the file has no audio stream`);

  await mkdir(cacheDir, { recursive: true });
  const tag = `${k}.tmp-${randomUUID()}`;
  const cutTmp = join(cacheDir, `${tag}.cut.wav`), wavTmp = join(cacheDir, `${tag}.wav`), jsonTmp = join(cacheDir, `${tag}.json`);
  const n = Math.round((sb.to - sb.from) * SR);
  try {
    // No -af here: ffmpeg applies output -ss/-t after the filter graph, so a filter would see the untrimmed stream.
    await run(["ffmpeg", "-v", "error", "-y", "-i", sb.file, "-ss", String(sb.from), "-t", String(sb.to - sb.from), "-vn",
      "-ac", "1", "-ar", String(SR), "-c:a", "pcm_f32le", cutTmp]);
    const measure = `I=${SOUNDBITE_LUFS}:TP=${PEAK_DBTP}:LRA=11`;
    const m = await measureLoudness(cutTmp, measure);
    const inputLufs = Number(m.input_i);
    if (!Number.isFinite(inputLufs)) throw new Error(`${what} is silent (no loudness to match to the narration)`);
    const target = SOUNDBITE_LUFS + sb.gainDb;
    let gainDb = round2(target - inputLufs);
    const limited = Number(m.input_tp) + gainDb > PEAK_DBTP;
    const limit = limited
      ? `,aresample=${4 * SR},alimiter=limit=${(10 ** (LIMIT_DB / 20)).toFixed(5)}:attack=5:release=50:level=0:latency=1,aresample=${SR}`
      : "";
    // The limiter also takes loudness off the peaks: re-measure and add it back (at most LIMIT_TRIES renders).
    for (let k = 1; ; k++) {
      // exactly n samples: padded with silence if the file's sound ends early
      await run(["ffmpeg", "-v", "error", "-y", "-i", cutTmp, "-af", `volume=${gainDb}dB${limit},apad=whole_len=${n},atrim=end_sample=${n}`,
        "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "1", wavTmp]);
      if (!limited || k === LIMIT_TRIES) break;
      const got = Number((await measureLoudness(wavTmp, measure)).input_i);
      if (Math.abs(got - target) <= 0.5) break;
      gainDb = round2(gainDb + target - got);
    }
    const duration = await probeDuration(wavTmp);
    const entry: CacheEntry = { duration, source: { from: sb.from, to: sb.to, gainDb: sb.gainDb }, inputLufs, gainDb, limited };
    await rename(wavTmp, wavPath);
    await Bun.write(jsonTmp, JSON.stringify(entry));
    await rename(jsonTmp, jsonPath);
    return { wavPath, duration, ttsText: "" };
  } finally {
    await Promise.all([cutTmp, wavTmp, jsonTmp].map((f) => rm(f, { force: true })));
  }
}
