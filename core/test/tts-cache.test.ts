import { test, expect, afterAll } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VoiceRef } from "../src/spec/types.ts";
import { RetryableError, type CharTime, type ProviderAudio, type TtsProvider } from "../src/tts/types.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import { mapLimit } from "../src/util/map-limit.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import { probeDuration } from "../src/audio/probe.ts";
import { toWavMono24k, trimSilence } from "../src/audio/prep.ts";

const V1: VoiceRef = { provider: "fake", model: "m", voice: "v" };

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "anim-tts-"));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const seg = new Intl.Segmenter("th", { granularity: "grapheme" });
const graphemes = (s: string): string[] => [...seg.segment(s)].map((x) => x.segment);

type Counting = TtsProvider & { calls: number; texts: string[] };
function wrap(fn: (text: string, voice: VoiceRef, call: number) => Promise<ProviderAudio>): Counting {
  const p: Counting = {
    name: "fake",
    calls: 0,
    texts: [],
    synthesize(text, voice) {
      p.calls++;
      p.texts.push(text);
      return fn(text, voice, p.calls);
    },
  };
  return p;
}
const fake = createFakeProvider();
const countingFake = (): Counting => wrap((t, v) => fake.synthesize(t, v));
const failingTimes = (n: number, E: new (message: string) => Error): Counting =>
  wrap(async (t, v, call) => {
    if (call <= n) throw new E(`fail #${call}`);
    return fake.synthesize(t, v);
  });
const failsOn = (bad: string): Counting =>
  wrap(async (t, v) => {
    if (t === bad) throw new RetryableError("429 Too Many Requests");
    return fake.synthesize(t, v);
  });

async function audioStream(path: string): Promise<{ codec_name: string; sample_rate: string; channels: number }> {
  const p = Bun.spawn(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name,sample_rate,channels", "-of", "json", path], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  expect(await p.exited).toBe(0);
  return JSON.parse(out).streams[0];
}

test("cache hit avoids a second provider call; voice change misses", async () => {
  const p = countingFake(); const dir = tmp();
  await synthesizeCached(p, "สวัสดี", V1, {}, dir); await synthesizeCached(p, "สวัสดี", V1, {}, dir);
  expect(p.calls).toBe(1);
  await synthesizeCached(p, "สวัสดี", { ...V1, voice: "other" }, {}, dir);
  expect(p.calls).toBe(2);
});

test("cache files are <sha256(provider,model,voice,style,ttsText)>.wav/.json; the .json marks a hit", async () => {
  const p = countingFake(); const dir = tmp();
  const r = await synthesizeCached(p, "สวัสดี", { ...V1, style: "calm" }, {}, dir);
  const key = createHash("sha256")
    .update(JSON.stringify({ provider: "fake", model: "m", voice: "v", style: "calm", ttsText: "สวัสดี" }))
    .digest("hex");
  expect(r.wavPath).toBe(join(dir, `${key}.wav`));
  expect(existsSync(join(dir, `${key}.json`))).toBe(true);
  expect(await Bun.file(join(dir, `${key}.json`)).json()).toEqual({ duration: r.duration, ttsText: "สวัสดี" });
  expect(await audioStream(r.wavPath)).toEqual({ codec_name: "pcm_s16le", sample_rate: "24000", channels: 1 });
  unlinkSync(join(dir, `${key}.json`));
  await synthesizeCached(p, "สวัสดี", { ...V1, style: "calm" }, {}, dir);
  expect(p.calls).toBe(2);
});

test("provider receives the lexicon-applied text, which is returned as ttsText", async () => {
  const p = countingFake();
  const r = await synthesizeCached(p, "ใช้ Docu", V1, { Docu: "ด็อก" }, tmp());
  expect(p.texts).toEqual(["ใช้ ด็อก"]);
  expect(r.ttsText).toBe("ใช้ ด็อก");
});

test("silence is trimmed: fake 6-grapheme clip ≈ 0.48 s", async () => {
  const text = "ประเทศ";
  expect(graphemes(text).length).toBe(6);
  const r = await synthesizeCached(createFakeProvider(), text, V1, {}, tmp());
  expect(r.duration).toBeGreaterThan(0.40); expect(r.duration).toBeLessThan(0.56);
  expect(Math.abs(r.duration - 0.48)).toBeLessThan(0.005);
});

test("fake counts graphemes, not code points; trim is precise", async () => {
  expect(graphemes("สวัสดี").length).toBe(4); // 6 code points
  const a = await synthesizeCached(createFakeProvider(), "สวัสดี", V1, {}, tmp());
  expect(Math.abs(a.duration - 0.32)).toBeLessThan(0.005);
  const b = await synthesizeCached(createFakeProvider(), "ทดสอบ", V1, {}, tmp()); // Task 11 relies on 0.4 s
  expect(Math.abs(b.duration - 0.40)).toBeLessThan(0.005);
});

test("charTimes are shifted by -leadTrimmed (clamped at 0) and survive a cache hit", async () => {
  const text = "ทดสอบ";
  const p = wrap(async (t, v) => {
    const a = await fake.synthesize(t, v);
    // times relative to the untrimmed clip (150 ms lead); first char deliberately aligned at 0
    const charTimes: CharTime[] = graphemes(t).map((char, i) => ({
      char, start: i === 0 ? 0 : 0.15 + i * 0.08, end: 0.15 + (i + 1) * 0.08,
    }));
    return { ...a, charTimes };
  });
  const dir = tmp();
  const r = await synthesizeCached(p, text, V1, {}, dir);
  expect(r.charTimes?.length).toBe(5);
  expect(r.charTimes![0].start).toBe(0);
  expect(Math.abs(r.charTimes![0].end - 0.08)).toBeLessThan(0.005);
  expect(Math.abs(r.charTimes![1].start - 0.08)).toBeLessThan(0.005);
  expect(Math.abs(r.charTimes![4].end - 0.40)).toBeLessThan(0.005);
  const again = await synthesizeCached(p, text, V1, {}, dir);
  expect(p.calls).toBe(1);
  expect(again.charTimes).toEqual(r.charTimes);
});

test("retryable errors retry; partial batch resumes from cache", async () => {
  const flaky = failingTimes(2, RetryableError); const dir = tmp();
  await synthesizeCached(flaky, "หนึ่ง", V1, {}, dir, { backoffMs: 0 });
  expect(flaky.calls).toBe(3);
  const dies = failsOn("สอง");
  await synthesizeCached(dies, "หนึ่ง", V1, {}, dir);
  await expect(synthesizeCached(dies, "สอง", V1, {}, dir, { retries: 0 })).rejects.toThrow();
  const ok = countingFake(); await synthesizeCached(ok, "หนึ่ง", V1, {}, dir);
  expect(ok.calls).toBe(0);
  await synthesizeCached(ok, "สอง", V1, {}, dir); // the rerun calls only the remaining sentence
  expect(ok.calls).toBe(1);
});

test("only RetryableError is retried; default 4 retries; backoff is exponential", async () => {
  const dir = tmp();
  const hard = failingTimes(1, Error);
  await expect(synthesizeCached(hard, "หนึ่ง", V1, {}, dir, { backoffMs: 0 })).rejects.toThrow("fail #1");
  expect(hard.calls).toBe(1);
  const always = failingTimes(99, RetryableError);
  await expect(synthesizeCached(always, "หนึ่ง", V1, {}, dir, { backoffMs: 0 })).rejects.toBeInstanceOf(RetryableError);
  expect(always.calls).toBe(5);
  const waits: number[] = [];
  const twice = failingTimes(2, RetryableError);
  // jitter pinned at its maximum: the exponential envelope itself
  await synthesizeCached(twice, "หนึ่ง", V1, {}, dir, { backoffMs: 20, random: () => 1, sleep: async (ms) => { waits.push(ms); } });
  expect(twice.calls).toBe(3);
  expect(waits).toEqual([20, 40]); // then 40 ms, not 20
});

// ---- rate limits: Retry-After, full jitter, a larger budget for 429 ----
const sleeps = () => {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => { waits.push(ms); } };
};
/** Fails with `errs[call - 1]` while there is one, then synthesizes. */
const failingWith = (...errs: Error[]): Counting =>
  wrap(async (t, v, call) => {
    if (call <= errs.length) throw errs[call - 1]!;
    return fake.synthesize(t, v);
  });
const http = (status: number, retryAfterMs?: number) => new RetryableError(`HTTP ${status}`, { status, retryAfterMs });

test("TTS honours the server's Retry-After instead of the backoff: as sent, not jittered, capped at 60 s", async () => {
  const { waits, sleep } = sleeps();
  const p = failingWith(http(429, 3000), http(429, 600_000), http(503, 0));
  await synthesizeCached(p, "หนึ่ง", V1, {}, tmp(), { backoffMs: 1000, random: () => 0.5, sleep });
  expect(p.calls).toBe(4);
  expect(waits).toEqual([3000, 60_000]); // Retry-After: 0 retries at once
});

test("TTS backoff has full jitter: retry k waits random() x min(60 s, base x 2^k), never more", async () => {
  const { waits, sleep } = sleeps();
  const rs = [0.5, 0.25, 0.75, 1, 0.5, 1, 1];
  let j = 0;
  const p = failingWith(...Array.from({ length: 7 }, () => http(429)));
  await synthesizeCached(p, "หนึ่ง", V1, {}, tmp(), { random: () => rs[j++]!, sleep });
  expect(waits).toEqual([500, 500, 3000, 8000, 8000, 32_000, 60_000]); // the last envelope (64 s) is capped at 60 s

  const real = sleeps(); // default Math.random: every wait inside its envelope
  const q = failingWith(...Array.from({ length: 7 }, () => http(429)));
  await synthesizeCached(q, "หนึ่ง", V1, {}, tmp(), { sleep: real.sleep });
  expect(real.waits.length).toBeGreaterThan(0);
  real.waits.forEach((w, k) => {
    expect(w).toBeGreaterThanOrEqual(0);
    expect(w).toBeLessThanOrEqual(Math.min(60_000, 1000 * 2 ** k));
  });
});

test("TTS: a 429 gets 7 retries, a 5xx or network failure 4, each class counted on its own", async () => {
  const noSleep = { sleep: async () => {} };
  const limited = failingWith(...Array.from({ length: 99 }, () => http(429)));
  await expect(synthesizeCached(limited, "หนึ่ง", V1, {}, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(limited.calls).toBe(8);
  const down = failingWith(...Array.from({ length: 99 }, () => http(503)));
  await expect(synthesizeCached(down, "หนึ่ง", V1, {}, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(down.calls).toBe(5);
  const net = failingTimes(99, RetryableError); // no status: a network error
  await expect(synthesizeCached(net, "หนึ่ง", V1, {}, tmp(), noSleep)).rejects.toBeInstanceOf(RetryableError);
  expect(net.calls).toBe(5);
  // 4 x 503 and 7 x 429 interleaved: both budgets exactly used up, the 12th call succeeds
  const mixed = failingWith(...[503, 429, 429, 503, 429, 429, 503, 429, 429, 503, 429].map((s) => http(s)));
  await synthesizeCached(mixed, "หนึ่ง", V1, {}, tmp(), noSleep);
  expect(mixed.calls).toBe(12);
});

test("a failing sentence lets the in-flight ones finish and be cached (they were billed); a rerun calls only the failed one", async () => {
  const dir = tmp();
  const texts = ["หนึ่ง", "สอง", "สาม"];
  const p = wrap(async (t, v) => {
    if (t === "หนึ่ง") throw new Error("401 invalid key"); // fails at once
    await Bun.sleep(50); // still in flight when the first one fails
    return fake.synthesize(t, v);
  });
  await expect(mapLimit(texts, 3, (t) => synthesizeCached(p, t, V1, {}, dir))).rejects.toThrow("401 invalid key");
  expect(readdirSync(dir).filter((f) => f.endsWith(".json")).length).toBe(2); // cached before the rejection
  const ok = countingFake();
  for (const t of texts) await synthesizeCached(ok, t, V1, {}, dir);
  expect(ok.texts).toEqual(["หนึ่ง"]);
});

/** Raw mono s16le @ 24 kHz: `lead` s silence, `tone` s of 440 Hz, `tail` s silence; optional loud first sample. */
function pcm(lead: number, tone: number, tail: number, click = false): Uint8Array {
  const sr = 24000;
  const n = Math.round((lead + tone + tail) * sr);
  const view = new DataView(new ArrayBuffer(n * 2));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const v = t >= lead && t < lead + tone ? Math.round(0.5 * 32767 * Math.sin(2 * Math.PI * 440 * t)) : 0;
    view.setInt16(i * 2, v, true);
  }
  if (click) view.setInt16(0, 16000, true);
  return new Uint8Array(view.buffer);
}

test("toWavMono24k accepts raw pcm_s16le_24k; trimSilence reports the lead it removed", async () => {
  const dir = tmp();
  const raw = join(dir, "raw.wav"), trimmed = join(dir, "trimmed.wav");
  await toWavMono24k(pcm(0.2, 0.3, 0.2), "pcm_s16le_24k", raw);
  expect(Math.abs((await probeDuration(raw)) - 0.7)).toBeLessThan(0.002);
  expect(await audioStream(raw)).toEqual({ codec_name: "pcm_s16le", sample_rate: "24000", channels: 1 });
  const { leadTrimmed } = await trimSilence(raw, trimmed);
  expect(Math.abs(leadTrimmed - 0.2)).toBeLessThan(0.002);
  expect(Math.abs((await probeDuration(trimmed)) - 0.3)).toBeLessThan(0.005);
});

test("trimSilence parses exponent timestamps (silence_start: 4.16667e-05 after a one-sample click)", async () => {
  const dir = tmp();
  const raw = join(dir, "raw.wav"), trimmed = join(dir, "trimmed.wav");
  await toWavMono24k(pcm(0.2, 0.3, 0.2, true), "pcm_s16le_24k", raw);
  const { leadTrimmed } = await trimSilence(raw, trimmed);
  expect(Math.abs(leadTrimmed - 0.2)).toBeLessThan(0.002);
  expect(Math.abs((await probeDuration(trimmed)) - 0.3)).toBeLessThan(0.005);
});

test("voice options are part of the cache key", async () => {
  const p = countingFake(); const dir = tmp();
  await synthesizeCached(p, "ประเทศ", { ...V1, options: { stability: 0.3 } }, {}, dir);
  await synthesizeCached(p, "ประเทศ", { ...V1, options: { stability: 0.8 } }, {}, dir);
  expect(p.calls).toBe(2);
});
