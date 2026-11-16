// sfx_generate: ElevenLabs sound generation through core's own generator and cache (core/src/sfx, core/docs/sfx.md).
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { generateSfxCached, sfxCacheKey, SFX_MODEL } from "../../../core/src/sfx/generate.ts";
import type { SfxProvider, SfxRequest } from "../../../core/src/sfx/types.ts";

/** core's library default (core/src/sfx/library.ts DEFAULT_INFLUENCE) */
export const DEFAULT_INFLUENCE = 0.4;

export interface GenerateArgs { prompt: string; duration: number; influence?: number; dir: string }

export interface Generated {
  path: string;
  sidecar: string;
  /** true when the cache already had it (no paid call) */
  cached: boolean;
  request: SfxRequest;
}

/** <dir>/<sha256 of {model, prompt, duration, influence}>.wav (core's cache layout) + <file>.json provenance. */
export async function generate(a: GenerateArgs, provider: SfxProvider, now: () => Date = () => new Date()): Promise<Generated> {
  const dir = resolve(a.dir);
  const request: SfxRequest = { model: SFX_MODEL, prompt: a.prompt, duration: a.duration, influence: a.influence ?? DEFAULT_INFLUENCE };
  const cached = existsSync(join(dir, `${sfxCacheKey(request)}.wav`));
  const path = await generateSfxCached(provider, request, dir);
  const sidecar = `${path}.json`;
  if (!existsSync(sidecar)) {
    await Bun.write(sidecar, JSON.stringify({
      source: "elevenlabs",
      ...request,
      license: "generated with ElevenLabs sound effects (commercial use per the ElevenLabs plan terms)",
      licenseClass: "generated",
      commercialOk: true,
      generatedAt: now().toISOString(),
    }, null, 2));
  }
  return { path, sidecar, cached, request };
}
