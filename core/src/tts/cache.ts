import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { VoiceRef } from "../spec/types.ts";
import type { CachedAudio, CharTime, ProviderAudio, TtsProvider } from "./types.ts";
import { applyLexicon } from "./lexicon.ts";
import { probeDuration } from "../audio/probe.ts";
import { toWavMono24k, trimSilence } from "../audio/prep.ts";
import { withRetry, type RetryOpts } from "../util/retry.ts";

interface CacheEntry { duration: number; ttsText: string; charTimes?: CharTime[] }

export function cacheKey(voice: VoiceRef, ttsText: string): string {
  const { provider, model, style } = voice;
  return createHash("sha256").update(JSON.stringify(voice.options === undefined
    ? { provider, model, voice: voice.voice, style, ttsText }
    : { provider, model, voice: voice.voice, style, options: voice.options, ttsText })).digest("hex");
}

/** `synthesizeText` of `display` with the lexicon applied (no audio tags: see tts/spoken.ts for those). */
export async function synthesizeCached(p: TtsProvider, display: string, voice: VoiceRef, lexicon: Record<string, string>,
  cacheDir: string, opts: RetryOpts = {}): Promise<CachedAudio> {
  return synthesizeText(p, applyLexicon(display, lexicon), voice, cacheDir, opts);
}

/**
 * Speaks `ttsText` exactly as given (the CLI prepares it with tts/spoken.ts `spokenText`); the cache key is that text.
 * Cache layout: <cacheDir>/<key>.wav (trimmed, mono 24 kHz s16) + <key>.json.
 * The .json is written last (atomic rename) and is the hit marker. Provider calls retry per util/retry.ts.
 */
export async function synthesizeText(p: TtsProvider, ttsText: string, voice: VoiceRef, cacheDir: string,
  opts: RetryOpts = {}): Promise<CachedAudio> {
  const key = cacheKey(voice, ttsText);
  const wavPath = join(cacheDir, `${key}.wav`);
  const jsonPath = join(cacheDir, `${key}.json`);
  if (existsSync(jsonPath) && existsSync(wavPath)) {
    const e = (await Bun.file(jsonPath).json()) as CacheEntry;
    return { wavPath, duration: e.duration, ttsText: e.ttsText, charTimes: e.charTimes };
  }

  const got: ProviderAudio = await withRetry(() => p.synthesize(ttsText, voice), opts);

  await mkdir(cacheDir, { recursive: true });
  const tag = `${key}.tmp-${randomUUID()}`;
  const rawTmp = join(cacheDir, `${tag}.raw.wav`), trimTmp = join(cacheDir, `${tag}.trim.wav`), jsonTmp = join(cacheDir, `${tag}.json`);
  try {
    await toWavMono24k(got.audio, got.format, rawTmp);
    const { leadTrimmed } = await trimSilence(rawTmp, trimTmp);
    const duration = await probeDuration(trimTmp);
    const clamp = (t: number) => Math.min(duration, Math.max(0, t - leadTrimmed));
    const charTimes = got.charTimes?.map((c) => ({ char: c.char, start: clamp(c.start), end: clamp(c.end) }));
    const entry: CacheEntry = { duration, ttsText, charTimes };
    await rename(trimTmp, wavPath);
    await Bun.write(jsonTmp, JSON.stringify(entry));
    await rename(jsonTmp, jsonPath);
    return { wavPath, duration, ttsText, charTimes };
  } finally {
    await Promise.all([rawTmp, trimTmp, jsonTmp].map((f) => rm(f, { force: true })));
  }
}
