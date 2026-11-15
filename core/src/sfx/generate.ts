import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { probeDuration, run } from "../audio/probe.ts";
import { mapLimit } from "../util/map-limit.ts";
import { withRetry, type RetryOpts } from "../util/retry.ts";
import type { SfxConfig, SfxEvent, SfxProvider, SfxRequest } from "./types.ts";

export const SFX_MODEL = "eleven_text_to_sound_v2";
/** Generation runs at most this many requests at once. */
export const SFX_CONCURRENCY = 2;
/** A sound whose peak is under this is silent: normalising it would only lift noise. */
const SILENT_DB = -70;

/** Provider-call retries: the shared policy (util/retry.ts). */
export type SfxGenOpts = RetryOpts;

export function sfxCacheKey(req: SfxRequest): string {
  const { model, prompt, duration, influence } = req;
  return createHash("sha256").update(JSON.stringify({ model, prompt, duration: duration ?? null, influence })).digest("hex");
}

/**
 * <cacheDir>/<sfxCacheKey>.wav, 48 kHz stereo s16. The provider is called only on a miss; the wav is converted into a
 * temp file in the same directory and renamed into place, so its existence marks a complete entry.
 */
export async function generateSfxCached(p: SfxProvider, req: SfxRequest, cacheDir: string, opts: SfxGenOpts = {}): Promise<string> {
  const key = sfxCacheKey(req);
  const wavPath = join(cacheDir, `${key}.wav`);
  if (existsSync(wavPath)) return wavPath;

  const { audio } = await withRetry(() => p.generate(req), opts);
  await mkdir(cacheDir, { recursive: true });
  const tmp = join(cacheDir, `${key}.tmp-${randomUUID()}.wav`);
  try {
    await run(["ffmpeg", "-v", "error", "-y", "-i", "pipe:0", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-f", "wav", tmp], audio);
    await rename(tmp, wavPath);
    return wavPath;
  } finally {
    await rm(tmp, { force: true });
  }
}

/** A sound's level as the SFX bus sees it: sample peak after the 48 kHz stereo conversion (dBFS), and length (s). */
export interface SfxLevel { peakDb: number; duration: number }

export async function measureSfx(wav: string): Promise<SfxLevel> {
  // volumedetect logs at info level: no "-v error"
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav,
    "-af", "aresample=48000,aformat=channel_layouts=stereo,volumedetect", "-f", "null", "-"]);
  const m = stderr.match(/max_volume: (-?[\d.]+) dB/);
  return { peakDb: m ? Number(m[1]) : -Infinity, duration: await probeDuration(wav) };
}

/** The level in `json` if it is there, else measured once and written there (atomically). */
async function levelOf(wav: string, json: string): Promise<SfxLevel> {
  if (existsSync(json)) return (await Bun.file(json).json()) as SfxLevel;
  const level = await measureSfx(wav);
  const tmp = `${json}.tmp-${randomUUID()}`;
  try {
    await Bun.write(tmp, JSON.stringify(level));
    await rename(tmp, json);
  } finally {
    await rm(tmp, { force: true });
  }
  return level;
}

/** An event's sound file, with its peak when it is to be normalised at mix time (absent for normalize: false). */
export interface SfxAudio { path: string; peakDb?: number }

/**
 * Audio file of every sound the events use: a library `path` as is, a prompt sound from the cache (generated on a
 * miss). Sounds no event uses are never generated; sounds that are the same request share one call. Unless the sound
 * says normalize: false, its peak is measured once and kept beside the cache: <key>.json for a generated wav,
 * file-<sha256 of the file>.json for a path sound. The cache itself stays raw provider output.
 */
export async function prepareSfx(config: SfxConfig, events: SfxEvent[], cacheDir: string, provider: SfxProvider,
  opts: SfxGenOpts & { concurrency?: number } = {}): Promise<Map<string, SfxAudio>> {
  const files = new Map<string, string>();
  const jobs = new Map<string, { req: SfxRequest; sounds: string[] }>();
  for (const id of new Set(events.map((e) => e.sound))) {
    const s = config.library[id];
    if (!s) throw new Error(`sfx: sound "${id}" is not in ${config.libraryPath}`);
    if ("path" in s) {
      files.set(id, s.path);
      continue;
    }
    const req: SfxRequest = { model: SFX_MODEL, prompt: s.prompt, duration: s.duration, influence: s.influence };
    const key = sfxCacheKey(req);
    const job = jobs.get(key);
    if (job) job.sounds.push(id);
    else jobs.set(key, { req, sounds: [id] });
  }
  const list = [...jobs.values()];
  const paths = await mapLimit(list, opts.concurrency ?? SFX_CONCURRENCY, (j) => generateSfxCached(provider, j.req, cacheDir, opts));
  list.forEach((j, i) => { for (const s of j.sounds) files.set(s, paths[i]!); });

  const out = new Map<string, SfxAudio>();
  for (const [id, path] of files) {
    if (config.library[id]!.normalize === false) {
      out.set(id, { path });
      continue;
    }
    await mkdir(cacheDir, { recursive: true });
    const json = "path" in config.library[id]!
      ? join(cacheDir, `file-${createHash("sha256").update(readFileSync(path)).digest("hex")}.json`)
      : path.replace(/\.wav$/, ".json");
    const { peakDb } = await levelOf(path, json);
    if (!(peakDb >= SILENT_DB)) {
      throw new Error(`sfx "${id}": silent (peak ${peakDb} dBFS) in ${path}; change the sound, or set normalize: false to use it as is`);
    }
    out.set(id, { path, peakDb });
  }
  return out;
}
