import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VoiceRef } from "../src/spec/types.ts";
import { RetryableError } from "../src/tts/types.ts";
import { createGeminiProvider } from "../src/tts/gemini.ts";
import { getProvider } from "../src/tts/registry.ts";
import { synthesizeCached } from "../src/tts/cache.ts";

const LIVE = process.env.ANIMTOOL_LIVE === "1";
const KEY = "unit-test-gemini-key-SECRET";
const KORE: VoiceRef = { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" };
/** 2.5/3.1 TTS models reject speech annotations on /interactions; they keep generateContent + prompt prefix. */
const LEGACY: VoiceRef = { provider: "gemini", model: "gemini-2.5-pro-preview-tts", voice: "Kore" };
const CRED_FIXTURE = new URL("./fixtures/cred/", import.meta.url).pathname;

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "anim-gemini-"));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Call { url: string; init: RequestInit }
type FakeFetch = typeof fetch & { calls: Call[] };
function fakeFetch(respond: (c: Call) => Response): FakeFetch {
  const calls: Call[] = [];
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(input), init: init ?? {} };
    calls.push(c);
    return respond(c);
  };
  return Object.assign(f, { calls }) as unknown as FakeFetch;
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const audioBody = (b64: string, mimeType = "audio/L16;codec=pcm;rate=24000") =>
  ({ candidates: [{ content: { parts: [{ inlineData: { mimeType, data: b64 } }] }, finishReason: "STOP" }] });
const FOUR_SAMPLES = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]).toString("base64");
const WAV_BYTES = [82, 73, 70, 70, 9, 8, 7, 6]; // "RIFF" + junk: the provider passes WAV through untouched
const interactionBody = (b64 = Buffer.from(WAV_BYTES).toString("base64"), mime = "audio/wav") =>
  ({ object: "interaction", status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: mime, data: b64 }] }] });
const bodyOf = (c: Call) => JSON.parse(String(c.init.body));
const header = (c: Call, name: string) => new Headers(c.init.headers).get(name);

/** Run fn with ANIMTOOL_CREDENTIAL_DIR (and optionally global fetch) swapped, always restoring both. */
async function withEnv<T>(credDir: string, fetchImpl: typeof fetch | undefined, fn: () => Promise<T>): Promise<T> {
  const prevDir = process.env.ANIMTOOL_CREDENTIAL_DIR;
  const prevFetch = globalThis.fetch;
  process.env.ANIMTOOL_CREDENTIAL_DIR = credDir;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    if (prevDir === undefined) delete process.env.ANIMTOOL_CREDENTIAL_DIR;
    else process.env.ANIMTOOL_CREDENTIAL_DIR = prevDir;
    globalThis.fetch = prevFetch;
  }
}

test("3.8: POSTs /v1beta/interactions with the key in a header, never the URL", async () => {
  const f = fakeFetch(() => json(200, interactionBody()));
  await createGeminiProvider(KEY, f).synthesize("สวัสดี", KORE);
  expect(f.calls.length).toBe(1);
  const c = f.calls[0];
  expect(c.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
  expect(c.url).not.toContain(KEY);
  expect(c.init.method).toBe("POST");
  expect(header(c, "x-goog-api-key")).toBe(KEY);
});

test("3.8: style goes in a speech_metadata annotation, never into the spoken text", async () => {
  const f = fakeFetch(() => json(200, interactionBody()));
  const p = createGeminiProvider(KEY, f);
  await p.synthesize("สวัสดีครับ", { ...KORE, style: "อ่านแบบผู้บรรยาย" });
  const b = bodyOf(f.calls[0]);
  expect(b.model).toBe("gemini-3.8-flash-tts");
  expect(b.input).toEqual([{ type: "user_input", content: [{ type: "text", text: "สวัสดีครับ",
    annotations: [{ type: "speech_metadata", style: "อ่านแบบผู้บรรยาย" }] }] }]);
  expect(b.response_format).toEqual({ type: "audio" });
  expect(b.generation_config.speech_config).toEqual([{ voice: "Kore" }]);
  await p.synthesize("สวัสดีครับ", KORE);
  expect(bodyOf(f.calls[1]).input).toEqual([{ type: "user_input", content: [{ type: "text", text: "สวัสดีครับ" }] }]);
});

test("3.8: returns the WAV bytes untouched as format wav, no charTimes", async () => {
  const f = fakeFetch(() => json(200, interactionBody()));
  const r = await createGeminiProvider(KEY, f).synthesize("สวัสดี", KORE);
  expect([...r.audio]).toEqual(WAV_BYTES);
  expect(r.format).toBe("wav");
  expect(r.charTimes).toBeUndefined();
});

test("3.8: headerless l16 audio at 24 kHz decodes as pcm_s16le_24k; other rates are rejected", async () => {
  const ok = fakeFetch(() => json(200, interactionBody(FOUR_SAMPLES, "audio/l16; rate=24000")));
  const r = await createGeminiProvider(KEY, ok).synthesize("สวัสดี", KORE);
  expect(r.format).toBe("pcm_s16le_24k");
  expect([...r.audio]).toEqual([1, 0, 2, 0, 3, 0, 4, 0]);
  const bad = fakeFetch(() => json(200, interactionBody(FOUR_SAMPLES, "audio/l16; rate=16000")));
  await expect(createGeminiProvider(KEY, bad).synthesize("สวัสดี", KORE)).rejects.toThrow(/16000/);
});

test("3.8: a 200 interaction without audio throws a descriptive 'no audio' error with the status", async () => {
  const f = fakeFetch(() => json(200, { object: "interaction", status: "failed", steps: [] }));
  const err = await createGeminiProvider(KEY, f).synthesize("สวัสดี", KORE).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(TypeError);
  expect(String(err)).toContain("no audio");
  expect(String(err)).toContain("failed");
});

test("3.8: interactions 400 error body is surfaced with the key scrubbed", async () => {
  const f = fakeFetch(() => json(400, { error: { message: `bad key ${KEY}`, code: "invalid_request" } }));
  const err = await createGeminiProvider(KEY, f).synthesize("สวัสดี", KORE).then(() => null, (e: unknown) => e);
  expect(err).not.toBeInstanceOf(RetryableError);
  expect(String(err)).toContain("400");
  expect(String(err)).toContain("bad key");
  expect(String(err)).not.toContain(KEY);
});

test("legacy (2.5/3.1): POSTs generateContent for the voice's model with the key in a header", async () => {
  for (const model of ["gemini-2.5-pro-preview-tts", "gemini-3.1-flash-tts-preview"]) {
    const f = fakeFetch(() => json(200, audioBody(FOUR_SAMPLES)));
    await createGeminiProvider(KEY, f).synthesize("สวัสดี", { ...LEGACY, model });
    const c = f.calls[0];
    expect(c.url).toContain(`generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
    expect(c.url).not.toContain(KEY);
    expect(header(c, "x-goog-api-key")).toBe(KEY);
  }
});

test("legacy body: voiceName from voice.voice, AUDIO modality, style prefix applied", async () => {
  const f = fakeFetch(() => json(200, audioBody(FOUR_SAMPLES)));
  const p = createGeminiProvider(KEY, f);
  await p.synthesize("สวัสดีครับ", { ...LEGACY, style: "Say warmly" });
  const b = bodyOf(f.calls[0]);
  expect(b.contents).toEqual([{ parts: [{ text: "Say warmly: สวัสดีครับ" }] }]);
  expect(b.generationConfig.responseModalities).toEqual(["AUDIO"]);
  expect(b.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Kore");
  await p.synthesize("สวัสดีครับ", LEGACY);
  expect(bodyOf(f.calls[1]).contents[0].parts[0].text).toBe("สวัสดีครับ");
});

test("legacy: decodes a 4-sample base64 PCM payload to 8 bytes, format pcm_s16le_24k, no charTimes", async () => {
  const f = fakeFetch(() => json(200, audioBody(FOUR_SAMPLES)));
  const r = await createGeminiProvider(KEY, f).synthesize("สวัสดี", LEGACY);
  expect(r.audio).toBeInstanceOf(Uint8Array);
  expect(r.audio.length).toBe(8);
  expect([...r.audio]).toEqual([1, 0, 2, 0, 3, 0, 4, 0]);
  expect(r.format).toBe("pcm_s16le_24k");
  expect(r.charTimes).toBeUndefined();
});

test("429 and 5xx reject with RetryableError carrying the status and Retry-After (both paths)", async () => {
  for (const voice of [KORE, LEGACY]) {
    for (const status of [429, 500, 502, 503, 504]) {
      const f = fakeFetch(() => json(status, { error: { code: status, message: "busy", status: "UNAVAILABLE" } }));
      await expect(createGeminiProvider(KEY, f).synthesize("สวัสดี", voice)).rejects.toBeInstanceOf(RetryableError);
      const g = fakeFetch(() => new Response(JSON.stringify({ error: { code: status, message: "busy" } }),
        { status, headers: { "retry-after": "Sun, 15 Nov 2099 10:00:00 GMT" } }));
      const err = (await createGeminiProvider(KEY, g).synthesize("สวัสดี", voice).then(() => null, (e: unknown) => e)) as RetryableError;
      expect(err).toBeInstanceOf(RetryableError);
      expect(err.status).toBe(status);
      expect(err.retryAfterMs).toBeGreaterThan(0); // an HTTP-date in the future (the 60 s cap is the retry loop's job)
    }
  }
});

test("other non-2xx rejects with a plain Error naming status + message, with the key scrubbed", async () => {
  const f = fakeFetch(() =>
    json(400, { error: { code: 400, message: `API key not valid: ${KEY}`, status: "INVALID_ARGUMENT" } }));
  const err = await createGeminiProvider(KEY, f).synthesize("สวัสดี", LEGACY).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(RetryableError);
  const msg = String(err);
  expect(msg).toContain("400");
  expect(msg).toContain("API key not valid");
  expect(msg).not.toContain(KEY);
});

test("legacy: a 200 without audio throws a descriptive error (finishReason), not a TypeError", async () => {
  const f = fakeFetch(() => json(200, { candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "OTHER" }] }));
  const err = await createGeminiProvider(KEY, f).synthesize("สวัสดี", LEGACY).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(TypeError);
  expect(String(err)).toContain("OTHER");
});

test("legacy: a PCM rate other than 24 kHz is rejected instead of being mis-decoded", async () => {
  const f = fakeFetch(() => json(200, audioBody(FOUR_SAMPLES, "audio/L16;codec=pcm;rate=16000")));
  await expect(createGeminiProvider(KEY, f).synthesize("สวัสดี", LEGACY)).rejects.toThrow(/16000/);
});

test("registry: fake needs no credentials", async () => {
  const empty = tmp();
  await withEnv(empty, undefined, async () => {
    const p = getProvider({ provider: "fake", model: "m", voice: "v" });
    expect(p.name).toBe("fake");
    const r = await p.synthesize("ทดสอบ", { provider: "fake", model: "m", voice: "v" });
    expect(r.format).toBe("wav");
  });
});

test("registry: gemini reads its credential lazily, on first synthesize", async () => {
  const empty = tmp();
  await withEnv(empty, undefined, async () => {
    const p = getProvider(KORE); // no credential file: must not throw yet
    expect(p.name).toBe("gemini");
    await expect(p.synthesize("สวัสดี", KORE)).rejects.toThrow(/\.gemini-key/);
  });
});

test("registry: gemini sends the key from credential/.gemini-key", async () => {
  const f = fakeFetch(() => json(200, interactionBody()));
  await withEnv(CRED_FIXTURE, f, async () => {
    const r = await getProvider(KORE).synthesize("สวัสดี", KORE);
    expect(r.audio.length).toBe(8);
  });
  expect(f.calls.length).toBe(1);
  expect(header(f.calls[0], "x-goog-api-key")).toBe("test-gemini-123");
});

test("registry: unknown provider throws", () => {
  expect(() => getProvider({ provider: "nope" as VoiceRef["provider"], model: "m", voice: "v" })).toThrow(/nope/);
});

test.skipIf(!LIVE)("live: Gemini synthesizes Thai with a style that is not spoken (gemini-3.8-flash-tts / Kore)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "anim-live-gemini-")); // kept on purpose: samples are listened to
  const styled: VoiceRef = { ...KORE, style: "อ่านแบบผู้บรรยายสารคดีที่เป็นกันเอง ชัดเจน ไม่เร่ง" };
  const r = await synthesizeCached(getProvider(styled), "สวัสดีครับ ยินดีต้อนรับ", styled, {}, dir);
  console.log(`live gemini: duration=${r.duration.toFixed(3)}s wav=${r.wavPath}`);
  expect(r.duration).toBeGreaterThan(0.5);
  // the style line read aloud adds ~4-5 s (seen in G2 with the old generateContent prefix)
  expect(r.duration).toBeLessThan(4.5);
}, 120_000);

test("network-level fetch failure is retryable", async () => {
  const boom = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  await expect(createGeminiProvider("k", boom).synthesize("สวัสดี", { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" }))
    .rejects.toBeInstanceOf(RetryableError);
});
