// SFX generation: content-addressed cache (48 kHz stereo s16 wav), retries with backoff / Retry-After,
// prepareSfx dedupe + concurrency. Fake providers only: no network.
import { test, expect, afterAll, beforeAll } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RetryableError } from "../src/tts/types.ts";
import { SfxRetryableError, type SfxConfig, type SfxEvent, type SfxProvider, type SfxRequest } from "../src/sfx/types.ts";
import { generateSfxCached, prepareSfx, SFX_MODEL, sfxCacheKey } from "../src/sfx/generate.ts";
import { probeDuration } from "../src/audio/probe.ts";

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "anim-sfx-gen-"));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** ffmpeg lavfi source -> encoded bytes on stdout. */
async function encode(src: string, args: string[]): Promise<Uint8Array> {
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", src, ...args, "pipe:1"], { stdout: "pipe", stderr: "pipe" });
  const out = new Uint8Array(await new Response(p.stdout).arrayBuffer());
  if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text());
  return out;
}
let WAV: Uint8Array; // 0.6 s 1 kHz, mono 24 kHz s16 wav
let MP3: Uint8Array; // 0.5 s 880 Hz, mono 44.1 kHz mp3 (what ElevenLabs returns)
beforeAll(async () => {
  WAV = await encode("sine=frequency=1000:duration=0.6", ["-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav"]);
  MP3 = await encode("sine=frequency=880:duration=0.5", ["-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3"]);
});

type Counting = SfxProvider & { calls: SfxRequest[]; inFlight: number; maxInFlight: number };
function provider(fn: (req: SfxRequest, call: number) => Promise<Uint8Array> = async () => WAV, delayMs = 0): Counting {
  const p: Counting = {
    name: "fake-sfx",
    calls: [],
    inFlight: 0,
    maxInFlight: 0,
    async generate(req) {
      p.calls.push(req);
      p.inFlight++;
      p.maxInFlight = Math.max(p.maxInFlight, p.inFlight);
      try {
        if (delayMs) await Bun.sleep(delayMs);
        return { audio: await fn(req, p.calls.length) };
      } finally {
        p.inFlight--;
      }
    },
  };
  return p;
}
const REQ: SfxRequest = { model: SFX_MODEL, prompt: "soft ding", duration: 1, influence: 0.4 };
const noSleep = { sleep: async () => {} };

async function audioStream(path: string): Promise<{ codec_name: string; sample_rate: string; channels: number }> {
  const p = Bun.spawn(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name,sample_rate,channels", "-of", "json", path], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  expect(await p.exited).toBe(0);
  return JSON.parse(out).streams[0];
}

test("model is eleven_text_to_sound_v2; key is sha256 of {model, prompt, duration (null if unset), influence}", () => {
  expect(SFX_MODEL).toBe("eleven_text_to_sound_v2");
  const h = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
  expect(sfxCacheKey(REQ)).toBe(h({ model: SFX_MODEL, prompt: "soft ding", duration: 1, influence: 0.4 }));
  expect(sfxCacheKey({ ...REQ, duration: undefined })).toBe(h({ model: SFX_MODEL, prompt: "soft ding", duration: null, influence: 0.4 }));
});

test("second call is a cache hit with zero provider calls; the file is <cache>/<key>.wav", async () => {
  const p = provider(); const dir = tmp();
  const a = await generateSfxCached(p, REQ, dir);
  expect(a).toBe(join(dir, `${sfxCacheKey(REQ)}.wav`));
  const again = provider();
  expect(await generateSfxCached(again, REQ, dir)).toBe(a);
  expect(p.calls.length).toBe(1);
  expect(again.calls.length).toBe(0);
});

test("the key changes when the prompt, duration, influence or model change", async () => {
  const p = provider(); const dir = tmp();
  const paths = new Set<string>();
  for (const r of [REQ, { ...REQ, prompt: "loud ding" }, { ...REQ, duration: 2 }, { ...REQ, duration: undefined },
    { ...REQ, influence: 0.5 }, { ...REQ, model: "other" }]) paths.add(await generateSfxCached(p, r, dir));
  expect(paths.size).toBe(6);
  expect(p.calls.length).toBe(6);
  expect(p.calls[0]).toEqual(REQ);
});

test("cached as 48 kHz stereo s16 wav, from the provider's mp3", async () => {
  const wav = await generateSfxCached(provider(async () => MP3), REQ, tmp());
  expect(await audioStream(wav)).toEqual({ codec_name: "pcm_s16le", sample_rate: "48000", channels: 2 });
  expect(Math.abs((await probeDuration(wav)) - 0.5)).toBeLessThan(0.06); // mp3 priming/padding
});

test("written atomically: undecodable audio leaves nothing in the cache, and a rerun calls the provider again", async () => {
  const dir = tmp();
  await expect(generateSfxCached(provider(async () => new TextEncoder().encode("not audio")), REQ, dir)).rejects.toThrow();
  expect(readdirSync(dir)).toEqual([]);
  const ok = provider();
  await generateSfxCached(ok, REQ, dir);
  expect(ok.calls.length).toBe(1);
  expect(readdirSync(dir)).toEqual([`${sfxCacheKey(REQ)}.wav`]);
});

test("retryable errors retry with exponential backoff (jitter pinned at its maximum); default 4 retries; plain errors are not retried", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  const flaky = provider(async (_r, call) => { if (call <= 2) throw new RetryableError(`busy #${call}`); return WAV; });
  await generateSfxCached(flaky, REQ, tmp(), { backoffMs: 100, sleep, random: () => 1 });
  expect(flaky.calls.length).toBe(3);
  expect(waits).toEqual([100, 200]);

  const always = provider(async () => { throw new RetryableError("busy"); });
  await expect(generateSfxCached(always, REQ, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(always.calls.length).toBe(5);

  const hard = provider(async () => { throw new Error("401 invalid key"); });
  await expect(generateSfxCached(hard, REQ, tmp(), noSleep)).rejects.toThrow("401 invalid key");
  expect(hard.calls.length).toBe(1);
});

test("Retry-After from the server replaces the backoff (capped at 60 s)", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  const p = provider(async (_r, call) => {
    if (call === 1) throw new SfxRetryableError("429", 3000);
    if (call === 2) throw new SfxRetryableError("429", 600_000);
    if (call === 3) throw new SfxRetryableError("503");
    return WAV;
  });
  await generateSfxCached(p, REQ, tmp(), { backoffMs: 100, sleep, random: () => 1 });
  expect(waits).toEqual([3000, 60_000, 400]);
});

test("a 429 gets 7 retries (the shared retry policy), a 5xx 4", async () => {
  const limited = provider(async () => { throw new SfxRetryableError("429", undefined, 429); });
  await expect(generateSfxCached(limited, REQ, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(limited.calls.length).toBe(8);
  const down = provider(async () => { throw new SfxRetryableError("503", undefined, 503); });
  await expect(generateSfxCached(down, REQ, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(down.calls.length).toBe(5);
});

const CONFIG = (dir: string): SfxConfig => {
  writeFileSync(join(dir, "click.wav"), WAV);
  return {
    libraryPath: join(dir, "sfx.yaml"),
    busGainDb: -8,
    library: {
      ding: { prompt: "soft ding", duration: 1, influence: 0.4 },
      dingAgain: { prompt: "soft ding", duration: 1, influence: 0.4 }, // same request as ding
      whoosh: { prompt: "whoosh", influence: 0.4 },
      unused: { prompt: "never placed", influence: 0.4 },
      click: { path: join(dir, "click.wav") },
    },
  };
};
const ev = (sound: string, t = 1): SfxEvent => ({ id: `b.sfx[${sound}]`, sound, t, gainDb: -8 });

test("prepareSfx: one call per distinct request among the placed sounds; path sounds and unused ones never call", async () => {
  const dir = tmp(); const p = provider();
  const paths = await prepareSfx(CONFIG(dir), [ev("ding"), ev("ding", 2), ev("dingAgain"), ev("whoosh"), ev("click")],
    join(dir, "cache"), p);
  expect(p.calls.map((c) => c.prompt).sort()).toEqual(["soft ding", "whoosh"]);
  expect(p.calls.every((c) => c.model === SFX_MODEL)).toBe(true);
  expect([...paths.keys()].sort()).toEqual(["click", "ding", "dingAgain", "whoosh"]);
  expect(paths.get("ding")!.path).toBe(paths.get("dingAgain")!.path);
  expect(paths.get("ding")!.path).toBe(join(dir, "cache", `${sfxCacheKey({ model: SFX_MODEL, prompt: "soft ding", duration: 1, influence: 0.4 })}.wav`));
  expect(paths.get("click")!.path).toBe(join(dir, "click.wav"));
  expect(await prepareSfx(CONFIG(dir), [], join(dir, "cache"), p)).toEqual(new Map());
});

test("prepareSfx generates at most 2 at a time (and does use 2)", async () => {
  const dir = tmp(); const p = provider(async () => WAV, 30);
  const lib: SfxConfig = { libraryPath: join(dir, "sfx.yaml"), busGainDb: -8, library: {} };
  for (const k of ["a", "b", "c", "d", "e"]) lib.library[k] = { prompt: `sound ${k}`, influence: 0.4 };
  await prepareSfx(lib, ["a", "b", "c", "d", "e"].map((s) => ev(s)), join(dir, "cache"), p);
  expect(p.calls.length).toBe(5);
  expect(p.maxInFlight).toBe(2);
});

test("prepareSfx: a provider failure rejects", async () => {
  const dir = tmp();
  const p = provider(async (r) => { if (r.prompt === "whoosh") throw new Error("400 bad prompt"); return WAV; });
  await expect(prepareSfx(CONFIG(dir), [ev("ding"), ev("whoosh")], join(dir, "cache"), p, noSleep)).rejects.toThrow("400 bad prompt");
});

// ---- levels: each sound's sample peak (after the bus's 48 kHz stereo conversion) is measured once, for mix-time normalisation ----
/** lavfi sine is 1/8 amplitude (-18.06 dBFS); mono -> stereo upmix is -3.01 dB per channel. */
const SINE_PEAK_STEREO = -21.07;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const sidecar = (path: string) => JSON.parse(readFileSync(path, "utf8")) as { peakDb: number; duration: number };

test("prepareSfx measures each sound's peak once: <key>.json next to a generated wav, file-<sha256>.json for a path sound", async () => {
  const dir = tmp(); const cache = join(dir, "cache");
  const got = await prepareSfx(CONFIG(dir), [ev("ding"), ev("click")], cache, provider());
  const key = sfxCacheKey({ model: SFX_MODEL, prompt: "soft ding", duration: 1, influence: 0.4 });
  const dingJson = sidecar(join(cache, `${key}.json`));
  const clickJson = sidecar(join(cache, `file-${sha256(WAV)}.json`));
  for (const j of [dingJson, clickJson]) {
    expect(Math.abs(j.peakDb - SINE_PEAK_STEREO)).toBeLessThanOrEqual(0.2);
    expect(Math.abs(j.duration - 0.6)).toBeLessThan(0.01);
  }
  expect(got.get("ding")!.peakDb).toBe(dingJson.peakDb);
  expect(got.get("click")!.peakDb).toBe(clickJson.peakDb);
});

test("prepareSfx reads a sidecar instead of measuring again; a cached wav without one is measured on use, no provider call", async () => {
  const dir = tmp(); const cache = join(dir, "cache");
  const key = sfxCacheKey({ model: SFX_MODEL, prompt: "soft ding", duration: 1, influence: 0.4 });
  await prepareSfx(CONFIG(dir), [ev("ding"), ev("click")], cache, provider());
  writeFileSync(join(cache, `${key}.json`), JSON.stringify({ peakDb: -33, duration: 9 }));
  writeFileSync(join(cache, `file-${sha256(WAV)}.json`), JSON.stringify({ peakDb: -44, duration: 9 }));
  const p = provider();
  const again = await prepareSfx(CONFIG(dir), [ev("ding"), ev("click")], cache, p);
  expect([again.get("ding")!.peakDb, again.get("click")!.peakDb]).toEqual([-33, -44]);
  unlinkSync(join(cache, `${key}.json`));
  const remeasured = await prepareSfx(CONFIG(dir), [ev("ding")], cache, p);
  expect(Math.abs(remeasured.get("ding")!.peakDb! - SINE_PEAK_STEREO)).toBeLessThanOrEqual(0.2);
  expect(existsSync(join(cache, `${key}.json`))).toBe(true);
  expect(p.calls.length).toBe(0);
});

test("normalize: false sounds carry no peakDb and are not measured", async () => {
  const dir = tmp(); const cache = join(dir, "cache");
  const cfg = CONFIG(dir);
  cfg.library.click = { ...cfg.library.click!, normalize: false } as SfxConfig["library"][string];
  const got = await prepareSfx(cfg, [ev("click")], cache, provider());
  expect(got.get("click")).toEqual({ path: join(dir, "click.wav") });
  expect(existsSync(join(cache, `file-${sha256(WAV)}.json`))).toBe(false);
});

test("a silent sound that is normalised is an error naming it (normalising would only lift noise)", async () => {
  const dir = tmp();
  const silent = await encode("anullsrc=r=24000:cl=mono", ["-t", "0.5", "-c:a", "pcm_s16le", "-f", "wav"]);
  await expect(prepareSfx(CONFIG(dir), [ev("ding")], join(dir, "cache"), provider(async () => silent)))
    .rejects.toThrow(/sfx "ding".*silent.*normalize: false/);
});
